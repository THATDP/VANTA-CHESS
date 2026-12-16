// Live, destructive-by-design remote verification of the VANTA CHESS social
// system (friends, game invites, notifications, presence, resumable games and
// RLS integrity) using two real registered accounts plus one disposable guest.
// It runs only from GitHub Actions, where the runner has internet access to
// the deployed Supabase project. Everything it creates is tagged with the same
// VQA run marker understood by the server-side `cleanup_smoke_guest` action and
// removed at the end of the run (also on failure).
import assert from "node:assert/strict";
import { appendFile, readFile } from "node:fs/promises";
import { createClient } from "@supabase/supabase-js";

const runId = process.env.GITHUB_RUN_ID;
assert(runId, "This live social smoke must be run from GitHub Actions, not a developer machine.");
const attempt = process.env.GITHUB_RUN_ATTEMPT ?? "1";
const digits = runId.replace(/\D/g, "").slice(-10);
// Two-digit attempt tag keeps the server-side cleanup marker within
// `VQA<10 digits><1-3 digits><A|B>` while staying distinct from the raw
// run/attempt suffix used by scripts/smoke-supabase-online.mjs in the same run.
const attemptTag = String((Number(attempt) % 90) + 10);
const marker = `VQA${digits}${attemptTag}7`;
const labelA = `${marker}A`;
const labelB = `${marker}B`;
const guestMarker = `VQA${digits}${attemptTag}8`;
const labelGuest = `${guestMarker}A`;
const PASSWORD = "Vanta-Social-2026!";
const PLAYER_EMAIL_DOMAIN = "@players.vantachess.invalid";

const frontendConfig = await readFile("src/online/supabase.ts", "utf8");
const urlFallback = frontendConfig.match(/const SUPABASE_URL\s*=\s*process\.env\.NEXT_PUBLIC_SUPABASE_URL\s*\?\?\s*"([^"]+)"/);
const keyFallback = frontendConfig.match(/const SUPABASE_PUBLISHABLE_KEY\s*=\s*process\.env\.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY\s*\?\?\s*"([^"]+)"/);
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? urlFallback?.[1];
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? keyFallback?.[1];
assert(supabaseUrl && publishableKey, "Public Supabase URL/key are not configured in the frontend.");

const endpoint = new URL("/functions/v1/vanta-online", supabaseUrl);
const origin = "https://thatdp.github.io";

const accounts = [];
const clients = [];
const inviteGameIds = [];
const createdInviteIds = [];
const createdRequestIds = [];
let failure = null;
let cleanupStatus = "not needed; no identity was created";
let lastPresencePingB = 0;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function rawPost(headers, body) {
  return fetch(endpoint, {
    method: "POST",
    headers: { apikey: publishableKey, origin, "content-type": "application/json", ...headers },
    body,
    signal: AbortSignal.timeout(30_000),
  });
}

async function postAction(session, action, values = {}) {
  const headers = {};
  if (session?.access_token) headers.authorization = `Bearer ${session.access_token}`;
  const response = await rawPost(headers, JSON.stringify({ ...values, action }));
  const payload = await response.json().catch(() => null);
  return { status: response.status, ok: response.ok, payload };
}

async function ok(session, action, values = {}) {
  const { status, ok: success, payload } = await postAction(session, action, values);
  if (!success) {
    throw new Error(`${action} returned HTTP ${status} (${payload?.code ?? "no error code"}): ${JSON.stringify(payload)}`);
  }
  assert(payload && typeof payload === "object", `${action} returned an invalid JSON response.`);
  return payload;
}

async function expectFailure(session, action, values, status, code) {
  const { status: actualStatus, payload } = await postAction(session, action, values);
  assert.equal(actualStatus, status, `${action} expected HTTP ${status}, got ${actualStatus}: ${JSON.stringify(payload)}`);
  if (code !== undefined) {
    assert.equal(payload?.code, code, `${action} expected code ${code}, got ${JSON.stringify(payload)}`);
  }
  return payload;
}

function subjectFromToken(token) {
  const encoded = token.split(".")[1];
  assert(encoded, "Auth response did not contain a valid access token.");
  const claims = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
  assert.match(claims.sub ?? "", /^[0-9a-f-]{36}$/i, "Access token is missing a user id.");
  return claims.sub;
}

async function makeClient(session, expectedUserId, label) {
  const client = createClient(supabaseUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    realtime: { params: { eventsPerSecond: 10 } },
  });
  clients.push(client);
  if (session) {
    const { error } = await client.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (error) throw new Error(`Supabase Auth rejected the ${label} session: ${error.message}`);
    const { data, error: userError } = await client.auth.getUser();
    if (userError) throw new Error(`Supabase Auth user lookup failed for ${label}: ${userError.message}`);
    assert.equal(data.user?.id, expectedUserId, `${label} session resolved to the wrong user.`);
  }
  return client;
}

function startRealtime(client, label, userId, sink) {
  function subscribe(channel) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve("TIMEOUT"), 15_000);
      channel.subscribe((status) => {
        if (["SUBSCRIBED", "CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
          clearTimeout(timer);
          resolve(status);
        }
      });
    });
  }
  const notifications = client
    .channel(`vanta-social-notifications-${sink.phase}-${label}`)
    .on("postgres_changes", {
      event: "INSERT",
      schema: "public",
      table: "notifications",
      filter: `user_id=eq.${userId}`,
    }, (payload) => {
      sink.notifications.push(payload.new);
    });
  const invites = client
    .channel(`vanta-social-invites-${sink.phase}-${label}`)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "game_invites",
      filter: `recipient_id=eq.${userId}`,
    }, (payload) => {
      sink.invites.push(payload.new);
    });
  // Mirrors src/online/hub.ts: friendships and user_presence have no server-side
  // filter in the hub subscription; RLS limits the rows each client receives.
  const friendships = client
    .channel(`vanta-social-friendships-${sink.phase}-${label}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "friendships" }, (payload) => {
      if (payload.new && typeof payload.new === "object") sink.friendships.push(payload.new);
    });
  const presence = client
    .channel(`vanta-social-presence-${sink.phase}-${label}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "user_presence" }, (payload) => {
      if (payload.new && typeof payload.new === "object") sink.presence.push(payload.new);
    });
  return Promise.all([
    subscribe(notifications),
    subscribe(invites),
    subscribe(friendships),
    subscribe(presence),
  ]);
}

async function waitFor(predicate, timeoutMs, message) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await sleep(100);
  }
  throw new Error(message);
}

async function notificationsOf(session) {
  return ok(session, "notifications", { limit: 100 });
}

async function registerAccount(label) {
  const username = label;
  const result = await postAction(null, "register", { username, displayName: label, password: PASSWORD });
  assert.equal(result.status, 201, `register ${label} returned HTTP ${result.status}: ${JSON.stringify(result.payload)}`);
  assert.equal(result.payload.identity, "registered");
  assert(result.payload.session?.access_token && result.payload.session?.refresh_token, "Registration returned no session.");
  const account = {
    label,
    username,
    email: `${username.toLowerCase()}${PLAYER_EMAIL_DOMAIN}`,
    id: subjectFromToken(result.payload.session.access_token),
    session: result.payload.session,
    isGuest: false,
  };
  accounts.push(account);
  return account;
}

async function createGuest(label, displayName) {
  const result = await ok(null, "create_guest", { displayName });
  assert.equal(result.identity, "guest");
  assert(result.session?.access_token && result.session?.refresh_token, "Guest creation returned no session.");
  const account = {
    label,
    username: null,
    displayName,
    id: subjectFromToken(result.session.access_token),
    session: result.session,
    isGuest: true,
  };
  accounts.push(account);
  return account;
}

const sinks = {
  A: { phase: "initial", notifications: [], invites: [], friendships: [], presence: [] },
  B: { phase: "initial", notifications: [], invites: [], friendships: [], presence: [] },
};

try {
  /* ── Phase 0: two real registered accounts + one disposable guest ── */
  const A = await registerAccount(labelA);
  const B = await registerAccount(labelB);
  const C = await createGuest("C", labelGuest);
  assert.equal(new Set([A.id, B.id, C.id]).size, 3, "Accounts must resolve to distinct users.");
  for (const [account, expectedGuest] of [[A, false], [B, false], [C, true]]) {
    const profile = await ok(account.session, "profile");
    assert.equal(profile.profile?.id, account.id);
    assert.equal(profile.profile?.is_guest, expectedGuest);
    assert.equal(profile.profile?.username, account.isGuest ? null : account.username);
  }
  const clientA = await makeClient(A.session, A.id, "A");
  const clientB = await makeClient(B.session, B.id, "B");
  const clientC = await makeClient(C.session, C.id, "C");
  const realtimeA = await startRealtime(clientA, "A", A.id, sinks.A);
  const realtimeB = await startRealtime(clientB, "B", B.id, sinks.B);
  assert.deepEqual(
    [...realtimeA, ...realtimeB],
    Array(8).fill("SUBSCRIBED"),
    `Realtime channels did not subscribe: ${JSON.stringify([...realtimeA, ...realtimeB])}`,
  );
  console.log("PASS live social: two registered accounts, one guest, profiles and Realtime channels are live");

  /* ── Phase 1: user search by username ── */
  const found = await ok(A.session, "search_users", { query: B.username.toLowerCase() });
  assert.deepEqual(found.users.map((user) => user.id), [B.id]);
  assert.equal(found.users[0].relationship, "none");
  assert.equal(found.users[0].username, B.username);
  assert.equal(found.users[0].displayName, B.label);
  assert.equal(found.users[0].presence, null, "Search must not disclose presence while the accounts are not friends.");
  const prefixSelf = await ok(A.session, "search_users", { query: A.username.toLowerCase() });
  assert.equal(prefixSelf.users.length, 0, "Search must not return the caller.");
  const prefixAll = await ok(A.session, "search_users", { query: `vqa${digits}${attemptTag}7` });
  assert.deepEqual(prefixAll.users.map((user) => user.id), [B.id], "Search must return only the other registered account.");
  const guestSearch = await ok(A.session, "search_users", { query: `vqa${digits}${attemptTag}8` });
  assert.equal(guestSearch.users.length, 0, "Guests must not be searchable by username.");
  const injection = await ok(A.session, "search_users", { query: "bob%' or 1=1--" });
  assert.equal(injection.users.length, 0);
  console.log("PASS live social search: finds registered users by username, excludes self/guests, rejects invalid terms");

  /* ── Phase 2: friend requests lifecycle ── */
  const sent1 = await ok(A.session, "friend_request_send", { userId: B.id });
  assert.equal(sent1.status, "pending");
  assert.equal(sent1.autoAccepted, false);
  assert.match(sent1.requestId ?? "", /^[0-9a-f-]{36}$/i);
  createdRequestIds.push(sent1.requestId);
  await expectFailure(A.session, "friend_request_send", { userId: B.id }, 409, "request_pending");
  await expectFailure(A.session, "friend_request_send", { userId: A.id }, 400, "self_request");
  await expectFailure(A.session, "friend_request_send", { userId: "not-a-uuid" }, 400, "invalid_user");
  await expectFailure(A.session, "friend_request_send", { userId: "99999999-0000-4000-8000-000000000099" }, 404, "user_not_found");
  await expectFailure(A.session, "friend_request_send", { userId: C.id }, 404, "user_not_found");

  const bState1 = await ok(B.session, "social_state");
  assert.deepEqual(bState1.incomingRequests.map((request) => request.id), [sent1.requestId]);
  assert.equal(bState1.incomingRequests[0].profile.id, A.id);
  assert.equal(bState1.outgoingRequests.length, 0);
  const bNotif1 = await notificationsOf(B.session);
  const bReceived1 = bNotif1.notifications.find((item) => item.kind === "friend_request_received" && item.friendRequestId === sent1.requestId);
  assert(bReceived1, "Recipient must have a persisted friend_request_received notification.");
  assert.equal(bReceived1.readAt, null);
  assert.equal(bReceived1.actor?.id, A.id);
  assert.equal(bReceived1.actor?.username, A.username);
  await waitFor(
    () => sinks.B.notifications.find((row) => row.id === bReceived1.id),
    10_000,
    "Realtime did not deliver the friend_request_received notification to B.",
  );
  await expectFailure(C.session, "friend_request_respond", { requestId: sent1.requestId, decision: "accept" }, 404, "request_not_found");
  const accepted1 = await ok(B.session, "friend_request_respond", { requestId: sent1.requestId, decision: "accept" });
  assert.equal(accepted1.status, "accepted");
  const bState2 = await ok(B.session, "social_state");
  assert.equal(bState2.incomingRequests.length, 0);
  assert.deepEqual(bState2.friends.map((friend) => friend.profile.id), [A.id]);
  const aNotif1 = await notificationsOf(A.session);
  const aAccepted1 = aNotif1.notifications.find((item) => item.kind === "friend_request_accepted" && item.friendRequestId === sent1.requestId);
  assert(aAccepted1, "Requester must be notified when the request is accepted.");
  assert.equal(aAccepted1.actor?.id, B.id);
  const bReceived1After = (await notificationsOf(B.session)).notifications.find((item) => item.id === bReceived1.id);
  assert.notEqual(bReceived1After.readAt, null, "Accepting must mark the received request notification read.");
  const friendshipPair = [A.id, B.id].sort();
  await waitFor(
    () => sinks.A.friendships.find((row) => row.user_low === friendshipPair[0] && row.user_high === friendshipPair[1]),
    10_000,
    "Realtime did not deliver the friendships INSERT to A.",
  );
  await waitFor(
    () => sinks.B.friendships.find((row) => row.user_low === friendshipPair[0] && row.user_high === friendshipPair[1]),
    10_000,
    "Realtime did not deliver the friendships INSERT to B.",
  );
  await expectFailure(B.session, "friend_request_respond", { requestId: sent1.requestId, decision: "accept" }, 409, "request_closed");
  await expectFailure(A.session, "friend_request_send", { userId: B.id }, 409, "already_friends");
  console.log("PASS live friendships: request, duplicate/self/invalid guards, notification + Realtime delivery, accept");

  const removed = await ok(B.session, "friend_remove", { userId: A.id });
  assert.equal(removed.ok, true);
  assert.equal((await ok(A.session, "social_state")).friends.length, 0);
  assert.equal((await ok(B.session, "social_state")).friends.length, 0);
  await expectFailure(B.session, "friend_remove", { userId: A.id }, 404, "not_friends");

  // Presence RLS: non-friends cannot read each other's presence row.
  await ok(A.session, "ping_presence", { away: false });
  await ok(B.session, "ping_presence", { away: false });
  const { data: presenceRowsNotFriends, error: presenceErr1 } = await clientA.from("user_presence").select("user_id");
  assert.equal(presenceErr1, null);
  assert.deepEqual((presenceRowsNotFriends ?? []).map((row) => row.user_id), [A.id], "Non-friends must not see each other's presence.");
  // Search privacy: even with a fresh online presence row, non-friends must
  // not be able to discover each other's presence through the search results.
  const nonFriendSearch = await ok(A.session, "search_users", { query: B.username.toLowerCase() });
  assert.deepEqual(nonFriendSearch.users.map((user) => user.id), [B.id]);
  assert.equal(nonFriendSearch.users[0].relationship, "none");
  assert.equal(nonFriendSearch.users[0].presence, null, "Search must not disclose presence for non-friends.");
  const reverseNonFriendSearch = await ok(B.session, "search_users", { query: A.username.toLowerCase() });
  assert.equal(reverseNonFriendSearch.users[0].relationship, "none");
  assert.equal(reverseNonFriendSearch.users[0].presence, null, "Search must not disclose presence for non-friends.");
  await expectFailure(A.session, "game_invite_create", { recipientId: B.id, initialMs: 180_000, incrementMs: 2_000, color: "white" }, 403, "not_friends");
  await expectFailure(A.session, "game_invite_create", { recipientId: A.id, initialMs: 180_000, incrementMs: 2_000, color: "white" }, 400, "self_invite");
  await expectFailure(A.session, "game_invite_create", { recipientId: C.id, initialMs: 180_000, incrementMs: 2_000, color: "white" }, 404, "user_not_found");
  await expectFailure(A.session, "game_invite_create", { recipientId: "nope", initialMs: 180_000, incrementMs: 2_000, color: "white" }, 400, "invalid_invite_request");
  await expectFailure(A.session, "game_invite_create", { recipientId: B.id, initialMs: 12_345, incrementMs: 0, color: "white" }, 400, "invalid_invite_request");
  await expectFailure(A.session, "game_invite_create", { recipientId: B.id, initialMs: 180_000, incrementMs: 2_000, color: "purple" }, 400, "invalid_invite_request");

  // Cancel = sender cancels a pending request; the recipient notification disappears.
  const sent2 = await ok(B.session, "friend_request_send", { userId: A.id });
  assert.equal(sent2.status, "pending");
  const cancelled2 = await ok(B.session, "friend_request_cancel", { requestId: sent2.requestId });
  assert.equal(cancelled2.status, "cancelled");
  await expectFailure(B.session, "friend_request_cancel", { requestId: sent2.requestId }, 409, "request_closed");
  const aAfterCancel = await notificationsOf(A.session);
  assert.equal(
    aAfterCancel.notifications.filter((item) => item.kind === "friend_request_received" && item.friendRequestId === sent2.requestId).length,
    0,
    "Cancelling a request must remove the recipient's notification.",
  );
  assert.equal((await ok(A.session, "social_state")).incomingRequests.length, 0);

  // Decline flow.
  const sent3 = await ok(A.session, "friend_request_send", { userId: B.id });
  assert.equal(sent3.status, "pending");
  const declined3 = await ok(B.session, "friend_request_respond", { requestId: sent3.requestId, decision: "decline" });
  assert.equal(declined3.status, "declined");
  const bNotif3 = await notificationsOf(B.session);
  const bReceived3 = bNotif3.notifications.find((item) => item.kind === "friend_request_received" && item.friendRequestId === sent3.requestId);
  assert(bReceived3 && bReceived3.readAt !== null, "Declining must mark the received notification read.");
  assert.equal((await ok(A.session, "social_state")).outgoingRequests.length, 0);
  await expectFailure(B.session, "friend_request_respond", { requestId: sent3.requestId, decision: "accept" }, 409, "request_closed");

  // Crossed requests auto-accept the pending one instead of creating a second.
  const sent4 = await ok(A.session, "friend_request_send", { userId: B.id });
  assert.equal(sent4.status, "pending");
  createdRequestIds.push(sent4.requestId);
  const crossed = await ok(B.session, "friend_request_send", { userId: A.id });
  assert.equal(crossed.status, "accepted");
  assert.equal(crossed.autoAccepted, true);
  assert.equal(crossed.requestId, sent4.requestId);
  const aStateAfterCrossed = await ok(A.session, "social_state");
  const bStateAfterCrossed = await ok(B.session, "social_state");
  assert.deepEqual(aStateAfterCrossed.friends.map((friend) => friend.profile.id), [B.id]);
  assert.deepEqual(bStateAfterCrossed.friends.map((friend) => friend.profile.id), [A.id]);
  // Friends do see each other's presence through the same search action.
  await ok(B.session, "ping_presence", { away: false });
  const friendSearch = await ok(A.session, "search_users", { query: B.username.toLowerCase() });
  assert.deepEqual(friendSearch.users.map((user) => user.id), [B.id]);
  assert.equal(friendSearch.users[0].relationship, "friends");
  assert.equal(friendSearch.users[0].presence, "online", "Friends must receive the real presence from search.");
  console.log("PASS live search privacy: non-friends get presence null; confirmed friends get the real presence");
  const aNotifCrossed = await notificationsOf(A.session);
  const aCrossedAccepted = aNotifCrossed.notifications.find((item) => item.kind === "friend_request_accepted" && item.friendRequestId === sent4.requestId);
  assert(aCrossedAccepted && aCrossedAccepted.readAt === null && aCrossedAccepted.actor?.id === B.id);
  const bNotifCrossed = await notificationsOf(B.session);
  const bCrossedReceived = bNotifCrossed.notifications.find((item) => item.kind === "friend_request_received" && item.friendRequestId === sent4.requestId);
  assert(bCrossedReceived && bCrossedReceived.readAt !== null);
  await expectFailure(B.session, "friend_request_send", { userId: A.id }, 409, "already_friends");
  console.log("PASS live friendships: remove, cancel, decline, crossed auto-accept, presence RLS while not friends");

  /* ── Phase 3: game invites ── */
  const expireCreated = await ok(B.session, "game_invite_create", { recipientId: A.id, initialMs: 180_000, incrementMs: 2_000, color: "white" });
  const expireInvite = expireCreated.invite;
  assert.match(expireInvite.gameId ?? "", /^[0-9a-f-]{36}$/i);
  inviteGameIds.push(expireInvite.gameId);
  createdInviteIds.push(expireInvite.id);
  const expiresIn = Date.parse(expireInvite.expiresAt) - Date.now();
  assert(expiresIn > 9 * 60_000 && expiresIn <= 10 * 60_000 + 5_000, `Invite expiry must be ~10 minutes away (got ${expiresIn} ms).`);
  await expectFailure(B.session, "game_invite_create", { recipientId: A.id, initialMs: 180_000, incrementMs: 2_000, color: "white" }, 409, "invite_pending");
  const aStateInvite = await ok(A.session, "social_state");
  const incoming = aStateInvite.incomingInvites.find((invite) => invite.id === expireInvite.id);
  assert(incoming, "Recipient must see the pending invite in social_state.");
  assert.equal(incoming.gameId, expireInvite.gameId);
  assert.equal(incoming.profile.id, B.id);
  assert.equal(incoming.initialMs, 180_000);
  assert.equal(incoming.incrementMs, 2_000);
  assert.equal((await ok(B.session, "social_state")).outgoingInvites.some((invite) => invite.id === expireInvite.id), true);
  const aNotifInvite = await notificationsOf(A.session);
  const aInviteNotif = aNotifInvite.notifications.find((item) => item.kind === "invite_received" && item.inviteId === expireInvite.id);
  assert(aInviteNotif && aInviteNotif.readAt === null);
  assert.equal(aInviteNotif.gameId, expireInvite.gameId);
  assert.equal(aInviteNotif.actor?.id, B.id);
  assert.equal(aInviteNotif.metadata?.initialMs, 180_000);
  assert.equal(aInviteNotif.metadata?.incrementMs, 2_000);
  await waitFor(
    () => sinks.A.invites.find((row) => row.id === expireInvite.id),
    10_000,
    "Realtime did not deliver the game_invites INSERT to the recipient.",
  );
  await waitFor(
    () => sinks.A.notifications.find((row) => row.invite_id === expireInvite.id && row.kind === "invite_received"),
    10_000,
    "Realtime did not deliver the invite_received notification to the recipient.",
  );
  await expectFailure(C.session, "game_invite_respond", { inviteId: expireInvite.id, decision: "accept" }, 404, "invite_not_found");

  // Cancel a pending invite: game cancelled, recipient notified and unblocked.
  const cancelCreated = await ok(A.session, "game_invite_create", { recipientId: B.id, initialMs: 300_000, incrementMs: 0, color: "black" });
  const cancelInvite = cancelCreated.invite;
  inviteGameIds.push(cancelInvite.gameId);
  createdInviteIds.push(cancelInvite.id);
  await expectFailure(A.session, "game_invite_create", { recipientId: B.id, initialMs: 300_000, incrementMs: 0, color: "black" }, 409, "invite_pending");
  await ok(A.session, "game_invite_cancel", { inviteId: cancelInvite.id });
  await expectFailure(A.session, "game_invite_cancel", { inviteId: cancelInvite.id }, 409, "invite_closed");
  await expectFailure(B.session, "game_invite_respond", { inviteId: cancelInvite.id, decision: "accept" }, 409, "invite_closed");
  const bNotifCancel = await notificationsOf(B.session);
  const bInviteReceivedCancel = bNotifCancel.notifications.find((item) => item.kind === "invite_received" && item.inviteId === cancelInvite.id);
  assert(bInviteReceivedCancel && bInviteReceivedCancel.readAt !== null, "Cancelling must mark the invite_received notification read.");
  const bCancelled = bNotifCancel.notifications.find((item) => item.kind === "game_cancelled" && item.inviteId === cancelInvite.id);
  assert(bCancelled && bCancelled.metadata?.reason === "cancelled" && bCancelled.actor?.id === A.id);
  const { data: cancelGameRows } = await clientA.from("games").select("id,status,ended_at").eq("id", cancelInvite.gameId);
  assert.equal(cancelGameRows?.length, 1);
  assert.equal(cancelGameRows[0].status, "cancelled");
  assert.notEqual(cancelGameRows[0].ended_at, null);

  // Decline a pending invite: game cancelled, sender notified.
  const declineCreated = await ok(A.session, "game_invite_create", { recipientId: B.id, initialMs: 600_000, incrementMs: 0, color: "white" });
  const declineInvite = declineCreated.invite;
  inviteGameIds.push(declineInvite.gameId);
  createdInviteIds.push(declineInvite.id);
  const declinedInvite = await ok(B.session, "game_invite_respond", { inviteId: declineInvite.id, decision: "decline" });
  assert.equal(declinedInvite.status, "declined");
  await expectFailure(B.session, "game_invite_respond", { inviteId: declineInvite.id, decision: "accept" }, 409, "invite_closed");
  const aNotifDecline = await notificationsOf(A.session);
  const aDeclinedNotif = aNotifDecline.notifications.find((item) => item.kind === "invite_declined" && item.inviteId === declineInvite.id);
  assert(aDeclinedNotif && aDeclinedNotif.actor?.id === B.id);
  const { data: declineGameRows } = await clientA.from("games").select("id,status").eq("id", declineInvite.gameId);
  assert.equal(declineGameRows?.[0]?.status, "cancelled");
  console.log("PASS live invites: create, duplicate guard, cancel, decline, notifications, cancelled games");

  // Accept: a short 60+0 game to exercise the authoritative timeout later.
  const timeoutCreated = await ok(A.session, "game_invite_create", { recipientId: B.id, initialMs: 60_000, incrementMs: 0, color: "white" });
  const timeoutInvite = timeoutCreated.invite;
  inviteGameIds.push(timeoutInvite.gameId);
  createdInviteIds.push(timeoutInvite.id);
  const timeoutAccepted = await ok(B.session, "game_invite_respond", { inviteId: timeoutInvite.id, decision: "accept" });
  const timeoutGameStartMs = Date.now();
  assert.equal(timeoutAccepted.status, "accepted");
  assert.equal(timeoutAccepted.game?.id, timeoutInvite.gameId);
  assert.equal(timeoutAccepted.game?.status, "active");
  assert.equal(timeoutAccepted.game?.whitePlayerId, A.id);
  assert.equal(timeoutAccepted.game?.blackPlayerId, B.id);
  assert.equal(timeoutAccepted.game?.clockRunningColor, "w");
  assert.equal(timeoutAccepted.game?.initialMs, 60_000);
  // B leaves the board immediately (and is not touched again for this game) so
  // that the flag fall is finalized by A observing the expired clock and B
  // receives the unread game_finished notification deterministically.
  await ok(B.session, "heartbeat", { gameId: timeoutInvite.gameId, away: true });
  lastPresencePingB = Date.now();

  // Accept: the main 3+2 game used for moves, notifications, presence and resign.
  const mainCreated = await ok(A.session, "game_invite_create", { recipientId: B.id, initialMs: 180_000, incrementMs: 2_000, color: "white" });
  const mainInvite = mainCreated.invite;
  inviteGameIds.push(mainInvite.gameId);
  createdInviteIds.push(mainInvite.id);
  const mainAcceptAt = Date.now();
  const mainAccepted = await ok(B.session, "game_invite_respond", { inviteId: mainInvite.id, decision: "accept" });
  const mainAcceptDoneAt = Date.now();
  assert.equal(mainAccepted.status, "accepted");
  const game = mainAccepted.game;
  assert.equal(game.id, mainInvite.gameId);
  assert.equal(game.status, "active");
  assert.equal(game.whitePlayerId, A.id);
  assert.equal(game.blackPlayerId, B.id);
  assert.equal(game.initialMs, 180_000);
  assert.equal(game.incrementMs, 2_000);
  assert.equal(game.clockRunningColor, "w");
  const aNotifAccept = await notificationsOf(A.session);
  const aAcceptedInviteNotif = aNotifAccept.notifications.find((item) => item.kind === "invite_accepted" && item.inviteId === mainInvite.id);
  assert(aAcceptedInviteNotif && aAcceptedInviteNotif.actor?.id === B.id);
  assert.equal(aAcceptedInviteNotif.gameId, game.id);
  const bNotifAccept = await notificationsOf(B.session);
  assert.notEqual(
    bNotifAccept.notifications.find((item) => item.kind === "invite_received" && item.inviteId === mainInvite.id)?.readAt,
    null,
    "Accepting an invite must mark invite_received as read.",
  );
  console.log("PASS live invites: accept starts the existing multiplayer game and notifies the sender");

  /* ── Phase 4: my games, clocks, presence, move notifications, resign ── */
  const aGames0 = await ok(A.session, "my_games");
  const liveMainA = aGames0.live.find((entry) => entry.id === game.id);
  assert(liveMainA, "A must see the active game in my_games.");
  assert.equal(liveMainA.myColor, "w");
  assert.equal(liveMainA.status, "active");
  assert.equal(liveMainA.turn, "w");
  assert.equal(liveMainA.ply, 0);
  assert.equal(liveMainA.initialMs, 180_000);
  assert.equal(liveMainA.incrementMs, 2_000);
  assert.equal(liveMainA.opponent?.id, B.id);
  assert.equal(liveMainA.opponent?.username, B.username);
  assert.equal(liveMainA.clockRunningColor, "w");
  assert(liveMainA.whiteMs <= 180_000 && liveMainA.whiteMs > 150_000, `Unexpected white clock: ${liveMainA.whiteMs}`);
  assert.equal(liveMainA.blackMs, 180_000);
  assert.equal(liveMainA.lastMove, null);
  assert(aGames0.live.some((entry) => entry.id === timeoutInvite.gameId), "A must see the timeout game in my_games.");
  const bGames0 = await ok(B.session, "my_games");
  const liveMainB = bGames0.live.find((entry) => entry.id === game.id);
  assert.equal(liveMainB?.myColor, "b");
  assert.equal(liveMainB?.opponent?.id, A.id);

  const clockBefore = (await ok(A.session, "get_game", { gameId: game.id })).game;
  await sleep(1_500);
  const clockAfter = (await ok(A.session, "get_game", { gameId: game.id })).game;
  assert(clockAfter.whiteMs < clockBefore.whiteMs, `White clock must tick down (${clockBefore.whiteMs} -> ${clockAfter.whiteMs}).`);
  assert.equal(clockAfter.blackMs, 180_000, "Black clock must stay untouched while White is to move.");

  // B's tab goes away: presence marks B away in-game and globally.
  const bAway = await ok(B.session, "heartbeat", { gameId: game.id, away: true });
  assert.equal(bAway.game?.id, game.id);
  lastPresencePingB = Date.now();
  const aGamesAway = await ok(A.session, "my_games");
  const liveAway = aGamesAway.live.find((entry) => entry.id === game.id);
  assert.equal(liveAway.opponentPresence, "away");
  assert.equal(liveAway.opponentAway, true);

  // A is at the board; A plays e4 while B is away -> exactly one opponent_moved notification for B.
  await ok(A.session, "heartbeat", { gameId: game.id, away: false });
  const whiteKey = crypto.randomUUID();
  const whiteMoveAt = Date.now();
  const whiteMove = await ok(A.session, "make_move", {
    gameId: game.id,
    expectedVersion: clockAfter.version,
    idempotencyKey: whiteKey,
    move: { from: "e2", to: "e4" },
  });
  const whiteMoveDoneAt = Date.now();
  assert.deepEqual(whiteMove.game?.moves?.map((move) => move.san), ["e4"]);
  assert.equal(whiteMove.game?.turn, "b");
  assert.equal(whiteMove.game?.ply, 1);
  assert.equal(whiteMove.game?.clockRunningColor, "b");
  // White's clock was running from the invite acceptance (bounded by acceptRequestAt..acceptDoneAt)
  // until this move was applied (bounded by whiteMoveAt..whiteMoveDoneAt), then +2 s increment applied.
  const clockSlackMs = 1_500;
  const whiteSpentMin = Math.max(0, whiteMoveAt - mainAcceptDoneAt - clockSlackMs);
  const whiteSpentMax = whiteMoveDoneAt - mainAcceptAt + clockSlackMs;
  assert(
    whiteMove.game.whiteMs <= 182_000 - whiteSpentMin && whiteMove.game.whiteMs >= 182_000 - whiteSpentMax,
    `White clock after moving must be 180000 - elapsed + 2000 (spent between ${whiteSpentMin} and ${whiteSpentMax} ms; got ${whiteMove.game.whiteMs}).`,
  );
  const retryMove = await ok(A.session, "make_move", {
    gameId: game.id,
    expectedVersion: clockAfter.version,
    idempotencyKey: whiteKey,
    move: { from: "e2", to: "e4" },
  });
  assert.equal(retryMove.duplicate, true);
  assert.equal(retryMove.game?.ply, 1);
  assert.equal(retryMove.game?.version, whiteMove.game.version);

  const bNotifMove = await notificationsOf(B.session);
  const moveNotifs = bNotifMove.notifications.filter((item) => item.kind === "opponent_moved" && item.gameId === game.id);
  assert.equal(moveNotifs.length, 1, "The absent opponent must receive exactly one opponent_moved notification.");
  const moveNotif = moveNotifs[0];
  assert.equal(moveNotif.readAt, null);
  assert.equal(moveNotif.actor?.id, A.id);
  assert.equal(moveNotif.metadata?.ply, 1);
  assert.equal(moveNotif.metadata?.san, "e4");
  await waitFor(
    () => sinks.B.notifications.find((row) => row.id === moveNotif.id),
    10_000,
    "Realtime did not deliver the opponent_moved notification to B.",
  );
  const aNotifMove = await notificationsOf(A.session);
  assert.equal(
    aNotifMove.notifications.filter((item) => item.kind === "opponent_moved" && item.gameId === game.id).length,
    0,
    "The mover must never be notified of their own move.",
  );

  // Clicking the notification reopens the right game with authoritative state.
  const reopened = (await ok(B.session, "get_game", { gameId: moveNotif.gameId })).game;
  assert.equal(reopened.id, game.id);
  assert.deepEqual(reopened.moves.map((move) => move.san), ["e4"]);
  assert.equal(reopened.turn, "b");

  // B returns, reads the notification, and plays e5 while A is present (A gets no notification).
  await ok(B.session, "heartbeat", { gameId: game.id, away: false });
  lastPresencePingB = Date.now();
  const unreadBeforeRead = (await notificationsOf(B.session)).unread;
  const markOne = await ok(B.session, "notifications_read", { ids: [moveNotif.id] });
  assert.equal(markOne.updated, 1);
  assert.equal(markOne.unread, unreadBeforeRead - 1);
  const bAfterRead = await notificationsOf(B.session);
  assert.notEqual(bAfterRead.notifications.find((item) => item.id === moveNotif.id)?.readAt, null);
  const liveOnline = (await ok(A.session, "my_games")).live.find((entry) => entry.id === game.id);
  assert.equal(liveOnline.opponentPresence, "online");
  assert.equal(liveOnline.opponentAway, false);
  await ok(A.session, "heartbeat", { gameId: game.id, away: false });
  const blackKey = crypto.randomUUID();
  const whiteClockRunning = await ok(B.session, "get_game", { gameId: game.id });
  const blackMoveAt = Date.now();
  const blackMove = await ok(B.session, "make_move", {
    gameId: game.id,
    expectedVersion: whiteMove.game.version,
    idempotencyKey: blackKey,
    move: { from: "e7", to: "e5" },
  });
  const blackMoveDoneAt = Date.now();
  assert.deepEqual(blackMove.game?.moves?.map((move) => move.san), ["e4", "e5"]);
  assert.equal(blackMove.game?.turn, "w");
  assert.equal(blackMove.game?.clockRunningColor, "w");
  // Black's clock started running when White's move was applied and stopped when this move
  // was applied, then +2 s increment was added.
  assert(
    blackMove.game.blackMs <= 182_000 - Math.max(0, blackMoveAt - whiteMoveDoneAt - clockSlackMs)
    && blackMove.game.blackMs >= 182_000 - (blackMoveDoneAt - whiteMoveAt + clockSlackMs),
    `Black clock after moving must be 180000 - elapsed + 2000 (got ${blackMove.game.blackMs}).`,
  );
  assert(
    whiteClockRunning.game.whiteMs <= 182_000 && whiteClockRunning.game.whiteMs > 120_000,
    `White clock should stay frozen after its move (got ${whiteClockRunning.game.whiteMs}).`,
  );
  assert.equal(
    whiteClockRunning.game.whiteMs,
    whiteMove.game.whiteMs,
    "White's clock must stay frozen while it is Black's turn.",
  );
  assert.equal(
    (await notificationsOf(A.session)).notifications.filter((item) => item.kind === "opponent_moved" && item.gameId === game.id).length,
    0,
    "A player active at the board must not be notified of the opponent's move.",
  );

  // A stale client gets 409 state_conflict with the authoritative snapshot.
  const stale = await expectFailure(A.session, "make_move", {
    gameId: game.id,
    expectedVersion: blackMove.game.version - 1,
    idempotencyKey: crypto.randomUUID(),
    move: { from: "g1", to: "f3" },
  }, 409, "state_conflict");
  assert.deepEqual(stale.game?.moves?.map((move) => move.san), ["e4", "e5"]);
  assert.equal((await ok(A.session, "get_game", { gameId: game.id })).game.ply, 2);

  // A fresh client (like a page reload) restores the same account, game list, read state and history.
  // It is a separate client so the long-lived anonymous client below never holds a session.
  const freshClient = await makeClient(null, null, "fresh");
  const freshSignIn = await freshClient.auth.signInWithPassword({ email: B.email, password: PASSWORD });
  assert.equal(freshSignIn.error, null, `Fresh sign-in failed: ${freshSignIn.error?.message}`);
  const freshSession = freshSignIn.data.session;
  assert.equal(subjectFromToken(freshSession.access_token), B.id);
  const freshGames = await ok(freshSession, "my_games");
  const freshMain = freshGames.live.find((entry) => entry.id === game.id);
  assert.equal(freshMain?.ply, 2);
  assert.equal(freshMain?.lastMove?.ply, 2);
  assert.equal(freshMain?.lastMove?.san, "e5");
  assert.equal(freshMain?.lastMove?.actorId, B.id);
  const freshNotifs = await ok(freshSession, "notifications", { limit: 100 });
  assert.equal(freshNotifs.notifications.find((item) => item.id === moveNotif.id)?.readAt !== null, true);
  console.log("PASS live games: my_games recovery, clocks, away/online presence, move notification once, stale conflict, fresh client");

  // Realtime reconnect for B, then an end-of-game notification must arrive on the new channel.
  await clientB.removeAllChannels();
  sinks.B.phase = "reconnect";
  sinks.B.notifications.length = 0;
  sinks.B.invites.length = 0;
  sinks.B.friendships.length = 0;
  sinks.B.presence.length = 0;
  const reconnectStatuses = await startRealtime(clientB, "B", B.id, sinks.B);
  assert.deepEqual(reconnectStatuses, Array(4).fill("SUBSCRIBED"), `Realtime did not resubscribe: ${JSON.stringify(reconnectStatuses)}`);

  await ok(B.session, "heartbeat", { gameId: game.id, away: true });
  lastPresencePingB = Date.now();
  const aUnreadBeforeResign = (await notificationsOf(A.session)).unread;
  const resigned = await ok(A.session, "resign", { gameId: game.id, termination: "resignation" });
  assert.equal(resigned.game?.status, "finished");
  assert.equal(resigned.game?.result, "0-1");
  assert.equal(resigned.game?.termination, "resignation");
  assert.equal(resigned.game?.ply, 2);
  assert.equal(resigned.game?.clockRunningColor, null);
  assert.match(resigned.game?.pgn ?? "", /1\. e4 e5/);
  const bNotifEnd = await notificationsOf(B.session);
  const endNotifs = bNotifEnd.notifications.filter((item) => item.kind === "opponent_left" && item.gameId === game.id);
  assert.equal(endNotifs.length, 1, "The away opponent must receive exactly one opponent_left notification.");
  const endNotif = endNotifs[0];
  assert.equal(endNotif.readAt, null);
  assert.equal(endNotif.actor?.id, A.id);
  assert.equal(endNotif.metadata?.termination, "resignation");
  assert.equal(endNotif.metadata?.result, "0-1");
  await waitFor(
    () => sinks.B.notifications.find((row) => row.id === endNotif.id),
    12_000,
    "Realtime did not deliver the opponent_left notification after reconnecting.",
  );
  assert.equal((await notificationsOf(A.session)).unread, aUnreadBeforeResign, "The resigning player must not be notified of their own resignation.");
  assert.equal(
    (await notificationsOf(A.session)).notifications.some((item) => item.gameId === game.id && ["opponent_left", "game_finished"].includes(item.kind)),
    false,
  );
  const markedAll = await ok(B.session, "notifications_read", { all: true });
  assert.equal(markedAll.unread, 0);
  assert.equal(markedAll.updated, bNotifEnd.unread);
  assert.equal((await notificationsOf(B.session)).notifications.every((item) => item.readAt !== null), true);

  // Cross-account read attempts must not touch another account's notifications.
  const aNotifsBeforeCross = await notificationsOf(A.session);
  const aUnreadList = aNotifsBeforeCross.notifications.filter((item) => item.readAt === null);
  assert(aUnreadList.length > 0, "A should still have unread notifications for the isolation check.");
  const cCrossRead = await ok(C.session, "notifications_read", { ids: [aUnreadList[0].id] });
  assert.equal(cCrossRead.updated, 0);
  const aNotifsAfterCross = await notificationsOf(A.session);
  assert.equal(aNotifsAfterCross.notifications.find((item) => item.id === aUnreadList[0].id)?.readAt, null);
  assert.equal(aNotifsAfterCross.unread, aNotifsBeforeCross.unread);

  // Finished games leave my_games and land in recent history.
  const aLiveAfterResign = await ok(A.session, "my_games");
  assert.equal(aLiveAfterResign.live.some((entry) => entry.id === game.id), false, "Finished games must leave my_games.");
  const aHistory = await ok(A.session, "history");
  const historyA = aHistory.games.find((entry) => entry.id === game.id);
  assert(historyA, "Finished game must appear in A's history.");
  assert.equal(historyA.outcome, "loss");
  assert.equal(historyA.color, "w");
  assert.equal(historyA.result, "0-1");
  assert.equal(historyA.termination, "resignation");
  assert.equal(historyA.plies, 2);
  assert.equal(historyA.opponentUsername, B.username);
  const bHistory = await ok(B.session, "history");
  const historyB = bHistory.games.find((entry) => entry.id === game.id);
  assert.equal(historyB?.outcome, "win");
  assert.equal(historyB?.color, "b");
  assert.equal(historyB?.termination, "resignation");

  // Re-reading the finished game never creates new notifications (exactly-once claims).
  const bBeforeReopen = await notificationsOf(B.session);
  const aBeforeReopen = await notificationsOf(A.session);
  for (let index = 0; index < 3; index += 1) {
    await ok(A.session, "get_game", { gameId: game.id });
    await ok(B.session, "get_game", { gameId: game.id });
  }
  assert.equal((await notificationsOf(B.session)).notifications.length, bBeforeReopen.notifications.length);
  assert.equal((await notificationsOf(A.session)).notifications.length, aBeforeReopen.notifications.length);
  await expectFailure(C.session, "get_game", { gameId: game.id }, 404, "game_not_found");
  console.log("PASS live notifications: read/mark-all, cross-account isolation, reconnect Realtime, history, exactly-once end claims");

  /* ── Phase 5: authoritative timeout ── */
  const timeoutDeadline = timeoutGameStartMs + 60_000 + 1_500;
  if (Date.now() < timeoutDeadline) {
    console.log(`Waiting ${Math.ceil((timeoutDeadline - Date.now()) / 1000)}s for the 60s white clock to expire...`);
    await sleep(timeoutDeadline - Date.now());
  }
  const timedOut = (await ok(A.session, "get_game", { gameId: timeoutInvite.gameId })).game;
  assert.equal(timedOut.status, "finished");
  assert.equal(timedOut.termination, "timeout");
  assert.equal(timedOut.result, "0-1", "White flag fall must award the game to Black.");
  assert.equal(timedOut.whiteMs, 0);
  assert.equal(timedOut.clockRunningColor, null);
  assert.notEqual(timedOut.endedAt, null);
  const bNotifTimeout = await notificationsOf(B.session);
  const timeoutNotifs = bNotifTimeout.notifications.filter((item) => item.kind === "game_finished" && item.gameId === timeoutInvite.gameId);
  assert.equal(timeoutNotifs.length, 1, "The away opponent must receive exactly one game_finished notification.");
  assert.equal(timeoutNotifs[0].readAt, null);
  assert.equal(timeoutNotifs[0].actor?.id, A.id);
  assert.equal(timeoutNotifs[0].metadata?.termination, "timeout");
  assert.equal(timeoutNotifs[0].metadata?.result, "0-1");
  await waitFor(
    () => sinks.B.notifications.find((row) => row.id === timeoutNotifs[0].id),
    12_000,
    "Realtime did not deliver the timeout game_finished notification.",
  );
  await ok(A.session, "get_game", { gameId: timeoutInvite.gameId });
  assert.equal(
    (await notificationsOf(B.session)).notifications.filter((item) => item.kind === "game_finished" && item.gameId === timeoutInvite.gameId).length,
    1,
    "Repeated reads of a timed-out game must not duplicate notifications.",
  );
  assert.equal((await ok(A.session, "my_games")).live.length, 0, "No live games should remain for A.");
  // B still has the waiting invite room it created for the expiry check, but not the finished games.
  const bLiveAfterTimeout = (await ok(B.session, "my_games")).live;
  assert.equal(bLiveAfterTimeout.every((entry) => entry.id !== timeoutInvite.gameId), true);
  assert.equal(bLiveAfterTimeout.every((entry) => entry.id !== game.id), true);
  assert.deepEqual(bLiveAfterTimeout.map((entry) => entry.id), [expireInvite.gameId]);
  const aHistoryTimeout = (await ok(A.session, "history")).games.find((entry) => entry.id === timeoutInvite.gameId);
  assert.equal(aHistoryTimeout?.outcome, "loss");
  assert.equal(aHistoryTimeout?.termination, "timeout");
  assert.equal(aHistoryTimeout?.result, "0-1");
  const bHistoryTimeout = (await ok(B.session, "history")).games.find((entry) => entry.id === timeoutInvite.gameId);
  assert.equal(bHistoryTimeout?.outcome, "win");
  assert.equal(bHistoryTimeout?.termination, "timeout");
  console.log("PASS live timeout: server clock expires the game, awards Black, notifies the away opponent once");

  /* ── Phase 6: presence TTL online -> offline -> online ── */
  const offlineAt = lastPresencePingB + 46_000;
  if (Date.now() < offlineAt) {
    const waitMs = offlineAt - Date.now();
    console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for B's 45s presence TTL to lapse...`);
    await sleep(waitMs);
  }
  const aStateOffline = await ok(A.session, "social_state");
  const bFriendOffline = aStateOffline.friends.find((friend) => friend.profile.id === B.id);
  assert.equal(bFriendOffline?.presence, "offline", "A friend silent for 45s must read as offline.");
  await ok(B.session, "ping_presence", { away: false });
  const aStateOnline = await ok(A.session, "social_state");
  assert.equal(aStateOnline.friends.find((friend) => friend.profile.id === B.id)?.presence, "online");
  await ok(B.session, "ping_presence", { away: true });
  const aStateAway = await ok(A.session, "social_state");
  assert.equal(aStateAway.friends.find((friend) => friend.profile.id === B.id)?.presence, "away");
  const presenceSeenBefore = sinks.A.presence.length;
  const presencePingAt = Date.now();
  await ok(B.session, "ping_presence", { away: false });
  await waitFor(
    () => sinks.A.presence.slice(presenceSeenBefore).find((row) => row.user_id === B.id && row.away === false && Date.parse(row.last_seen_at) >= presencePingAt - 5_000),
    10_000,
    "Realtime did not deliver B's presence update to the friend A.",
  );
  console.log("PASS live presence: online -> offline after TTL -> online -> away transitions visible to the friend");

  /* ── Phase 7: invite expiry through the server sweep ── */
  const expireAt = Date.parse(expireInvite.expiresAt) + 2_000;
  if (Date.now() < expireAt) {
    const waitMs = expireAt - Date.now();
    console.log(`Waiting ${Math.ceil(waitMs / 1000)}s for invite ${expireInvite.id} (10 min TTL) to expire naturally...`);
    let remaining = waitMs;
    while (remaining > 0) {
      const slice = Math.min(remaining, 60_000);
      await sleep(slice);
      remaining -= slice;
      if (remaining > 0) console.log(`  ${Math.ceil(remaining / 1000)}s left until invite expiry...`);
    }
  }
  const bStateExpired = await ok(B.session, "social_state");
  assert.equal(bStateExpired.outgoingInvites.some((invite) => invite.id === expireInvite.id), false, "Expired invite must leave outgoingInvites.");
  const aStateExpired = await ok(A.session, "social_state");
  assert.equal(aStateExpired.incomingInvites.some((invite) => invite.id === expireInvite.id), false, "Expired invite must leave incomingInvites.");
  const bNotifExpired = await notificationsOf(B.session);
  const bExpiredNotif = bNotifExpired.notifications.filter((item) => item.kind === "invite_expired" && item.inviteId === expireInvite.id);
  assert.equal(bExpiredNotif.length, 1, "The sender must be notified exactly once that the invite expired.");
  assert.equal(bExpiredNotif[0].actor?.id, A.id);
  const aNotifExpired = await notificationsOf(A.session);
  const aCancelledNotif = aNotifExpired.notifications.filter((item) => item.kind === "game_cancelled" && item.inviteId === expireInvite.id);
  assert.equal(aCancelledNotif.length, 1, "The recipient must be notified once that the expired invite's game was cancelled.");
  assert.equal(aCancelledNotif[0].metadata?.reason, "expired");
  assert.notEqual(
    aNotifExpired.notifications.find((item) => item.kind === "invite_received" && item.inviteId === expireInvite.id)?.readAt,
    null,
    "Expiring must mark the stale invite_received notification read.",
  );
  await expectFailure(A.session, "game_invite_respond", { inviteId: expireInvite.id, decision: "accept" }, 409, "invite_closed");
  const { data: expiredGameRows } = await clientB.from("games").select("id,status,ended_at,clock_running_color").eq("id", expireInvite.gameId);
  assert.equal(expiredGameRows?.length, 1);
  assert.equal(expiredGameRows[0].status, "cancelled");
  assert.notEqual(expiredGameRows[0].ended_at, null);
  assert.equal(expiredGameRows[0].clock_running_color, null);
  console.log("PASS live invite expiry: natural 10-minute TTL, server sweep cancels the game and notifies both sides once");

  /* ── Phase 8: RLS, authorization and invalid-request integrity ── */
  // Truly session-less client: `anonClient` above must never carry a user session.
  const anonReader = await makeClient(null, null, "anon-reader");
  const { data: anonSessionData } = await anonReader.auth.getSession();
  assert.equal(anonSessionData.session, null, "The anonymous client must not hold a session.");
  await ok(C.session, "ping_presence", { away: true });
  await ok(B.session, "ping_presence", { away: false });
  lastPresencePingB = Date.now();

  const { data: aNotifRows, error: aNotifErr } = await clientA.from("notifications").select("id,user_id");
  assert.equal(aNotifErr, null);
  assert(aNotifRows.length > 0 && aNotifRows.every((row) => row.user_id === A.id), "A must only read its own notifications.");
  const { data: bNotifRows, error: bNotifErr } = await clientB.from("notifications").select("id,user_id");
  assert.equal(bNotifErr, null);
  assert(bNotifRows.every((row) => row.user_id === B.id));
  const { data: cNotifRows, error: cNotifErr } = await clientC.from("notifications").select("id,user_id");
  assert.equal(cNotifErr, null);
  assert.equal(cNotifRows.length, 0, "The guest must not read other accounts' notifications.");
  const edgeANotifIds = new Set((await notificationsOf(A.session)).notifications.map((item) => item.id));
  assert.deepEqual(new Set(aNotifRows.map((row) => row.id)), edgeANotifIds, "RLS rows must match the Edge notification list for A.");

  const { data: aFriendRows, error: aFriendErr } = await clientA.from("friendships").select("user_low,user_high");
  assert.equal(aFriendErr, null);
  assert.equal(aFriendRows.length, 1);
  assert(aFriendRows[0].user_low === A.id || aFriendRows[0].user_high === A.id);
  const { data: cFriendRows } = await clientC.from("friendships").select("user_low,user_high");
  assert.equal(cFriendRows.length, 0);

  const { data: aRequestRows, error: aRequestErr } = await clientA.from("friend_requests").select("id,requester_id,recipient_id,status");
  assert.equal(aRequestErr, null);
  assert.equal(aRequestRows.length, 4, `Expected 4 friend request rows visible to A, got ${aRequestRows.length}.`);
  assert(aRequestRows.every((row) => row.requester_id === A.id || row.recipient_id === A.id));
  assert(new Set(aRequestRows.map((row) => row.status)).size >= 3, "Accepted, cancelled and declined requests must all be visible to A.");
  const { data: cRequestRows } = await clientC.from("friend_requests").select("id");
  assert.equal(cRequestRows.length, 0);

  const { data: aInviteRows, error: aInviteErr } = await clientA.from("game_invites").select("id,sender_id,recipient_id,status,game_id");
  assert.equal(aInviteErr, null);
  assert.equal(aInviteRows.length, 5, `Expected 5 game_invite rows visible to A, got ${aInviteRows.length}.`);
  assert(aInviteRows.every((row) => row.sender_id === A.id || row.recipient_id === A.id));
  assert.deepEqual(new Set(aInviteRows.map((row) => row.status)), new Set(["cancelled", "declined", "accepted", "expired"]));
  const { data: bInviteRows } = await clientB.from("game_invites").select("id");
  assert.equal(bInviteRows.length, 5);
  const { data: cInviteRows } = await clientC.from("game_invites").select("id");
  assert.equal(cInviteRows.length, 0);

  const { data: aPresenceRows, error: aPresenceErr } = await clientA.from("user_presence").select("user_id");
  assert.equal(aPresenceErr, null);
  assert.deepEqual(new Set(aPresenceRows.map((row) => row.user_id)), new Set([A.id, B.id]), "A friend's presence must be readable; a non-friend's must not.");
  const { data: cPresenceRows, error: cPresenceErr } = await clientC.from("user_presence").select("user_id");
  assert.equal(cPresenceErr, null);
  assert.deepEqual(cPresenceRows.map((row) => row.user_id), [C.id], "The guest must only see its own presence row.");

  const inviteGameSet = new Set(inviteGameIds);
  const { data: aGameRows, error: aGameErr } = await clientA.from("games").select("id");
  assert.equal(aGameErr, null);
  const aVisibleInviteGames = aGameRows.filter((row) => inviteGameSet.has(row.id));
  assert.equal(aVisibleInviteGames.length, 4, `A should only read the 4 games it participates in (got ${aVisibleInviteGames.length}).`);
  const { data: bGameRows, error: bGameErr } = await clientB.from("games").select("id");
  assert.equal(bGameErr, null);
  const bVisibleInviteGames = bGameRows.filter((row) => inviteGameSet.has(row.id));
  assert.equal(bVisibleInviteGames.length, 3, `B should only read the 3 games it participates in (got ${bVisibleInviteGames.length}).`);
  const { data: cGameRows, error: cGameErr } = await clientC.from("games").select("id");
  assert.equal(cGameErr, null);
  assert.equal(
    cGameRows.filter((row) => inviteGameSet.has(row.id)).length,
    0,
    "The guest must not read private games it does not participate in.",
  );
  assert.equal(cGameRows.some((row) => row.id === game.id), false);

  // Every browser-side write must be refused: only the Edge Function mutates state.
  const [{ error: notifInsertErr }, { error: notifUpdateErr }, { error: notifDeleteErr }] = await Promise.all([
    clientA.from("notifications").insert({ user_id: A.id, kind: "game_finished", dedupe_key: `forge:${marker}:${Date.now()}` }),
    clientA.from("notifications").update({ read_at: new Date().toISOString() }).eq("user_id", A.id),
    clientA.from("notifications").delete().eq("user_id", A.id),
  ]);
  assert(notifInsertErr, "Authenticated users must not insert notifications directly.");
  assert(notifUpdateErr, "Authenticated users must not update notifications directly.");
  assert(notifDeleteErr, "Authenticated users must not delete notifications directly.");
  const orderedPair = [A.id, C.id].sort();
  const writes = [
    clientA.from("friendships").insert({ user_low: orderedPair[0], user_high: orderedPair[1] }),
    clientA.from("friend_requests").insert({ requester_id: A.id, recipient_id: C.id }),
    clientA.from("game_invites").insert({
      game_id: game.id,
      sender_id: A.id,
      recipient_id: B.id,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
    }),
    clientA.from("user_presence").upsert({ user_id: A.id, last_seen_at: new Date().toISOString(), away: true }),
    clientA.from("profiles").update({ wins: 9999 }).eq("id", A.id),
    clientA.from("auth_rate_limits").select("bucket_key"),
    anonReader.from("notifications").select("id").limit(1),
    anonReader.from("games").select("id").limit(1),
    clientA.rpc("vanta_social_state", { p_user_id: A.id }),
    clientA.rpc("vanta_friend_request_send", { p_user_id: A.id, p_target_id: B.id }),
    clientA.rpc("vanta_notifications_mark_read", { p_user_id: A.id, p_all: true }),
    anonReader.rpc("vanta_social_state", { p_user_id: A.id }),
  ];
  const writeResults = await Promise.all(writes);
  for (const [index, result] of writeResults.entries()) {
    assert(result.error, `Browser-side write #${index + 1} must be refused by RLS/grants, but succeeded.`);
  }
  const profileAfterWrites = await ok(A.session, "profile");
  assert.equal(profileAfterWrites.profile?.wins, 0, "The forged profile update must not have been applied.");

  // Invalid Edge requests and auth errors.
  const getResponse = await fetch(endpoint, { method: "GET", headers: { apikey: publishableKey, origin } });
  assert.equal(getResponse.status, 405);
  assert.equal((await getResponse.json()).code, "method_not_allowed");
  const optionsResponse = await fetch(endpoint, {
    method: "OPTIONS",
    headers: { apikey: publishableKey, origin, "access-control-request-method": "POST" },
  });
  assert.equal(optionsResponse.status, 204);
  assert.equal(optionsResponse.headers.get("access-control-allow-origin"), "*");
  const malformed = await rawPost({}, "{");
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).code, "invalid_body");
  const oversized = await rawPost({}, JSON.stringify({ action: "social_state", padding: "x".repeat(17_000) }));
  assert.equal(oversized.status, 413);
  assert.equal((await oversized.json()).code, "request_too_large");
  const unauthenticated = await postAction(null, "social_state");
  assert.equal(unauthenticated.status, 401);
  assert.equal(unauthenticated.payload.code, "unauthorized");
  const forgedToken = await postAction({ access_token: "not.a.valid.token" }, "social_state");
  assert.equal(forgedToken.status, 401);
  assert.equal(forgedToken.payload.code, "unauthorized");
  await expectFailure(A.session, "definitely_not_an_action", {}, 404, "unknown_action");
  await expectFailure(A.session, "notifications_read", { ids: ["not-a-uuid"] }, 400, "invalid_read_request");
  await expectFailure(A.session, "notifications_read", { ids: [] }, 400, "invalid_read_request");
  await expectFailure(A.session, "notifications_read", { all: false }, 400, "invalid_read_request");
  await expectFailure(A.session, "notifications_read", { ids: Array.from({ length: 101 }, () => crypto.randomUUID()) }, 400, "invalid_read_request");
  await expectFailure(A.session, "friend_request_respond", { requestId: sent1.requestId, decision: "maybe" }, 400, "invalid_request");
  await expectFailure(C.session, "friend_request_cancel", { requestId: sent4.requestId }, 409, "request_not_found");
  await expectFailure(A.session, "friend_request_respond", { requestId: sent4.requestId, decision: "accept" }, 404, "request_not_found");
  await expectFailure(C.session, "heartbeat", { gameId: game.id }, 404, "game_not_found");
  await expectFailure(A.session, "join_invite", { code: "ZZZZZZZZZ" }, 404, "invalid_invite");
  await expectFailure(A.session, "get_game", { gameId: "nope" }, 400, "invalid_game_id");
  console.log("PASS live integrity: RLS scoping per account, refused browser writes/RPCs, auth errors and invalid payloads");
  await ok(A.session, "notifications_read", { all: true });
} catch (cause) {
  failure = cause instanceof Error ? cause : new Error(String(cause));
} finally {
  await Promise.all(clients.map(async (client) => {
    await client.removeAllChannels().catch(() => undefined);
  }));

  const cleanupFailures = [];
  const expectedGamesDeleted = new Map();
  const accountA = accounts.find((account) => account.label === labelA);
  // A created every invite game except the first one (which B created to test expiry).
  if (accountA) expectedGamesDeleted.set(labelA, Math.max(0, inviteGameIds.length - 1));
  const cleanupOrder = [
    ...accounts.filter((account) => account.label === labelA),
    ...accounts.filter((account) => account.isGuest),
    ...accounts.filter((account) => account.label !== labelA && !account.isGuest),
  ];
  for (const account of cleanupOrder) {
    try {
      const result = await ok(account.session, "cleanup_smoke_guest");
      assert.equal(result.cleanup?.identityDeleted, true, "Server did not confirm identity deletion.");
      if (!failure && expectedGamesDeleted.has(account.label)) {
        assert.equal(
          result.cleanup.gamesDeleted,
          expectedGamesDeleted.get(account.label),
          "Server-side cleanup must remove every game created by the account.",
        );
      }
      console.log(`PASS server-side cleanup: ${account.label}; ${result.cleanup.gamesDeleted} game(s) deleted.`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      cleanupFailures.push(`${account.label}: ${message}`);
      console.error(`FAIL server-side cleanup for ${account.label}: ${message}`);
    }
  }
  for (const account of accounts) {
    try {
      const { status, payload } = await postAction(account.session, "profile");
      assert.equal(status, 401, `Deleted identity ${account.label} still authenticates (HTTP ${status}).`);
      assert.equal(payload?.code, "unauthorized");
    } catch (cause) {
      cleanupFailures.push(`${account.label} post-delete check: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }
  cleanupStatus = cleanupFailures.length
    ? `failed for ${cleanupFailures.length} item(s)`
    : accounts.length ? `passed for ${accounts.length} identities` : "not needed; no identity was created";
  if (cleanupFailures.length) {
    const cleanupMessage = `Server-side cleanup failed: ${cleanupFailures.join("; ")}`;
    failure = failure ? new Error(`${failure.message}; ${cleanupMessage}`) : new Error(cleanupMessage);
  }
  await Promise.all(clients.map(async (client) => {
    await client.auth.signOut({ scope: "local" }).catch(() => undefined);
  }));
  console.log(`LIVE_SOCIAL_MARKER=${marker}`);
  console.log(`LIVE_SOCIAL_REMOTE_CLEANUP=${cleanupStatus}`);
  console.log(`LIVE_SOCIAL_CREATED_USERS=${JSON.stringify(accounts.map(({ id, label, username }) => ({ id, label, username })))}`);
  console.log(`LIVE_SOCIAL_CREATED_GAME_IDS=${JSON.stringify(inviteGameIds)}`);
  console.log(`LIVE_SOCIAL_CREATED_INVITE_IDS=${JSON.stringify(createdInviteIds)}`);
  console.log(`LIVE_SOCIAL_CREATED_REQUEST_IDS=${JSON.stringify(createdRequestIds)}`);
}

if (process.env.GITHUB_STEP_SUMMARY) {
  const summary = [
    "## Live Supabase social system smoke (two accounts)",
    `- Marker: \`${marker}\``,
    `- Result: ${failure ? "failed" : "passed"}`,
    `- Server-side cleanup: ${cleanupStatus}`,
    `- Identities: \`${JSON.stringify(accounts.map(({ id, label }) => ({ id, label })))}\``,
    `- Invite games: \`${JSON.stringify(inviteGameIds)}\``,
    "",
  ].join("\n");
  await appendFile(process.env.GITHUB_STEP_SUMMARY, summary).catch(() => undefined);
}

if (failure) {
  console.error(`FAIL live Supabase social smoke: ${failure.message}`);
  console.error(`::error title=Live Supabase social smoke::${failure.message.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
  process.exitCode = 1;
}
