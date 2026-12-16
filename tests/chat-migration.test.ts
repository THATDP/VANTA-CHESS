import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Loads the real Supabase migrations into an in-process Postgres (PGlite) and
// exercises the chat migration end to end: RPC authorization, DM gating by
// friendship, blocks, mentions, edits/deletes, RLS and role privileges.
const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CAROL = "33333333-3333-4333-8333-333333333333";
const GAME = "44444444-4444-4444-8444-444444444444";

let db: PGlite;

const stripRealtime = (sql: string) =>
  sql.replace(/-- (?:Games and moves|Social tables|Chat tables) use Postgres Changes[\s\S]*$/m, "");

async function readMigration(name: string): Promise<string> {
  return readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), "utf8");
}

async function rpc<T = Record<string, unknown>>(fn: string, args: Record<string, unknown>): Promise<T> {
  const keys = Object.keys(args);
  const params = keys.map((key, index) => `${key} => $${index + 1}`).join(", ");
  const result = await db.query<{ result: T }>(`SELECT public.${fn}(${params}) AS result`, keys.map((key) => args[key]));
  return result.rows[0].result;
}

/**
 * Provisions a registered account through the real auth trigger: the auth row
 * must use the VANTA identity email format and `vanta_identity` metadata, and
 * the trigger creates the profile with the right username/display keys.
 */
async function insertProfile(id: string, username: string, displayName: string) {
  await db.query(
    `INSERT INTO auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
     VALUES ($1, $2, $3::jsonb, $4::jsonb)`,
    [
      id,
      `${username.toLowerCase()}@players.vantachess.invalid`,
      JSON.stringify({ vanta_identity: "registered" }),
      JSON.stringify({ username, display_name: displayName }),
    ],
  );
}

async function befriend(a: string, b: string) {
  const low = a < b ? a : b;
  const high = a < b ? b : a;
  await db.query(
    `INSERT INTO public.friendships (user_low, user_high, created_at) VALUES ($1, $2, clock_timestamp())
     ON CONFLICT DO NOTHING`,
    [low, high],
  );
}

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
  await db.exec(stripRealtime(await readMigration("20261215204011_online_chess.sql")));
  await db.exec(await readMigration("20261216004227_restrict_trigger_function_execute.sql"));
  await db.exec(await readMigration("20261216120000_auth_provisioning.sql"));
  await db.exec(stripRealtime(await readMigration("20261216180000_social_notifications.sql")));
  await db.exec(await readMigration("20261216202000_search_presence_privacy.sql"));
  await db.exec(stripRealtime(await readMigration("20261216230000_chat_review.sql")));

  await insertProfile(ALICE, "Alice_Test01", "Alice Test");
  await insertProfile(BOB, "Bob_Test01", "Bob Test");
  await insertProfile(CAROL, "Carol_Test01", "Carol Test");
  // A finished game between Alice and Bob, plus a bystander game none of the
  // chat participants belong to.
  await db.query(
    `INSERT INTO public.games (id, is_public, invite_code, status, created_by, created_by_color,
       white_player_id, black_player_id, start_fen, fen, turn, ply, pgn, result, initial_ms, increment_ms,
       white_ms, black_ms, version, created_at, started_at, ended_at)
     VALUES ($1, true, null, 'finished', $2, 'w', $2, $3,
       'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
       'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
       'w', 0, '', '*', 180000, 2000, 180000, 180000, 1, clock_timestamp(), clock_timestamp(), clock_timestamp())`,
    [GAME, ALICE, BOB],
  );
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe("chat migration", () => {
  it("revokes browser writes on chat tables and enables RLS everywhere", async () => {
    const tables = [
      "conversations", "conversation_members", "messages", "conversation_reads",
      "user_blocks", "chat_reports", "chat_restrictions",
    ];
    for (const table of tables) {
      const rls = await db.query<{ relrowsecurity: boolean }>(
        "SELECT relrowsecurity FROM pg_class WHERE oid = $1::regclass",
        [`public.${table}`],
      );
      expect(rls.rows[0].relrowsecurity, `${table} RLS`).toBe(true);
      for (const privilege of ["INSERT", "UPDATE", "DELETE"]) {
        const allowed = await db.query<{ allowed: boolean }>(
          "SELECT has_table_privilege('authenticated', $1, $2) AS allowed",
          [`public.${table}`, privilege],
        );
        expect(allowed.rows[0].allowed, `${table} ${privilege}`).toBe(false);
      }
      const readable = await db.query<{ allowed: boolean }>(
        "SELECT has_table_privilege('authenticated', $1, 'SELECT') AS allowed",
        [`public.${table}`],
      );
      expect(readable.rows[0].allowed, `${table} SELECT`).toBe(true);
    }
  });

  it("lets a signed-in user post to the global chat, dedupe retries, and rate limit bursts", async () => {
    // The RPC requires an explicit conversation id; the Edge Function resolves
    // it first and then calls the RPC. A null id must fail closed.
    const sent = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: null, p_body: "olá mundo @Bob_Test01",
      p_client_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", p_reply_to: null,
    });
    expect(sent).toMatchObject({ ok: false, reason: "not-found" });

    const page = await rpc<{ ok: boolean; conversation: { id: string; kind: string }; messages: unknown[] }>(
      "vanta_chat_messages",
      { p_user_id: ALICE, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null, p_before: null, p_before_id: null, p_limit: 40 },
    );
    expect(page.ok).toBe(true);
    expect(page.conversation.kind).toBe("global");
    const globalId = page.conversation.id;

    const first = await rpc<{ ok: boolean; duplicate: boolean; message: { id: string; body: string } }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: globalId, p_body: "olá mundo @Bob_Test01",
      p_client_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", p_reply_to: null,
    });
    expect(first).toMatchObject({ ok: true, duplicate: false, message: { body: "olá mundo @Bob_Test01" } });

    const retry = await rpc<{ ok: boolean; duplicate: boolean; message: { id: string } }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: globalId, p_body: "olá mundo @Bob_Test01",
      p_client_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", p_reply_to: null,
    });
    expect(retry.duplicate).toBe(true);
    expect(retry.message.id).toBe(first.message.id);

    const repeatedBody = await rpc<{ ok: boolean; duplicate: boolean; message: { id: string } }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: globalId, p_body: "olá mundo @Bob_Test01",
      p_client_id: null, p_reply_to: null,
    });
    expect(repeatedBody.duplicate).toBe(true);
    expect(repeatedBody.message.id).toBe(first.message.id);

    const fast = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: globalId, p_body: "outra mensagem",
      p_client_id: null, p_reply_to: null,
    });
    expect(fast).toMatchObject({ ok: false, reason: "too-fast" });

    const mention = await db.query<{ kind: string; dedupe_key: string; metadata: { preview: string } }>(
      "SELECT kind, dedupe_key, metadata FROM public.notifications WHERE user_id = $1 ORDER BY created_at DESC",
      [BOB],
    );
    expect(mention.rows[0].kind).toBe("mention_received");
    expect(mention.rows[0].dedupe_key).toBe(`mention:${first.message.id}:${BOB}`);
    expect(mention.rows[0].metadata.preview).toContain("@Bob_Test01");

    const invalid = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: globalId, p_body: "   ", p_client_id: null, p_reply_to: null,
    });
    expect(invalid.reason).toBe("invalid-message");
    const control = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: globalId, p_body: "oi\u0007", p_client_id: null, p_reply_to: null,
    });
    expect(control.reason).toBe("invalid-message");
  });

  it("tracks unread counts, marks read monotonically, and clears the matching notification", async () => {
    const page = await rpc<{ ok: boolean; conversation: { id: string } }>("vanta_chat_messages", {
      p_user_id: BOB, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null, p_before: null, p_before_id: null, p_limit: 40,
    });
    expect(page.ok).toBe(true);
    const bobId = page.conversation.id;

    const list = await rpc<{
      ok: boolean; conversation: { id: string }; messages: { id: string; body: string }[]; unread: number; hasMore: boolean;
    }>("vanta_chat_messages", {
      p_user_id: BOB, p_kind: null, p_conversation_id: bobId, p_peer_id: null, p_game_id: null,
      p_before: null, p_before_id: null, p_limit: 40,
    });
    expect(list.unread).toBe(1);
    expect(list.messages).toHaveLength(1);

    const read = await rpc<{ ok: boolean; unread: number; lastReadAt: string }>("vanta_chat_mark_read", {
      p_user_id: BOB, p_conversation_id: bobId, p_message_id: list.messages[0].id,
    });
    expect(read.ok).toBe(true);
    expect(read.unread).toBe(0);

    const readNotifications = await db.query<{ kind: string; read_at: string | null }>(
      "SELECT kind, read_at FROM public.notifications WHERE user_id = $1 AND conversation_id = $2",
      [BOB, bobId],
    );
    expect(readNotifications.rows.every((row) => row.read_at !== null)).toBe(true);

    // The marker only moves forward.
    const stale = await rpc<{ ok: boolean; unread: number; lastReadAt: string }>("vanta_chat_mark_read", {
      p_user_id: BOB, p_conversation_id: bobId, p_message_id: null,
    });
    expect(Date.parse(stale.lastReadAt)).toBeGreaterThanOrEqual(Date.parse(read.lastReadAt));
    expect(stale.unread).toBe(0);

    // Unknown conversations fail closed.
    const missing = await rpc<{ ok: boolean; reason: string }>("vanta_chat_mark_read", {
      p_user_id: CAROL, p_conversation_id: "99999999-9999-4999-8999-999999999999", p_message_id: null,
    });
    expect(missing).toMatchObject({ ok: false, reason: "not-found" });
  });

  it("allows edits only by the author within 24h and turns deletes into tombstones", async () => {
    const list = await rpc<{ messages: { id: string }[] }>("vanta_chat_messages", {
      p_user_id: ALICE, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null, p_before: null, p_before_id: null, p_limit: 40,
    });
    const messageId = list.messages[0].id;

    const foreignEdit = await rpc<{ ok: boolean; reason: string }>("vanta_chat_edit_message", {
      p_user_id: BOB, p_message_id: messageId, p_body: "hackeado",
    });
    expect(foreignEdit).toMatchObject({ ok: false, reason: "forbidden" });

    const edited = await rpc<{ ok: boolean; message: { body: string; editedAt: string | null } }>("vanta_chat_edit_message", {
      p_user_id: ALICE, p_message_id: messageId, p_body: "olá mundo (editada)",
    });
    expect(edited.ok).toBe(true);
    expect(edited.message.body).toBe("olá mundo (editada)");
    expect(edited.message.editedAt).toBeTruthy();

    // Age the message beyond the edit window.
    await db.query("UPDATE public.messages SET created_at = clock_timestamp() - interval '25 hours' WHERE id = $1", [messageId]);
    const tooOld = await rpc<{ ok: boolean; reason: string }>("vanta_chat_edit_message", {
      p_user_id: ALICE, p_message_id: messageId, p_body: "tarde demais",
    });
    expect(tooOld).toMatchObject({ ok: false, reason: "too-old" });

    const foreignDelete = await rpc<{ ok: boolean; reason: string }>("vanta_chat_delete_message", {
      p_user_id: BOB, p_message_id: messageId,
    });
    expect(foreignDelete).toMatchObject({ ok: false, reason: "forbidden" });

    const deleted = await rpc<{ ok: boolean; message: { body: string | null; deletedAt: string | null } }>("vanta_chat_delete_message", {
      p_user_id: ALICE, p_message_id: messageId,
    });
    expect(deleted.ok).toBe(true);
    expect(deleted.message.body).toBeNull();
    expect(deleted.message.deletedAt).toBeTruthy();

    const deletedEdit = await rpc<{ ok: boolean; reason: string }>("vanta_chat_edit_message", {
      p_user_id: ALICE, p_message_id: messageId, p_body: "não deveria",
    });
    expect(deletedEdit).toMatchObject({ ok: false, reason: "deleted" });

    const report = await rpc<{ ok: boolean; report_id: string }>("vanta_chat_report_message", {
      p_user_id: BOB, p_message_id: messageId, p_reason: "abuse", p_detail: "teste",
    });
    expect(report.ok).toBe(true);
    // Reporting the same message twice is idempotent and returns the same report.
    const reportAgain = await rpc<{ ok: boolean; report_id: string }>("vanta_chat_report_message", {
      p_user_id: BOB, p_message_id: messageId, p_reason: "abuse", p_detail: "teste",
    });
    expect(reportAgain.ok).toBe(true);
    expect(reportAgain.report_id).toBe(report.report_id);
    // The author cannot report their own message, and the reason must be valid.
    const own = await rpc<{ ok: boolean; reason: string }>("vanta_chat_report_message", {
      p_user_id: ALICE, p_message_id: messageId, p_reason: "abuse",
    });
    expect(own).toMatchObject({ ok: false, reason: "own-message" });
    const badReason = await rpc<{ ok: boolean; reason: string }>("vanta_chat_report_message", {
      p_user_id: BOB, p_message_id: messageId, p_reason: "whatever",
    });
    expect(badReason).toMatchObject({ ok: false, reason: "invalid-reason" });
  });

  it("requires a live friendship for DMs and exposes the conversation list only to friends", async () => {
    const before = await rpc<{ ok: boolean; reason: string }>("vanta_chat_messages", {
      p_user_id: ALICE, p_kind: "dm", p_conversation_id: null, p_peer_id: BOB, p_game_id: null,
      p_before: null, p_before_id: null, p_limit: 20,
    });
    expect(before).toMatchObject({ ok: false, reason: "not-friends" });

    const openBefore = await rpc<{ ok: boolean; reason: string }>("vanta_chat_open_dm", {
      p_user_id: ALICE, p_peer_id: BOB,
    });
    expect(openBefore).toMatchObject({ ok: false, reason: "not-friends" });

    const self = await rpc<{ ok: boolean; reason: string }>("vanta_chat_open_dm", {
      p_user_id: ALICE, p_peer_id: ALICE,
    });
    expect(self).toMatchObject({ ok: false, reason: "invalid" });

    await befriend(ALICE, BOB);
    const open = await rpc<{ ok: boolean; conversation_id: string }>("vanta_chat_open_dm", {
      p_user_id: ALICE, p_peer_id: BOB,
    });
    expect(open.ok).toBe(true);
    const conv = open.conversation_id;
    const openAgain = await rpc<{ ok: boolean; conversation_id: string }>("vanta_chat_open_dm", {
      p_user_id: BOB, p_peer_id: ALICE,
    });
    expect(openAgain.conversation_id).toBe(conv);

    const outsiderRead = await rpc<{ ok: boolean; reason: string }>("vanta_chat_messages", {
      p_user_id: CAROL, p_kind: null, p_conversation_id: conv, p_peer_id: null, p_game_id: null,
      p_before: null, p_before_id: null, p_limit: 20,
    });
    expect(outsiderRead).toMatchObject({ ok: false, reason: "forbidden" });

    const sent = await rpc<{ ok: boolean; message: { id: string; conversationId: string } }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: conv, p_body: "oi bob", p_client_id: null, p_reply_to: null,
    });
    expect(sent.ok).toBe(true);
    expect(sent.message.conversationId).toBe(conv);

    const dmNotification = await db.query<{ kind: string; read_at: string | null }>(
      "SELECT kind, read_at FROM public.notifications WHERE user_id = $1 AND kind = 'dm_message'",
      [BOB],
    );
    expect(dmNotification.rows).toHaveLength(1);
    expect(dmNotification.rows[0].read_at).toBeNull();

    const dmList = await rpc<{
      conversations: { id: string; peer: { id: string }; lastMessage: { body: string; senderId: string } | null; unread: number; blockedByMe: boolean; blockedMe: boolean }[];
      serverNowMs: number;
    }>("vanta_chat_dm_list", { p_user_id: BOB });
    expect(typeof dmList.serverNowMs).toBe("number");
    const entry = dmList.conversations.find((item) => item.id === conv);
    expect(entry).toBeTruthy();
    expect(entry?.peer.id).toBe(ALICE);
    expect(entry?.lastMessage).toMatchObject({ body: "oi bob", senderId: ALICE });
    expect(entry?.blockedByMe).toBe(false);
    expect(entry?.blockedMe).toBe(false);

    // Ending the friendship closes DM sending and hides the conversation again.
    const low = ALICE < BOB ? ALICE : BOB;
    const high = ALICE < BOB ? BOB : ALICE;
    await db.query("DELETE FROM public.friendships WHERE user_low = $1 AND user_high = $2", [low, high]);
    const afterEnd = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: BOB, p_conversation_id: conv, p_body: "amizade acabou", p_client_id: null, p_reply_to: null,
    });
    expect(afterEnd).toMatchObject({ ok: false, reason: "not-friends" });
    const listAfterEnd = await rpc<{ conversations: { id: string }[] }>("vanta_chat_dm_list", { p_user_id: BOB });
    expect(listAfterEnd.conversations.some((item) => item.id === conv)).toBe(false);
    await befriend(ALICE, BOB);
  });

  it("blocks DMs in both directions and hides the blocked author from the global chat", async () => {
    const open = await rpc<{ conversation_id: string }>("vanta_chat_open_dm", { p_user_id: ALICE, p_peer_id: BOB });
    const conv = open.conversation_id;
    const block = await rpc<{ ok: boolean; blocked: boolean }>("vanta_chat_set_block", {
      p_user_id: ALICE, p_target_id: BOB, p_blocked: true,
    });
    expect(block).toMatchObject({ ok: true, blocked: true });

    const selfBlock = await rpc<{ ok: boolean; reason: string }>("vanta_chat_set_block", {
      p_user_id: ALICE, p_target_id: ALICE, p_blocked: true,
    });
    expect(selfBlock).toMatchObject({ ok: false, reason: "invalid" });

    const fromAlice = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: conv, p_body: "mensagem bloqueada", p_client_id: null, p_reply_to: null,
    });
    expect(fromAlice).toMatchObject({ ok: false, reason: "blocked" });
    const fromBob = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: BOB, p_conversation_id: conv, p_body: "resposta bloqueada", p_client_id: null, p_reply_to: null,
    });
    expect(fromBob).toMatchObject({ ok: false, reason: "blocked" });

    const dmList = await rpc<{ conversations: { id: string; blockedByMe: boolean; blockedMe: boolean }[] }>("vanta_chat_dm_list", { p_user_id: BOB });
    const entry = dmList.conversations.find((item) => item.id === conv);
    expect(entry?.blockedByMe).toBe(false);
    expect(entry?.blockedMe).toBe(true);

    // Global messages from a blocked author disappear for the blocker.
    await db.query("DELETE FROM public.messages WHERE conversation_id IN (SELECT id FROM public.conversations WHERE kind = 'global')");
    const global = await rpc<{ conversation: { id: string } }>("vanta_chat_messages", {
      p_user_id: BOB, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null, p_before: null, p_before_id: null, p_limit: 40,
    });
    await rpc("vanta_chat_send", {
      p_user_id: BOB, p_conversation_id: global.conversation.id, p_body: "bob no global", p_client_id: null, p_reply_to: null,
    });
    const asAlice = await rpc<{ messages: { body: string }[] }>("vanta_chat_messages", {
      p_user_id: ALICE, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null, p_before: null, p_before_id: null, p_limit: 40,
    });
    expect(asAlice.messages.some((message) => message.body === "bob no global")).toBe(false);
    const asCarol = await rpc<{ messages: { body: string }[] }>("vanta_chat_messages", {
      p_user_id: CAROL, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null, p_before: null, p_before_id: null, p_limit: 40,
    });
    expect(asCarol.messages.some((message) => message.body === "bob no global")).toBe(true);

    const blocks = await rpc<{ blocked: { profile: { id: string } }[] }>("vanta_chat_block_list", { p_user_id: ALICE });
    expect(blocks.blocked.map((item) => item.profile.id)).toEqual([BOB]);

    const unblock = await rpc<{ ok: boolean; blocked: boolean }>("vanta_chat_set_block", {
      p_user_id: ALICE, p_target_id: BOB, p_blocked: false,
    });
    expect(unblock).toMatchObject({ ok: true, blocked: false });
  });

  it("isolates per-game chat to the two players and enforces moderation restrictions", async () => {
    const outsider = await rpc<{ ok: boolean; reason: string }>("vanta_chat_messages", {
      p_user_id: CAROL, p_kind: "game", p_conversation_id: null, p_peer_id: null, p_game_id: GAME,
      p_before: null, p_before_id: null, p_limit: 20,
    });
    expect(outsider).toMatchObject({ ok: false, reason: "forbidden" });

    const alicePage = await rpc<{ ok: boolean; conversation: { id: string; gameId: string; kind: string } }>("vanta_chat_messages", {
      p_user_id: ALICE, p_kind: "game", p_conversation_id: null, p_peer_id: null, p_game_id: GAME,
      p_before: null, p_before_id: null, p_limit: 20,
    });
    expect(alicePage.ok).toBe(true);
    expect(alicePage.conversation.kind).toBe("game");
    expect(alicePage.conversation.gameId).toBe(GAME);

    const sent = await rpc<{ ok: boolean; message: { id: string } }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: alicePage.conversation.id, p_body: "boa partida", p_client_id: null, p_reply_to: null,
    });
    expect(sent.ok).toBe(true);
    const bobPage = await rpc<{ ok: boolean; messages: { body: string }[] }>("vanta_chat_messages", {
      p_user_id: BOB, p_kind: "game", p_conversation_id: null, p_peer_id: null, p_game_id: GAME,
      p_before: null, p_before_id: null, p_limit: 20,
    });
    expect(bobPage.messages.map((message) => message.body)).toContain("boa partida");

    // Operator-only moderation: no browser role may call the restriction RPC.
    for (const role of ["anon", "authenticated"]) {
      const canRestrict = await db.query<{ allowed: boolean }>(
        "SELECT has_function_privilege($1, 'public.vanta_chat_restrict_user(uuid,timestamptz,text)', 'EXECUTE') AS allowed",
        [role],
      );
      expect(canRestrict.rows[0].allowed, `${role} restrict execute`).toBe(false);
    }
    for (const fn of [
      "public.vanta_chat_send(uuid,uuid,text,uuid,uuid)",
      "public.vanta_chat_messages(uuid,text,uuid,uuid,uuid,timestamptz,uuid,integer)",
      "public.vanta_chat_set_block(uuid,uuid,boolean)",
    ]) {
      const canCall = await db.query<{ allowed: boolean }>(
        "SELECT has_function_privilege('authenticated', $1, 'EXECUTE') AS allowed",
        [fn],
      );
      expect(canCall.rows[0].allowed, `${fn} authenticated execute`).toBe(false);
      const serviceCan = await db.query<{ allowed: boolean }>(
        "SELECT has_function_privilege('service_role', $1, 'EXECUTE') AS allowed",
        [fn],
      );
      expect(serviceCan.rows[0].allowed, `${fn} service_role execute`).toBe(true);
    }

    await db.query("SELECT public.vanta_chat_restrict_user($1, $2, $3)", [BOB, new Date(Date.now() + 60 * 60 * 1000).toISOString(), "teste"]);
    const restricted = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: BOB, p_conversation_id: alicePage.conversation.id, p_body: "silêncio", p_client_id: null, p_reply_to: null,
    });
    expect(restricted).toMatchObject({ ok: false, reason: "restricted" });
    // The restriction only mutes Bob: other participants can still write.
    await db.query("UPDATE public.messages SET created_at = clock_timestamp() - interval '2 seconds' WHERE conversation_id = $1", [alicePage.conversation.id]);
    const cleared = await rpc<{ ok: boolean; reason: string }>("vanta_chat_send", {
      p_user_id: ALICE, p_conversation_id: alicePage.conversation.id, p_body: "obrigada", p_client_id: null, p_reply_to: null,
    });
    expect(cleared.ok).toBe(true);
    await db.query("SELECT public.vanta_chat_restrict_user($1, $2, $3)", [BOB, null, null]);
  });

  it("paginates history before a cursor and exposes only allowed rows through RLS", async () => {
    const global = await rpc<{ conversation: { id: string } }>("vanta_chat_messages", {
      p_user_id: ALICE, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null, p_before: null, p_before_id: null, p_limit: 40,
    });
    const conversationId = global.conversation.id;
    for (let index = 0; index < 14; index += 1) {
      await db.query("INSERT INTO public.messages (conversation_id, sender_id, body, created_at) VALUES ($1, $2, $3, clock_timestamp() - ($4 || ' seconds')::interval)", [
        conversationId, CAROL, `carol ${index}`, String(60 - index * 2),
      ]);
    }
    const firstPage = await rpc<{ messages: { id: string; createdAt: string }[]; hasMore: boolean }>("vanta_chat_messages", {
      p_user_id: ALICE, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null,
      p_before: null, p_before_id: null, p_limit: 10,
    });
    expect(firstPage.hasMore).toBe(true);
    expect(firstPage.messages).toHaveLength(10);
    const oldest = firstPage.messages[0];
    const secondPage = await rpc<{ messages: { id: string; createdAt: string }[]; hasMore: boolean }>("vanta_chat_messages", {
      p_user_id: ALICE, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null,
      p_before: oldest.createdAt, p_before_id: oldest.id, p_limit: 10,
    });
    const ids = new Set(firstPage.messages.map((message) => message.id));
    expect(secondPage.messages.every((message) => !ids.has(message.id))).toBe(true);
    expect(secondPage.messages.every((message) => (message.createdAt < oldest.createdAt) || (message.createdAt === oldest.createdAt && message.id < oldest.id))).toBe(true);

    // RLS as authenticated Bob: sees global + own DM + own game, never Carol's rows
    // or Carol's membership.
    await db.query("SET ROLE authenticated");
    try {
      await db.query("SELECT set_config('request.jwt.claim.sub', $1, false)", [BOB]);
      const visible = await db.query<{ count: string }>("SELECT count(*)::text AS count FROM public.messages");
      expect(Number(visible.rows[0].count)).toBeGreaterThanOrEqual(1);
      const conversations = await db.query<{ kind: string }>("SELECT kind FROM public.conversations ORDER BY kind");
      expect(conversations.rows.map((row) => row.kind)).toEqual(["dm", "game", "global"]);
      const memberships = await db.query<{ user_id: string }>("SELECT user_id FROM public.conversation_members");
      expect(memberships.rows.every((row) => row.user_id === BOB)).toBe(true);
      const carolMessages = await db.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM public.messages m JOIN public.conversations c ON c.id = m.conversation_id WHERE c.kind = 'global' AND m.sender_id = $1",
        [CAROL],
      );
      // Global chat is public, so Carol's global messages remain readable.
      expect(Number(carolMessages.rows[0].count)).toBeGreaterThan(0);
      // Chat tables are not browser-writable even with a valid JWT.
      await expect(db.query("INSERT INTO public.messages (conversation_id, sender_id, body) VALUES ($1, $2, 'forged')", [conversationId, BOB])).rejects.toThrow();
    } finally {
      await db.query("SELECT set_config('request.jwt.claim.sub', '', false)");
      await db.query("RESET ROLE");
    }
  });
});
