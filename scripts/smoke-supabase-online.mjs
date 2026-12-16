import assert from "node:assert/strict";
import { appendFile, readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const runId = process.env.GITHUB_RUN_ID;
assert(runId, "This live integration smoke must be run from GitHub Actions, not a developer machine.");
const attempt = process.env.GITHUB_RUN_ATTEMPT ?? "1";
const marker = `VQA${runId.replace(/\D/g, "").slice(-10)}${attempt}`;
const displayNames = [`${marker}A`, `${marker}B`];

const frontendConfig = await readFile("src/online/supabase.ts", "utf8");
const urlFallback = frontendConfig.match(/const SUPABASE_URL\s*=\s*process\.env\.NEXT_PUBLIC_SUPABASE_URL\s*\?\?\s*"([^"]+)"/);
const keyFallback = frontendConfig.match(/const SUPABASE_PUBLISHABLE_KEY\s*=\s*process\.env\.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY\s*\?\?\s*"([^"]+)"/);
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? urlFallback?.[1];
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? keyFallback?.[1];
assert(supabaseUrl && publishableKey, "Public Supabase URL/key are not configured in the frontend.");

const endpoint = new URL("/functions/v1/vanta-online", supabaseUrl);
const origin = "https://thatdp.github.io";
const users = [];
const clients = [];
const gameIds = [];
const realtimePlies = new Map([["white", new Set()], ["black", new Set()]]);
let realtimeStatuses = [];
let realtimeDelivered = false;
let failure = null;
let cleanupStatus = "not needed; no guest session was created";

async function requestAction(session, action, values = {}) {
  const headers = { apikey: publishableKey, origin, "content-type": "application/json" };
  if (session?.access_token) headers.authorization = `Bearer ${session.access_token}`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ ...values, action }),
    signal: AbortSignal.timeout(30_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`${action} returned HTTP ${response.status} (${payload?.code ?? "no error code"}).`);
  }
  assert(payload && typeof payload === "object", `${action} returned an invalid JSON response.`);
  return payload;
}

function subjectFromToken(token) {
  const encoded = token.split(".")[1];
  assert(encoded, "Auth response did not contain a valid access token.");
  const claims = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  assert.match(claims.sub ?? "", /^[0-9a-f-]{36}$/i, "Access token is missing a user id.");
  return claims.sub;
}

async function createGuest(displayName) {
  console.log(`Provisioning disposable live guest ${displayName}.`);
  const result = await requestAction(null, "create_guest", { displayName });
  assert.equal(result.identity, "guest");
  assert(result.session?.access_token && result.session?.refresh_token, "Guest creation returned no Auth session.");
  const id = subjectFromToken(result.session.access_token);
  users.push({ id, displayName, session: result.session });
  console.log(`PASS disposable guest provisioned: ${displayName} (${id}).`);
  return { session: result.session, id };
}

async function makeAuthenticatedClient(session, expectedUserId) {
  const client = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: { params: { eventsPerSecond: 10 } },
  });
  clients.push(client);
  const { error: setSessionError } = await client.auth.setSession({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
  });
  if (setSessionError) throw new Error(`Supabase Auth rejected the guest session: ${setSessionError.message}`);
  const { data, error } = await client.auth.getUser();
  if (error) throw new Error(`Supabase Auth user lookup failed: ${error.message}`);
  assert.equal(data.user?.id, expectedUserId, "Auth session resolved to the wrong user.");
  return client;
}

function startMoveListener(client, label, gameId) {
  let resolveReady;
  const ready = new Promise((resolve) => { resolveReady = resolve; });
  const timer = setTimeout(() => resolveReady("TIMEOUT"), 15_000);
  const channel = client
    .channel(`vanta-game-${gameId}`)
    .on("postgres_changes", {
      event: "INSERT",
      schema: "public",
      table: "game_moves",
      filter: `game_id=eq.${gameId}`,
    }, (payload) => {
      const ply = Number(payload.new?.ply);
      if (Number.isInteger(ply)) realtimePlies.get(label).add(ply);
    })
    .subscribe((status) => {
      if (["SUBSCRIBED", "CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
        clearTimeout(timer);
        resolveReady(status);
      }
    });
  return { channel, ready };
}

async function waitForRealtimeMoves(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const whiteReceivedBoth = [1, 2].every((ply) => realtimePlies.get("white").has(ply));
    const blackReceivedBoth = [1, 2].every((ply) => realtimePlies.get("black").has(ply));
    if (whiteReceivedBoth && blackReceivedBoth) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return ["white", "black"].every((label) => [1, 2].every((ply) => realtimePlies.get(label).has(ply)));
}

try {
  const [whiteGuest, blackGuest] = await Promise.all(displayNames.map(createGuest));
  const { session: whiteSession, id: whiteId } = whiteGuest;
  const { session: blackSession, id: blackId } = blackGuest;
  assert.notEqual(whiteId, blackId, "Two guest sessions must resolve to different users.");

  for (const [session, id] of [[whiteSession, whiteId], [blackSession, blackId]]) {
    const profile = await requestAction(session, "profile");
    assert.equal(profile.profile?.id, id);
    assert.equal(profile.profile?.is_guest, true);
  }
  console.log("PASS live Supabase Auth: two disposable guest sessions, token validation, and profile lookup");

  const created = await requestAction(whiteSession, "create_private", {
    initialMs: 0,
    incrementMs: 0,
    color: "white",
  });
  const game = created.game;
  assert.match(game?.id ?? "", /^[0-9a-f-]{36}$/i);
  assert.match(game?.inviteCode ?? "", /^[A-HJ-NP-Z2-9]{9}$/);
  gameIds.push(game.id);

  const joined = await requestAction(blackSession, "join_invite", { code: game.inviteCode });
  assert.equal(joined.game?.status, "active");
  assert.equal(joined.game?.whitePlayerId, whiteId);
  assert.equal(joined.game?.blackPlayerId, blackId);

  const whiteClient = await makeAuthenticatedClient(whiteSession, whiteId);
  const blackClient = await makeAuthenticatedClient(blackSession, blackId);
  const listeners = [
    startMoveListener(whiteClient, "white", game.id),
    startMoveListener(blackClient, "black", game.id),
  ];
  realtimeStatuses = await Promise.all(listeners.map((listener) => listener.ready));

  const beforeWhiteMove = (await requestAction(whiteSession, "get_game", { gameId: game.id })).game;
  assert.equal(beforeWhiteMove.status, "active");
  assert.equal(beforeWhiteMove.turn, "w");
  const whiteMove = await requestAction(whiteSession, "make_move", {
    gameId: game.id,
    expectedVersion: beforeWhiteMove.version,
    idempotencyKey: crypto.randomUUID(),
    move: { from: "e2", to: "e4" },
  });
  assert.equal(whiteMove.game?.moves?.[0]?.san, "e4");
  assert.equal(whiteMove.game?.turn, "b");

  const blackSnapshot = (await requestAction(blackSession, "get_game", { gameId: game.id })).game;
  assert.deepEqual(blackSnapshot.moves.map((move) => move.san), ["e4"], "Black client must see White's committed move.");
  const blackMove = await requestAction(blackSession, "make_move", {
    gameId: game.id,
    expectedVersion: blackSnapshot.version,
    idempotencyKey: crypto.randomUUID(),
    move: { from: "e7", to: "e5" },
  });
  assert.deepEqual(blackMove.game?.moves?.map((move) => move.san), ["e4", "e5"]);

  const [whiteFinalSnapshot, blackFinalSnapshot] = await Promise.all([
    requestAction(whiteSession, "get_game", { gameId: game.id }),
    requestAction(blackSession, "get_game", { gameId: game.id }),
  ]);
  for (const snapshot of [whiteFinalSnapshot.game, blackFinalSnapshot.game]) {
    assert.equal(snapshot.status, "active");
    assert.deepEqual(snapshot.moves.map((move) => move.san), ["e4", "e5"]);
    assert.equal(snapshot.ply, 2);
  }
  const resigned = await requestAction(whiteSession, "resign", { gameId: game.id, termination: "abandoned" });
  assert.equal(resigned.game?.status, "finished");
  console.log("PASS two-client live game: private invite join, legal e4/e5 moves, cross-session snapshots, and clean resignation");

  realtimeDelivered = await waitForRealtimeMoves(8_000);
  const observed = Object.fromEntries([...realtimePlies].map(([label, plies]) => [label, [...plies].sort()]));
  if (realtimeDelivered) {
    console.log("PASS live Realtime Postgres Changes: both clients received both committed game_moves events");
  } else {
    console.error(`BLOCKED live Realtime Postgres Changes: subscriptions=${JSON.stringify(realtimeStatuses)}, received=${JSON.stringify(observed)}`);
  }
} catch (cause) {
  failure = cause instanceof Error ? cause : new Error(String(cause));
} finally {
  await Promise.all(clients.map(async (client) => {
    await client.removeAllChannels().catch(() => undefined);
  }));

  const cleanupFailures = [];
  const cleanupOrder = [...users].sort((left, right) =>
    Number(right.displayName === displayNames[0]) - Number(left.displayName === displayNames[0]));
  for (const user of cleanupOrder) {
    try {
      const result = await requestAction(user.session, "cleanup_smoke_guest");
      assert.equal(result.cleanup?.identityDeleted, true, "Server did not confirm guest deletion.");
      console.log(`PASS server-side cleanup: ${user.displayName}; ${result.cleanup.gamesDeleted} game(s) deleted.`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      cleanupFailures.push(`${user.displayName}: ${message}`);
      console.error(`FAIL server-side cleanup for ${user.displayName}: ${message}`);
    }
  }
  cleanupStatus = cleanupFailures.length
    ? `failed for ${cleanupFailures.length} guest(s)`
    : cleanupOrder.length ? `passed for ${cleanupOrder.length} guest(s)` : "not needed; no guest session was created";
  if (cleanupFailures.length) {
    const cleanupMessage = `Server-side cleanup failed: ${cleanupFailures.join("; ")}`;
    failure = failure ? new Error(`${failure.message}; ${cleanupMessage}`) : new Error(cleanupMessage);
  }

  await Promise.all(clients.map(async (client) => {
    await client.auth.signOut({ scope: "local" }).catch(() => undefined);
  }));
  const safeUsers = users.map(({ id, displayName }) => ({ id, displayName }));
  console.log(`LIVE_SMOKE_CLEANUP_MARKER=${marker}`);
  console.log(`LIVE_SMOKE_REMOTE_CLEANUP=${cleanupStatus}`);
  console.log(`LIVE_SMOKE_CREATED_USERS=${JSON.stringify(safeUsers)}`);
  console.log(`LIVE_SMOKE_CREATED_GAME_IDS=${JSON.stringify(gameIds)}`);
}

const finalStatus = failure
  ? `FAILED: ${failure.message}`
  : realtimeDelivered ? "PASS: both clients received both Postgres Changes events."
    : `BLOCKED: Realtime subscriptions=${JSON.stringify(realtimeStatuses)}; the two-client API/polling game itself passed.`;
if (process.env.GITHUB_STEP_SUMMARY) {
  const summary = [
    "## Opt-in live Supabase integration smoke",
    `- Marker: \`${marker}\``,
    `- Auth/game status: ${failure ? "failed" : "passed"}`,
    `- Realtime: ${finalStatus}`,
    `- Server-side cleanup: ${cleanupStatus}`,
    `- Disposable users created: \`${JSON.stringify(users.map(({ id, displayName }) => ({ id, displayName })))}\``,
    `- Test games: \`${JSON.stringify(gameIds)}\``,
    "",
  ].join("\n");
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary).catch(() => undefined);
}

if (failure) {
  console.error(`FAIL live Supabase online smoke: ${failure.message}`);
  console.error(`::error title=Live Supabase integration smoke::${failure.message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
  process.exitCode = 1;
} else if (!realtimeDelivered) {
  const message = "No Postgres Changes event reached both clients; the two-client API/polling game itself passed.";
  console.error(`FAIL live Supabase Realtime delivery: ${message}`);
  console.error(`::error title=Live Supabase Realtime delivery::${message}`);
  process.exitCode = 1;
}
