import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import {
  chatErrorCopy,
  chatPageLimit,
  normalizeChatBody,
  validChatCursor,
  validChatKind,
  validChatUuid,
  validReportDetail,
  validReportReason,
} from "../supabase/functions/vanta-online/chat";
import { mergeChatMessages, type OutboxItem } from "@/features/online/chat/useChat";
import { messageFromRealtimeRow, type ChatMessage } from "@/online/chat";
import type { SocialProfile } from "@/online/types";

const PROFILE: SocialProfile = {
  id: "11111111-1111-4111-8111-111111111111",
  username: "Alice_Test01",
  displayName: "Alice Test",
  avatarUrl: null,
  isGuest: false,
};

function message(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    conversationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    sender: PROFILE,
    body: "olá",
    createdAt: "2026-12-16T12:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    clientId: null,
    replyTo: null,
    ...overrides,
  };
}

describe("chat Edge validation", () => {
  it("normalizes bodies: trims, converts CRLF, enforces 1..1000 characters and rejects control chars", () => {
    expect(normalizeChatBody("  oi  ")).toEqual({ ok: true, body: "oi" });
    expect(normalizeChatBody("linha1\r\nlinha2")).toEqual({ ok: true, body: "linha1\nlinha2" });
    expect(normalizeChatBody("a\tb")).toEqual({ ok: true, body: "a\tb" });
    expect(normalizeChatBody("")).toMatchObject({ ok: false });
    expect(normalizeChatBody("   \n ")).toMatchObject({ ok: false });
    expect(normalizeChatBody(null)).toMatchObject({ ok: false });
    expect(normalizeChatBody(42)).toMatchObject({ ok: false });
    expect(normalizeChatBody("x".repeat(1000)).ok).toBe(true);
    expect(normalizeChatBody("x".repeat(1001))).toMatchObject({ ok: false });
    expect(normalizeChatBody("bad\u0007bell")).toMatchObject({ ok: false });
    expect(normalizeChatBody("zero\u0000byte")).toMatchObject({ ok: false });
  });

  it("validates uuids, kinds, cursors, limits, reports and maps reasons to PT-BR errors", () => {
    expect(validChatUuid("11111111-1111-4111-8111-111111111111")).toBe("11111111-1111-4111-8111-111111111111");
    expect(validChatUuid("11111111-1111-4111-8111-11111111111Z")).toBeNull();
    expect(validChatUuid(12)).toBeNull();
    expect(validChatKind("global")).toBe("global");
    expect(validChatKind("dm")).toBe("dm");
    expect(validChatKind("game")).toBe("game");
    expect(validChatKind("public")).toBeNull();
    expect(validChatKind(null)).toBeNull();

    expect(validChatCursor("2026-12-16T12:00:00Z")).toBe("2026-12-16T12:00:00.000Z");
    expect(validChatCursor("not-a-date")).toBeNull();
    expect(validChatCursor(undefined)).toBeNull();
    expect(validChatCursor("x".repeat(65))).toBeNull();

    expect(chatPageLimit(undefined)).toBe(40);
    expect(chatPageLimit(9)).toBe(10);
    expect(chatPageLimit(81)).toBe(80);
    expect(chatPageLimit("30")).toBe(30);
    expect(chatPageLimit(30)).toBe(30);

    expect(validReportReason("spam")).toBe("spam");
    expect(validReportReason("Racism")).toBeNull();
    expect(validReportDetail(undefined)).toEqual({ ok: true, detail: null });
    expect(validReportDetail("  detalhe  ")).toEqual({ ok: true, detail: "detalhe" });
    expect(validReportDetail("x".repeat(300)).ok).toBe(true);
    expect(validReportDetail("x".repeat(301))).toMatchObject({ ok: false });
    expect(validReportDetail("bad\u0001")).toMatchObject({ ok: false });

    expect(chatErrorCopy("too-fast")).toMatchObject({ status: 429, code: "chat_too_fast" });
    expect(chatErrorCopy("not-friends")).toMatchObject({ status: 403, code: "not_friends" });
    expect(chatErrorCopy("blocked")).toMatchObject({ status: 403, code: "chat_blocked" });
    expect(chatErrorCopy("restricted")).toMatchObject({ status: 403, code: "chat_restricted" });
    expect(chatErrorCopy("own-message")).toMatchObject({ status: 400, code: "own_message" });
    expect(chatErrorCopy("deleted")).toMatchObject({ status: 409, code: "message_deleted" });
    expect(chatErrorCopy("too-old")).toMatchObject({ status: 409, code: "message_too_old" });
    expect(chatErrorCopy("invalid-message")).toMatchObject({ status: 400, code: "invalid_message" });
    expect(chatErrorCopy("invalid-reason")).toMatchObject({ status: 400, code: "invalid_report" });
    expect(chatErrorCopy("invalid-detail")).toMatchObject({ status: 400, code: "invalid_report" });
    // Unknown reasons are rejected without leaking a 200 or a 5xx, and always
    // carry a friendly message.
    const unknown = chatErrorCopy("something-new");
    expect(unknown.status).toBe(409);
    expect(unknown.code).toBe("chat_rejected");
    expect(unknown.message.length).toBeGreaterThan(0);
    expect(chatErrorCopy(undefined).status).toBe(409);
    for (const reason of ["too-fast", "not-friends", "blocked", "restricted", "deleted", "too-old"]) {
      expect(chatErrorCopy(reason).message).not.toMatch(/undefined|too-fast|not-friends/);
    }
  });

  it("keeps the Edge Function source wired to every chat action", async () => {
    const source = await readFile(new URL("../supabase/functions/vanta-online/index.ts", import.meta.url), "utf8");
    for (const action of [
      "chat_messages", "chat_send", "chat_mark_read", "chat_delete_message", "chat_edit_message",
      "chat_report_message", "chat_set_block", "chat_block_list", "chat_dm_list", "chat_open_dm",
    ]) {
      expect(source.includes(`case "${action}":`), action).toBe(true);
    }
    expect(source.includes("vanta_chat_send")).toBe(true);
    expect(source.includes("chatErrorCopy")).toBe(true);
    // Chat sends never forward a client-provided sender: the sender is always
    // the authenticated `userId` resolved from the JWT.
    expect(source).toContain("p_user_id: userId");
  });
});

describe("chat client helpers", () => {
  it("merges Realtime rows and authoritative refreshes without duplicates", () => {
    const first = message({ id: "11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa", createdAt: "2026-12-16T12:00:01.000Z" });
    const second = message({ id: "22222222-aaaa-4aaa-8aaa-aaaaaaaaaaaa", createdAt: "2026-12-16T12:00:02.000Z", body: "segunda" });
    const merged = mergeChatMessages([first], [second]);
    expect(merged.map((item) => item.id)).toEqual([first.id, second.id]);

    // Realtime update replaces the same id (edit/tombstone) and keeps order.
    const edited = { ...second, body: "segunda editada", editedAt: "2026-12-16T12:00:03.000Z" };
    const updated = mergeChatMessages(merged, [edited]);
    expect(updated).toHaveLength(2);
    expect(updated[1]).toMatchObject({ body: "segunda editada" });

    // Old page prepended keeps chronological ordering.
    const older = message({ id: "00000000-aaaa-4aaa-8aaa-aaaaaaaaaaaa", createdAt: "2026-12-16T11:59:59.000Z", body: "antiga" });
    const withOlder = mergeChatMessages([first, second], [older]);
    expect(withOlder.map((item) => item.body)).toEqual(["antiga", "olá", "segunda"]);

    // An authoritative row with a reply preview upgrades a partial Realtime row.
    const partial = messageFromRealtimeRow(
      {
        id: "33333333-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        conversation_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        sender_id: PROFILE.id,
        body: "resposta",
        created_at: "2026-12-16T12:00:04.000Z",
        edited_at: null,
        deleted_at: null,
        client_id: null,
        reply_to_id: first.id,
      },
      PROFILE,
    )!;
    expect(partial.replyTo).toBeNull();
    const full = { ...partial, replyTo: { id: first.id, senderId: PROFILE.id, senderName: PROFILE.displayName, body: "olá", deletedAt: null } };
    const upgraded = mergeChatMessages([partial], [full]);
    expect(upgraded[0].replyTo?.body).toBe("olá");

    // Tombstones from Realtime clear the body immediately.
    const tombstone = { ...second, body: null, deletedAt: "2026-12-16T12:00:05.000Z" };
    expect(mergeChatMessages([second], [tombstone])[0]).toMatchObject({ body: null, deletedAt: "2026-12-16T12:00:05.000Z" });
  });

  it("builds messages from partial Realtime rows with safe defaults", () => {
    const built = messageFromRealtimeRow(
      { id: "44444444-aaaa-4aaa-8aaa-aaaaaaaaaaaa", conversation_id: "c", body: "", sender_id: PROFILE.id, created_at: "2026-12-16T12:00:06.000Z" },
      PROFILE,
    );
    expect(built).toMatchObject({ id: "44444444-aaaa-4aaa-8aaa-aaaaaaaaaaaa", body: null, clientId: null, editedAt: null, deletedAt: null });
    expect(messageFromRealtimeRow(null, PROFILE)).toBeNull();
    expect(messageFromRealtimeRow({ body: "sem id" }, PROFILE)).toBeNull();
  });

  it("keeps outbox items shape stable for optimistic sends", () => {
    const item: OutboxItem = {
      clientId: "55555555-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      body: "otimista",
      replyToId: null,
      createdAt: "2026-12-16T12:00:07.000Z",
      status: "sending",
      error: null,
    };
    expect(item.status).toBe("sending");
  });
});
