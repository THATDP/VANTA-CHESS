import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { PgSupabaseFake } from "./helpers/pg-supabase-fake";

// The Edge Function resolves its Supabase clients through this mocked module;
// each client is backed by the same in-process PGlite database that runs the
// real migrations and triggers.
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, key: string) =>
    (globalThis as unknown as { __vantaClientFactory: (key: string) => unknown }).__vantaClientFactory(key),
}));

const ENV_KEYS = {
  SUPABASE_URL: "https://fake.supabase.test",
  SUPABASE_SERVICE_ROLE_KEY: "service-role-key",
  SUPABASE_ANON_KEY: "anon-key",
} as const;

let db: PGlite;
let handleRequest: (request: Request) => Promise<Response>;

interface Session {
  access_token: string;
  refresh_token: string;
}

interface Account {
  id: string;
  session: Session;
  username: string;
}

async function post(session: Session | null, action: string, body: Record<string, unknown> = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", apikey: ENV_KEYS.SUPABASE_ANON_KEY };
  if (session) headers.authorization = `Bearer ${session.access_token}`;
  const response = await handleRequest(new Request("https://fake.supabase.test/functions/v1/vanta-online", {
    method: "POST",
    headers,
    body: JSON.stringify({ ...body, action }),
  }));
  const payload = await response.json();
  return { status: response.status, payload };
}

async function ok<T = Record<string, unknown>>(session: Session | null, action: string, body: Record<string, unknown> = {}): Promise<T> {
  const result = await post(session, action, body);
  if (result.status >= 400) {
    throw new Error(`${action} failed with HTTP ${result.status}: ${JSON.stringify(result.payload)}`);
  }
  return result.payload as T;
}

async function register(username: string, displayName: string): Promise<Account> {
  const result = await post(null, "register", { username, displayName, password: "senha-forte-123" });
  expect(result.status).toBe(201);
  expect(result.payload.identity).toBe("registered");
  const session = result.payload.session as Session;
  expect(session.access_token).toBeTruthy();
  const userId = fake.auth.tokens.get(session.access_token);
  expect(userId).toMatch(/^[0-9a-f-]{36}$/);
  return { id: userId as string, session, username };
}

/**
 * Reads public.user_presence exactly like the browser would: as the
 * `authenticated` role with the caller's JWT subject, so RLS policies decide
 * which rows are visible.
 */
async function visiblePresenceRows(userId: string): Promise<string[]> {
  await db.query("SET ROLE authenticated");
  try {
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false)", [userId]);
    const rows = await db.query<{ user_id: string }>("SELECT user_id FROM public.user_presence");
    return rows.rows.map((row) => row.user_id).sort();
  } finally {
    await db.query("SELECT set_config('request.jwt.claim.sub','',false)");
    await db.query("RESET ROLE");
  }
}

let fake: PgSupabaseFake;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN BYPASSRLS;
    CREATE SCHEMA auth;
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY,
      email text,
      raw_app_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
      raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb
    );
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
  `);
  const baseDir = new URL("../supabase/migrations/", import.meta.url);
  const stripRealtime = (sql: string) => sql.replace(/-- (?:Games and moves|Social tables|Chat tables) use Postgres Changes[\s\S]*$/m, "");
  await db.exec(stripRealtime(await readFile(new URL("20261215204011_online_chess.sql", baseDir), "utf8")));
  await db.exec(await readFile(new URL("20261216004227_restrict_trigger_function_execute.sql", baseDir), "utf8"));
  await db.exec(await readFile(new URL("20261216120000_auth_provisioning.sql", baseDir), "utf8"));
  await db.exec(stripRealtime(await readFile(new URL("20261216180000_social_notifications.sql", baseDir), "utf8")));
  await db.exec(await readFile(new URL("20261216202000_search_presence_privacy.sql", baseDir), "utf8"));
  await db.exec(stripRealtime(await readFile(new URL("20261216230000_chat_review.sql", baseDir), "utf8")));

  fake = new PgSupabaseFake(db);
  const admin = fake.client({ admin: true });
  const publicClient = fake.client();
  (globalThis as unknown as { __vantaClientFactory: (key: string) => unknown }).__vantaClientFactory = (key: string) =>
    key === ENV_KEYS.SUPABASE_SERVICE_ROLE_KEY ? admin : publicClient;
  (globalThis as unknown as { Deno: unknown }).Deno = {
    env: { get: (name: string) => (ENV_KEYS as Record<string, string>)[name] },
    serve: () => undefined,
  };
  const edge = await import("../supabase/functions/vanta-online/index");
  handleRequest = edge.handleRequest;
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe("live Edge Function social, notifications and continuity flow (two accounts)", () => {
  let alice: Account;
  let bob: Account;
  let carol: Account;

  it("provisions independent registered accounts through the real Edge Function", async () => {
    alice = await register("Alice_Test01", "Alice Test");
    bob = await register("Bob_Test01", "Bob Test");
    carol = await register("Carol_Test01", "Carol Test");
    expect(new Set([alice.id, bob.id, carol.id]).size).toBe(3);
    const profile = await ok<{ profile: { id: string; is_guest: boolean; username: string } }>(alice.session, "profile");
    expect(profile.profile).toMatchObject({ id: alice.id, is_guest: false, username: "Alice_Test01" });
  });

  it("searches users by username without exposing self or guests and rejects invalid terms", async () => {
    const found = await ok<{ users: { id: string; username: string; relationship: string; presence: string | null }[] }>(alice.session, "search_users", { query: "bob_" });
    expect(found.users.map((user) => user.id)).toEqual([bob.id]);
    expect(found.users[0]).toMatchObject({ username: "Bob_Test01", relationship: "none", presence: null });

    const self = await ok<{ users: unknown[] }>(alice.session, "search_users", { query: "alice_test" });
    expect(self.users).toHaveLength(0);

    const injection = await ok<{ users: unknown[] }>(alice.session, "search_users", { query: "bob%' or 1=1--" });
    expect(injection.users).toHaveLength(0);

    const guest = await ok<{ session: Session; identity: string }>(null, "create_guest", { displayName: "Guest Searchable" });
    expect(guest.identity).toBe("guest");
    const guestSearch = await ok<{ users: unknown[] }>(alice.session, "search_users", { query: "guest" });
    expect(guestSearch.users).toHaveLength(0);
  });

  it("never discloses a non-friend's presence in search results and keeps direct reads behind RLS", async () => {
    // Real, fresh presence rows exist for all three accounts.
    await ok(alice.session, "ping_presence", { away: false });
    await ok(bob.session, "ping_presence", { away: false });
    const liveRow = (await db.query<{ away: boolean; fresh: boolean }>(
      `SELECT away, last_seen_at > clock_timestamp() - interval '45 seconds' AS fresh
         FROM public.user_presence WHERE user_id=$1`,
      [bob.id],
    )).rows[0];
    expect(liveRow).toEqual({ away: false, fresh: true });

    // Alice is not friends with Bob: search returns the profile and the
    // relationship, but the real presence must not leak (not even as offline).
    const found = await ok<{ users: { id: string; relationship: string; presence: string | null }[] }>(
      alice.session,
      "search_users",
      { query: "bob_" },
    );
    expect(found.users).toHaveLength(1);
    expect(found.users[0]).toMatchObject({ id: bob.id, relationship: "none", presence: null });

    // An explicit "away" heartbeat must not surface through search either.
    await ok(bob.session, "ping_presence", { away: true });
    const awaySearch = await ok<{ users: { presence: string | null }[] }>(alice.session, "search_users", { query: "bob_" });
    expect(awaySearch.users[0].presence).toBeNull();
    await ok(bob.session, "ping_presence", { away: false });

    // Direct browser reads are still governed by the RLS policy: each user
    // only ever sees their own presence row.
    expect(await visiblePresenceRows(alice.id)).toEqual([alice.id]);
    expect(await visiblePresenceRows(bob.id)).toEqual([bob.id]);
    expect(await visiblePresenceRows(carol.id)).toEqual([]);

    // Browser roles cannot call the SECURITY DEFINER search function directly;
    // only the service-role Edge Function can reach it.
    const grants = await db.query<{ anon: boolean; authenticated: boolean }>(
      `SELECT
         has_function_privilege('anon', 'public.vanta_search_users(uuid,text)', 'EXECUTE') AS anon,
         has_function_privilege('authenticated', 'public.vanta_search_users(uuid,text)', 'EXECUTE') AS authenticated`,
    );
    expect(grants.rows[0]).toEqual({ anon: false, authenticated: false });
  });

  it("sends, deduplicates, accepts and protects friend requests", async () => {
    const sent = await ok<{ ok: boolean; status: string; requestId: string }>(alice.session, "friend_request_send", { userId: bob.id });
    expect(sent.status).toBe("pending");
    const requestId = sent.requestId;

    const duplicate = await post(alice.session, "friend_request_send", { userId: bob.id });
    expect(duplicate.status).toBe(409);
    expect(duplicate.payload.code).toBe("request_pending");

    const self = await post(alice.session, "friend_request_send", { userId: alice.id });
    expect(self.status).toBe(400);
    expect(self.payload.code).toBe("self_request");

    const missing = await post(alice.session, "friend_request_send", { userId: "99999999-0000-4000-8000-000000000099" });
    expect(missing.status).toBe(404);

    // Recipient sees the request and an unread persisted notification.
    const bobState = await ok<{ incomingRequests: { id: string; profile: { id: string } }[] }>(bob.session, "social_state");
    expect(bobState.incomingRequests.map((request) => request.id)).toEqual([requestId]);
    const bobNotifications = await ok<{ notifications: { kind: string; readAt: string | null; actor: { id: string } }[]; unread: number }>(bob.session, "notifications");
    expect(bobNotifications.unread).toBe(1);
    expect(bobNotifications.notifications[0]).toMatchObject({ kind: "friend_request_received", readAt: null });
    expect(bobNotifications.notifications[0].actor).toMatchObject({ id: alice.id, displayName: "Alice Test", username: "Alice_Test01" });

    // A third user cannot accept somebody else's request.
    const thirdParty = await post(carol.session, "friend_request_respond", { requestId, decision: "accept" });
    expect(thirdParty.status).toBe(404);
    expect(thirdParty.payload.code).toBe("request_not_found");

    const accepted = await ok<{ ok: boolean; status: string }>(bob.session, "friend_request_respond", { requestId, decision: "accept" });
    expect(accepted.status).toBe("accepted");

    // Once the friendship exists, search discloses the friend's real presence
    // and the RLS policy lets each friend read the other's presence row.
    await ok(bob.session, "ping_presence", { away: false });
    const friendSearch = await ok<{ users: { id: string; relationship: string; presence: string | null }[] }>(
      alice.session,
      "search_users",
      { query: "bob_" },
    );
    expect(friendSearch.users[0]).toMatchObject({ id: bob.id, relationship: "friends", presence: "online" });
    await ok(bob.session, "ping_presence", { away: true });
    const awayFriendSearch = await ok<{ users: { presence: string | null }[] }>(alice.session, "search_users", { query: "bob_" });
    expect(awayFriendSearch.users[0].presence).toBe("away");
    await ok(bob.session, "ping_presence", { away: false });
    expect(await visiblePresenceRows(alice.id)).toEqual([alice.id, bob.id].sort());

    const bobAfter = await ok<{ incomingRequests: unknown[]; friends: { profile: { id: string } }[] }>(bob.session, "social_state");
    expect(bobAfter.incomingRequests).toHaveLength(0);
    expect(bobAfter.friends.map((friend) => friend.profile.id)).toEqual([alice.id]);

    const aliceNotifications = await ok<{ notifications: { kind: string }[] }>(alice.session, "notifications");
    expect(aliceNotifications.notifications.map((item) => item.kind)).toContain("friend_request_accepted");

    // Responding twice is refused; a friend cannot be requested again.
    const again = await post(bob.session, "friend_request_respond", { requestId, decision: "accept" });
    expect(again.status).toBe(409);
    const alreadyFriends = await post(alice.session, "friend_request_send", { userId: bob.id });
    expect(alreadyFriends.status).toBe(409);
    expect(alreadyFriends.payload.code).toBe("already_friends");
  });

  it("creates a game invite, prevents duplicates, and accepts it into the existing multiplayer game", async () => {
    const invite = await ok<{ invite: { id: string; gameId: string; expiresAt: string } }>(alice.session, "game_invite_create", {
      recipientId: bob.id,
      initialMs: 180_000,
      incrementMs: 2_000,
      color: "black",
    });
    expect(invite.invite.gameId).toMatch(/^[0-9a-f-]{36}$/);

    const duplicate = await post(alice.session, "game_invite_create", { recipientId: bob.id, initialMs: 180_000, incrementMs: 2_000, color: "black" });
    expect(duplicate.status).toBe(409);
    expect(duplicate.payload.code).toBe("invite_pending");

    const notFriend = await post(alice.session, "game_invite_create", { recipientId: carol.id, initialMs: 180_000, incrementMs: 2_000, color: "black" });
    expect(notFriend.status).toBe(403);
    expect(notFriend.payload.code).toBe("not_friends");

    const bobState = await ok<{ incomingInvites: { id: string; gameId: string; profile: { id: string } }[] }>(bob.session, "social_state");
    expect(bobState.incomingInvites.map((entry) => entry.id)).toEqual([invite.invite.id]);
    expect(bobState.incomingInvites[0].profile.id).toBe(alice.id);

    const received = await ok<{ notifications: { kind: string; inviteId: string; gameId: string }[] }>(bob.session, "notifications");
    const inviteNotification = received.notifications.find((item) => item.kind === "invite_received");
    expect(inviteNotification).toMatchObject({ inviteId: invite.invite.id, gameId: invite.invite.gameId });

    const wrongUser = await post(carol.session, "game_invite_respond", { inviteId: invite.invite.id, decision: "accept" });
    expect(wrongUser.status).toBe(404);

    const accepted = await ok<{ status: string; game: { id: string; status: string; whitePlayerId: string; blackPlayerId: string; initialMs: number; incrementMs: number; turn: string } }>(
      bob.session,
      "game_invite_respond",
      { inviteId: invite.invite.id, decision: "accept" },
    );
    expect(accepted.status).toBe("accepted");
    expect(accepted.game).toMatchObject({
      id: invite.invite.gameId,
      status: "active",
      whitePlayerId: bob.id,
      blackPlayerId: alice.id,
      initialMs: 180_000,
      incrementMs: 2_000,
      turn: "w",
    });

    const bobNotifications = await ok<{ notifications: { kind: string; inviteId: string | null; readAt: string | null }[] }>(bob.session, "notifications");
    const receivedInvite = bobNotifications.notifications.find((item) => item.kind === "invite_received" && item.inviteId === invite.invite.id);
    expect(receivedInvite?.readAt).not.toBeNull();

    const aliceNotifications = await ok<{ notifications: { kind: string; inviteId: string | null }[] }>(alice.session, "notifications");
    expect(aliceNotifications.notifications.find((item) => item.kind === "invite_accepted")?.inviteId).toBe(invite.invite.id);
  });

  it("notifies the absent opponent of a move exactly once and restores authoritative state on return", async () => {
    const games = await ok<{ live: { id: string; myColor: string; opponent: { id: string }; status: string; turn: string; ply: number; whiteMs: number; blackMs: number; clockRunningColor: string | null; lastMove: { san: string } | null; opponentPresence: string | null }[] }>(alice.session, "my_games");
    expect(games.live).toHaveLength(1);
    const live = games.live[0];
    expect(live).toMatchObject({ myColor: "b", status: "active", turn: "w", ply: 0, opponent: { id: bob.id } });
    expect(live.whiteMs).toBeLessThanOrEqual(180_000);
    expect(live.clockRunningColor).toBe("w");

    // Alice's tab becomes hidden / she closes the page: presence marks her away.
    await ok(alice.session, "heartbeat", { gameId: live.id, away: true });

    const snapshot = await ok<{ game: { version: number; status: string } }>(bob.session, "get_game", { gameId: live.id });
    const whiteMoveKey = crypto.randomUUID();
    const whiteMove = await ok<{ game: { moves: { san: string }[]; turn: string; ply: number; fen: string; version: number; clockRunningColor: string } }>(
      bob.session,
      "make_move",
      { gameId: live.id, expectedVersion: snapshot.game.version, idempotencyKey: whiteMoveKey, move: { from: "e2", to: "e4" } },
    );
    expect(whiteMove.game.moves.map((move) => move.san)).toEqual(["e4"]);
    expect(whiteMove.game.turn).toBe("b");
    expect(whiteMove.game.clockRunningColor).toBe("b");

    // Retrying the same idempotent request replays the stored result instead of
    // applying a second move or emitting a second notification.
    const retry = await ok<{ game: { moves: { san: string }[]; ply: number; version: number }; duplicate?: boolean }>(bob.session, "make_move", {
      gameId: live.id,
      expectedVersion: snapshot.game.version,
      idempotencyKey: whiteMoveKey,
      move: { from: "e2", to: "e4" },
    });
    expect(retry.duplicate).toBe(true);
    expect(retry.game.moves.map((move) => move.san)).toEqual(["e4"]);
    expect(retry.game.ply).toBe(1);
    expect(retry.game.version).toBe(whiteMove.game.version);

    const aliceNotifications = await ok<{ notifications: { id: string; kind: string; gameId: string | null; readAt: string | null; actor: { id: string } | null; metadata: Record<string, unknown> }[] }>(alice.session, "notifications");
    const moveNotifications = aliceNotifications.notifications.filter((item) => item.kind === "opponent_moved" && item.gameId === live.id);
    expect(moveNotifications).toHaveLength(1);
    expect(moveNotifications[0]).toMatchObject({ readAt: null, actor: { id: bob.id } });
    expect(moveNotifications[0].metadata.san).toBe("e4");

    // The mover never receives a notification for their own move.
    const bobNotifications = await ok<{ notifications: { kind: string }[] }>(bob.session, "notifications");
    expect(bobNotifications.notifications.some((item) => item.kind === "opponent_moved")).toBe(false);

    // Clicking the notification reopens the authoritative game state.
    const restored = await ok<{ game: { id: string; fen: string; turn: string; ply: number; whiteMs: number; blackMs: number; moves: { san: string }[]; white: { id: string; online: boolean }; black: { id: string; online: boolean }; clockRunningColor: string; status: string; initialMs: number; incrementMs: number } }>(
      alice.session,
      "get_game",
      { gameId: live.id },
    );
    expect(restored.game.id).toBe(live.id);
    expect(restored.game.moves.map((move) => move.san)).toEqual(["e4"]);
    expect(restored.game.turn).toBe("b");
    expect(restored.game.ply).toBe(1);
    expect(restored.game.fen).toContain("4P3");
    expect(restored.game.status).toBe("active");
    expect(restored.game.clockRunningColor).toBe("b");
    expect(restored.game.white?.id).toBe(bob.id);
    expect(restored.game.black?.id).toBe(alice.id);
    expect(restored.game.blackMs).toBeLessThanOrEqual(180_000);
    expect(restored.game.whiteMs).toBeGreaterThan(180_000 - 60_000);

    // Alice returns: marks the move notification read, plays her move; Bob is
    // active at the table and must NOT be notified of the opponent's move.
    await ok(alice.session, "heartbeat", { gameId: live.id, away: false });
    const beforeMark = await ok<{ unread: number }>(alice.session, "notifications");
    const mark = await ok<{ updated: number; unread: number }>(alice.session, "notifications_read", { ids: [moveNotifications[0].id] });
    expect(mark.updated).toBe(1);
    expect(mark.unread).toBe(beforeMark.unread - 1);

    const blackMove = await ok<{ game: { moves: { san: string }[]; turn: string; version: number } }>(alice.session, "make_move", {
      gameId: live.id,
      expectedVersion: whiteMove.game.version,
      idempotencyKey: crypto.randomUUID(),
      move: { from: "e7", to: "e5" },
    });
    expect(blackMove.game.moves.map((move) => move.san)).toEqual(["e4", "e5"]);
    expect(blackMove.game.turn).toBe("w");
    const bobAfterOpponentMove = await ok<{ notifications: { kind: string }[] }>(bob.session, "notifications");
    expect(bobAfterOpponentMove.notifications.some((item) => item.kind === "opponent_moved")).toBe(false);

    // Alice leaves again, Bob abandons: Alice receives the game-end notification.
    await ok(alice.session, "heartbeat", { gameId: live.id, away: true });
    const resigned = await ok<{ game: { status: string; result: string; termination: string } }>(bob.session, "resign", { gameId: live.id, termination: "resignation" });
    expect(resigned.game).toMatchObject({ status: "finished", result: "0-1", termination: "resignation" });

    const finalNotifications = await ok<{ notifications: { kind: string; gameId: string | null; readAt: string | null; metadata: Record<string, unknown> }[]; unread: number }>(alice.session, "notifications");
    const ended = finalNotifications.notifications.filter((item) => item.gameId === live.id && item.kind === "opponent_left");
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ readAt: null });
    expect(ended[0].metadata.termination).toBe("resignation");
    expect(finalNotifications.unread).toBeGreaterThanOrEqual(1);

    const emptyLive = await ok<{ live: unknown[] }>(alice.session, "my_games");
    expect(emptyLive.live).toHaveLength(0);

    const history = await ok<{ games: { id: string; outcome: string; opponentUsername: string | null; color: string; termination: string | null }[] }>(bob.session, "history");
    expect(history.games[0]).toMatchObject({ id: live.id, outcome: "loss", opponentUsername: "Alice_Test01", color: "w", termination: "resignation" });
  });

  it("persists read state across sign-out/sign-in and supports mark-all", async () => {
    const before = await ok<{ unread: number }>(alice.session, "notifications");
    expect(before.unread).toBeGreaterThanOrEqual(1);
    const all = await ok<{ updated: number; unread: number }>(alice.session, "notifications_read", { all: true });
    expect(all.unread).toBe(0);
    expect(all.updated).toBe(before.unread);

    const login = await post(null, "register", { username: "not_the_same", displayName: "x", password: "y" });
    expect(login.status).toBe(400);
    const user = [...fake.auth.users.values()].find((entry) => entry.id === alice.id)!;
    const fresh = await fake.client().auth.signInWithPassword({ email: user.email, password: user.password });
    expect(fresh.data.session).toBeTruthy();
    const relogged = await ok<{ notifications: { readAt: string | null }[]; unread: number }>(fresh.data.session as Session, "notifications");
    expect(relogged.unread).toBe(0);
    expect(relogged.notifications.every((item) => item.readAt !== null)).toBe(true);
  });

  it("expires invites through the server, cancels their game and notifies both sides", async () => {
    const created = await ok<{ invite: { id: string; gameId: string; expiresAt: string } }>(alice.session, "game_invite_create", {
      recipientId: bob.id,
      initialMs: 600_000,
      incrementMs: 0,
      color: "white",
    });
    await db.query("update public.game_invites set expires_at = now() - interval '1 minute' where id = $1", [created.invite.id]);
    const state = await ok<{ outgoingInvites: { id: string }[]; incomingInvites: { id: string }[] }>(alice.session, "social_state");
    expect(state.outgoingInvites.some((invite) => invite.id === created.invite.id)).toBe(false);

    const game = (await db.query<{ status: string }>("select status from public.games where id = $1", [created.invite.gameId])).rows[0];
    expect(game.status).toBe("cancelled");

    // The sweep already closed the invite; a late acceptance is refused.
    const lateAccept = await post(bob.session, "game_invite_respond", { inviteId: created.invite.id, decision: "accept" });
    expect(lateAccept.status).toBe(409);
    expect(lateAccept.payload.code).toBe("invite_closed");

    const aliceNotifications = await ok<{ notifications: { kind: string; inviteId: string | null }[] }>(alice.session, "notifications");
    expect(aliceNotifications.notifications.find((item) => item.kind === "invite_expired" && item.inviteId === created.invite.id)).toBeTruthy();
    const bobNotifications = await ok<{ notifications: { kind: string; inviteId: string | null; readAt: string | null }[] }>(bob.session, "notifications");
    const cancelled = bobNotifications.notifications.find((item) => item.kind === "game_cancelled" && item.inviteId === created.invite.id);
    expect(cancelled).toBeTruthy();
    expect(bobNotifications.notifications
      .filter((item) => item.kind === "invite_received" && item.inviteId === created.invite.id)
      .every((item) => item.readAt !== null)).toBe(true);

    // A direct attempt to accept an invite that expired before any sweep also
    // reports expiry (and closes the invite + game atomically).
    const direct = await ok<{ invite: { id: string; gameId: string } }>(alice.session, "game_invite_create", {
      recipientId: bob.id,
      initialMs: 600_000,
      incrementMs: 0,
      color: "white",
    });
    await db.query("update public.game_invites set expires_at = now() - interval '1 minute' where id = $1", [direct.invite.id]);
    const expired = await post(bob.session, "game_invite_respond", { inviteId: direct.invite.id, decision: "accept" });
    expect(expired.status).toBe(409);
    expect(expired.payload.code).toBe("invite_expired");
    const closed = (await db.query<{ status: string }>("select status from public.games where id = $1", [direct.invite.gameId])).rows[0];
    expect(closed.status).toBe("cancelled");
  });

  it("declines and cancels invites, removes friends, and refuses forged notification writes", async () => {
    const declined = await ok<{ invite: { id: string; gameId: string } }>(alice.session, "game_invite_create", {
      recipientId: bob.id,
      initialMs: 180_000,
      incrementMs: 0,
      color: "random",
    });
    const respond = await ok<{ status: string }>(bob.session, "game_invite_respond", { inviteId: declined.invite.id, decision: "decline" });
    expect(respond.status).toBe("declined");
    const cancelledGame = (await db.query<{ status: string }>("select status from public.games where id = $1", [declined.invite.gameId])).rows[0];
    expect(cancelledGame.status).toBe("cancelled");

    const cancelled = await ok<{ invite: { id: string; gameId: string } }>(alice.session, "game_invite_create", {
      recipientId: bob.id,
      initialMs: 180_000,
      incrementMs: 0,
      color: "random",
    });
    await ok(alice.session, "game_invite_cancel", { inviteId: cancelled.invite.id });
    const cancelledByBob = await post(bob.session, "game_invite_respond", { inviteId: cancelled.invite.id, decision: "accept" });
    expect(cancelledByBob.status).toBe(409);
    expect(cancelledByBob.payload.code).toBe("invite_closed");

    await ok(bob.session, "friend_remove", { userId: alice.id });
    const bobState = await ok<{ friends: unknown[] }>(bob.session, "social_state");
    expect(bobState.friends).toHaveLength(0);
    const removeAgain = await post(bob.session, "friend_remove", { userId: alice.id });
    expect(removeAgain.status).toBe(404);

    // Removing the friendship closes the presence channel again: search stops
    // disclosing the former friend's presence and RLS hides their row.
    const afterRemove = await ok<{ users: { id: string; relationship: string; presence: string | null }[] }>(
      bob.session,
      "search_users",
      { query: "alice_test" },
    );
    expect(afterRemove.users[0]).toMatchObject({ id: alice.id, relationship: "none", presence: null });
    expect(await visiblePresenceRows(bob.id)).toEqual([bob.id]);

    // There is no client-writable notification action.
    const forged = await post(carol.session, "notifications_create", { userId: bob.id, kind: "game_finished" });
    expect(forged.status).toBe(404);
    const forgedRead = await post(carol.session, "notifications_read", { ids: [] });
    expect(forgedRead.status).toBe(400);
  });

  it("runs chat reads and sends through the Edge Function with server-side validation", async () => {
    // Carol is not Alice's friend and never sent a message yet: global chat is
    // open to any signed-in profile, DMs are not.
    const globalPage = await ok<{
      conversation: { id: string; kind: string };
      messages: { id: string; body: string; sender: { id: string; displayName: string } }[];
      unread: number;
      hasMore: boolean;
    }>(carol.session, "chat_messages", { kind: "global" });
    expect(globalPage.conversation.kind).toBe("global");
    expect(globalPage.messages).toEqual([]);
    expect(globalPage.hasMore).toBe(false);

    const sent = await ok<{ duplicate: boolean; message: { id: string; body: string; sender: { id: string; displayName: string } } }>(
      carol.session,
      "chat_send",
      { kind: "global", body: "  Olá @alice_test01  ", clientId: "11111111-2222-4333-8444-555555555555" },
    );
    expect(sent.duplicate).toBe(false);
    expect(sent.message.body).toBe("Olá @alice_test01");
    expect(sent.message.sender).toMatchObject({ id: carol.id, displayName: "Carol Test" });

    // The same clientId is an idempotent retry (duplicate, same row).
    const retried = await ok<{ duplicate: boolean; message: { id: string } }>(carol.session, "chat_send", {
      kind: "global",
      body: "Olá @alice_test01",
      clientId: "11111111-2222-4333-8444-555555555555",
    });
    expect(retried.duplicate).toBe(true);
    expect(retried.message.id).toBe(sent.message.id);

    // The burst limit rejects immediate consecutive sends.
    const tooFast = await post(carol.session, "chat_send", { kind: "global", body: "segunda mensagem" });
    expect(tooFast.status).toBe(429);

    // Alice got a mention notification with the conversation attached.
    const aliceNotes = await ok<{ notifications: { kind: string; conversationId: string | null; metadata: { preview?: string } }[] }>(
      alice.session,
      "notifications",
    );
    const mention = aliceNotes.notifications.find((item) => item.kind === "mention_received");
    expect(mention).toBeTruthy();
    expect(mention?.metadata.preview).toContain("Olá @alice_test01");

    // Validation failures never reach the database.
    const empty = await post(alice.session, "chat_send", { kind: "global", body: "   " });
    expect(empty.status).toBe(400);
    const tooLong = await post(alice.session, "chat_send", { kind: "global", body: "x".repeat(1001) });
    expect(tooLong.status).toBe(400);
    const badDm = await post(alice.session, "chat_messages", { kind: "dm", peerId: "not-a-uuid" });
    expect(badDm.status).toBe(400);
    const badKind = await post(alice.session, "chat_messages", { kind: "everyone" });
    expect(badKind.status).toBe(400);
    const badCursor = await post(alice.session, "chat_messages", { kind: "global", before: "yesterday" });
    expect(badCursor.status).toBe(400);
    const badBlock = await post(alice.session, "chat_set_block", { userId: "nope", blocked: true });
    expect(badBlock.status).toBe(400);
    const badReport = await post(alice.session, "chat_report_message", { messageId: sent.message.id, reason: "nope" });
    expect(badReport.status).toBe(400);
    const noAuth = await post(null, "chat_messages", { kind: "global" });
    expect(noAuth.status).toBe(401);

    // Alice and Bob are no longer friends: the Edge Function refuses the DM.
    const notFriends = await post(alice.session, "chat_messages", { kind: "dm", peerId: bob.id });
    expect(notFriends.status).toBe(403);
    expect(notFriends.payload.code).toBe("not_friends");
    const openDm = await post(alice.session, "chat_open_dm", { peerId: bob.id });
    expect(openDm.status).toBe(403);

    // Reading the global chat again now returns Carol's message (and the
    // unread counter for Alice, who never opened it after the mention).
    const after = await ok<{ messages: { body: string }[]; unread: number }>(alice.session, "chat_messages", { kind: "global" });
    expect(after.messages.map((item) => item.body)).toContain("Olá @alice_test01");
    expect(after.unread).toBeGreaterThanOrEqual(1);
    const read = await ok<{ unread: number; lastReadAt: string }>(alice.session, "chat_mark_read", {
      conversationId: globalPage.conversation.id,
      messageId: sent.message.id,
    });
    expect(read.unread).toBe(0);
    const noteAfterRead = await ok<{ notifications: { kind: string; conversationId: string | null; readAt: string | null }[] }>(
      alice.session,
      "notifications",
    );
    expect(noteAfterRead.notifications.find((item) => item.kind === "mention_received")?.readAt).toBeTruthy();
  });

  it("rejects unauthenticated social actions and malformed payloads", async () => {
    const unauth = await post(null, "social_state");
    expect(unauth.status).toBe(401);
    const badSearch = await ok<{ users: unknown[] }>(alice.session, "search_users", { query: "!!" });
    expect(badSearch.users).toHaveLength(0);
    const badRead = await post(alice.session, "notifications_read", { ids: ["not-a-uuid"] });
    expect(badRead.status).toBe(400);
    const badInvite = await post(alice.session, "game_invite_respond", { inviteId: "nope", decision: "accept" });
    expect(badInvite.status).toBe(400);
  });
});
