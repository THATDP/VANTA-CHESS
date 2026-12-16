import { onlineAction } from "./client";
import { supabase } from "./supabase";
import type { PresenceStatus, SocialProfile } from "./types";

export type ChatKind = "global" | "dm" | "game";

export interface ChatReplyPreview {
  id: string;
  senderId: string;
  senderName: string | null;
  body: string | null;
  deletedAt: string | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  sender: SocialProfile;
  /** `null` when the message was soft-deleted (tombstone). */
  body: string | null;
  createdAt: string;
  editedAt: string | null;
  deletedAt: string | null;
  clientId: string | null;
  replyTo: ChatReplyPreview | null;
}

export interface ChatConversation {
  id: string;
  kind: ChatKind;
  title: string | null;
  gameId: string | null;
  peer: SocialProfile | null;
}

export interface ChatMessagesPage {
  conversation: ChatConversation;
  messages: ChatMessage[];
  hasMore: boolean;
  unread: number;
  lastReadAt: string | null;
  serverNowMs: number;
}

export interface DmLastMessage {
  id: string;
  senderId: string;
  body: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface DmConversationSummary {
  id: string;
  peer: SocialProfile;
  peerPresence: PresenceStatus | null;
  lastMessage: DmLastMessage | null;
  unread: number;
  blockedByMe: boolean;
  blockedMe: boolean;
  lastActivityAt: string;
}

export interface ChatBlockEntry {
  profile: SocialProfile;
  blockedAt: string;
}

export interface ChatSendResponse {
  ok: true;
  duplicate: boolean;
  message: ChatMessage;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function normalizeProfile(raw: unknown, fallbackId = ""): SocialProfile {
  const row = isObject(raw) ? raw : {};
  return {
    id: typeof row.id === "string" ? row.id : fallbackId,
    username: typeof row.username === "string" ? row.username : null,
    displayName: typeof row.displayName === "string"
      ? row.displayName
      : typeof row.display_name === "string"
        ? row.display_name
        : "Jogador",
    avatarUrl: typeof row.avatarUrl === "string"
      ? row.avatarUrl
      : typeof row.avatar_url === "string"
        ? row.avatar_url
        : null,
    isGuest: row.isGuest === true || row.is_guest === true,
    ...(typeof row.wins === "number" ? { wins: row.wins } : {}),
    ...(typeof row.losses === "number" ? { losses: row.losses } : {}),
    ...(typeof row.draws === "number" ? { draws: row.draws } : {}),
  };
}

function normalizeMessage(raw: unknown): ChatMessage | null {
  if (!isObject(raw) || typeof raw.id !== "string") return null;
  const senderRaw = isObject(raw.sender) ? raw.sender : {};
  const replyRaw = isObject(raw.replyTo) ? raw.replyTo : null;
  return {
    id: raw.id,
    conversationId: typeof raw.conversationId === "string" ? raw.conversationId : "",
    sender: normalizeProfile(senderRaw),
    body: typeof raw.body === "string" ? raw.body : null,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
    editedAt: typeof raw.editedAt === "string" ? raw.editedAt : null,
    deletedAt: typeof raw.deletedAt === "string" ? raw.deletedAt : null,
    clientId: typeof raw.clientId === "string" ? raw.clientId : null,
    replyTo: replyRaw && typeof replyRaw.id === "string"
      ? {
          id: replyRaw.id,
          senderId: typeof replyRaw.senderId === "string" ? replyRaw.senderId : "",
          senderName: typeof replyRaw.senderName === "string" ? replyRaw.senderName : null,
          body: typeof replyRaw.body === "string" ? replyRaw.body : null,
          deletedAt: typeof replyRaw.deletedAt === "string" ? replyRaw.deletedAt : null,
        }
      : null,
  };
}

/** Builds a ChatMessage from a Realtime `messages` row (partial, no profile). */
export function messageFromRealtimeRow(
  raw: unknown,
  sender: SocialProfile,
  replyTo: ChatReplyPreview | null = null,
): ChatMessage | null {
  if (!isObject(raw) || typeof raw.id !== "string") return null;
  return {
    id: raw.id,
    conversationId: typeof raw.conversation_id === "string" ? raw.conversation_id : "",
    sender,
    body: typeof raw.body === "string" && raw.body.length > 0 ? raw.body : null,
    createdAt: typeof raw.created_at === "string" ? raw.created_at : new Date().toISOString(),
    editedAt: typeof raw.edited_at === "string" ? raw.edited_at : null,
    deletedAt: typeof raw.deleted_at === "string" ? raw.deleted_at : null,
    clientId: typeof raw.client_id === "string" ? raw.client_id : null,
    replyTo,
  };
}

export interface ChatMessagesQuery {
  kind?: ChatKind;
  conversationId?: string;
  peerId?: string;
  gameId?: string;
  before?: string | null;
  beforeId?: string | null;
  limit?: number;
}

export async function loadChatMessages(query: ChatMessagesQuery): Promise<ChatMessagesPage> {
  const response = await onlineAction<Record<string, unknown>>("chat_messages", {
    kind: query.kind,
    conversationId: query.conversationId,
    peerId: query.peerId,
    gameId: query.gameId,
    before: query.before ?? undefined,
    beforeId: query.beforeId ?? undefined,
    limit: query.limit,
  });
  const conversationRaw = isObject(response.conversation) ? response.conversation : {};
  const messages = Array.isArray(response.messages)
    ? response.messages.map(normalizeMessage).filter((item): item is ChatMessage => item !== null)
    : [];
  return {
    conversation: {
      id: typeof conversationRaw.id === "string" ? conversationRaw.id : "",
      kind: (conversationRaw.kind === "dm" || conversationRaw.kind === "game" ? conversationRaw.kind : "global") as ChatKind,
      title: typeof conversationRaw.title === "string" ? conversationRaw.title : null,
      gameId: typeof conversationRaw.gameId === "string" ? conversationRaw.gameId : null,
      peer: isObject(conversationRaw.peer) ? normalizeProfile(conversationRaw.peer) : null,
    },
    messages,
    hasMore: response.hasMore === true,
    unread: typeof response.unread === "number" ? response.unread : 0,
    lastReadAt: typeof response.lastReadAt === "string" ? response.lastReadAt : null,
    serverNowMs: typeof response.serverNowMs === "number" ? response.serverNowMs : Date.now(),
  };
}

export interface SendChatInput {
  kind?: ChatKind;
  conversationId?: string;
  peerId?: string;
  gameId?: string;
  body: string;
  clientId?: string;
  replyToId?: string | null;
}

export async function sendChatMessage(input: SendChatInput): Promise<ChatSendResponse> {
  const response = await onlineAction<{ duplicate?: boolean; message?: unknown }>("chat_send", {
    kind: input.kind,
    conversationId: input.conversationId,
    peerId: input.peerId,
    gameId: input.gameId,
    body: input.body,
    clientId: input.clientId,
    replyToId: input.replyToId ?? undefined,
  });
  const message = normalizeMessage(response.message);
  if (!message) throw new Error("Resposta inválida do chat.");
  return { ok: true, duplicate: response.duplicate === true, message };
}

export async function markChatRead(conversationId: string, messageId?: string | null): Promise<{ unread: number; lastReadAt: string | null }> {
  const response = await onlineAction<{ unread?: number; lastReadAt?: string | null }>("chat_mark_read", {
    conversationId,
    messageId: messageId ?? undefined,
  });
  return {
    unread: typeof response.unread === "number" ? response.unread : 0,
    lastReadAt: typeof response.lastReadAt === "string" ? response.lastReadAt : null,
  };
}

export async function deleteChatMessage(messageId: string): Promise<ChatMessage> {
  const response = await onlineAction<{ message?: unknown }>("chat_delete_message", { messageId });
  const message = normalizeMessage(response.message);
  if (!message) throw new Error("Resposta inválida do chat.");
  return message;
}

export async function editChatMessage(messageId: string, body: string): Promise<ChatMessage> {
  const response = await onlineAction<{ message?: unknown }>("chat_edit_message", { messageId, body });
  const message = normalizeMessage(response.message);
  if (!message) throw new Error("Resposta inválida do chat.");
  return message;
}

export type ChatReportReason = "spam" | "abuse" | "harassment" | "other";

export async function reportChatMessage(messageId: string, reason: ChatReportReason, detail?: string): Promise<string | null> {
  const response = await onlineAction<{ reportId?: string | null }>("chat_report_message", {
    messageId,
    reason,
    detail: detail?.trim() ? detail.trim() : undefined,
  });
  return typeof response.reportId === "string" ? response.reportId : null;
}

export async function setChatBlock(userId: string, blocked: boolean): Promise<boolean> {
  const response = await onlineAction<{ blocked?: boolean }>("chat_set_block", { userId, blocked });
  return response.blocked === true;
}

export async function loadChatBlocks(): Promise<ChatBlockEntry[]> {
  const response = await onlineAction<{ blocked?: unknown[] }>("chat_block_list");
  return Array.isArray(response.blocked)
    ? response.blocked
        .map((entry) => {
          if (!isObject(entry) || !isObject(entry.profile)) return null;
          return {
            profile: normalizeProfile(entry.profile),
            blockedAt: typeof entry.blockedAt === "string" ? entry.blockedAt : new Date().toISOString(),
          };
        })
        .filter((entry): entry is ChatBlockEntry => entry !== null)
    : [];
}

export async function loadDmList(): Promise<{ conversations: DmConversationSummary[]; serverNowMs: number }> {
  const response = await onlineAction<Record<string, unknown>>("chat_dm_list");
  const conversations = Array.isArray(response.conversations)
    ? response.conversations
        .map((raw): DmConversationSummary | null => {
          if (!isObject(raw) || typeof raw.id !== "string" || !isObject(raw.peer)) return null;
          const lastRaw = isObject(raw.lastMessage) ? raw.lastMessage : null;
          const presence = raw.peerPresence === "online" || raw.peerPresence === "away" || raw.peerPresence === "offline"
            ? raw.peerPresence
            : null;
          return {
            id: raw.id,
            peer: normalizeProfile(raw.peer),
            peerPresence: presence,
            lastMessage: lastRaw && typeof lastRaw.id === "string"
              ? {
                  id: lastRaw.id,
                  senderId: typeof lastRaw.senderId === "string" ? lastRaw.senderId : "",
                  body: typeof lastRaw.body === "string" ? lastRaw.body : null,
                  deletedAt: typeof lastRaw.deletedAt === "string" ? lastRaw.deletedAt : null,
                  createdAt: typeof lastRaw.createdAt === "string" ? lastRaw.createdAt : new Date().toISOString(),
                }
              : null,
            unread: typeof raw.unread === "number" ? raw.unread : 0,
            blockedByMe: raw.blockedByMe === true,
            blockedMe: raw.blockedMe === true,
            lastActivityAt: typeof raw.lastActivityAt === "string" ? raw.lastActivityAt : new Date().toISOString(),
          };
        })
        .filter((entry): entry is DmConversationSummary => entry !== null)
    : [];
  return {
    conversations,
    serverNowMs: typeof response.serverNowMs === "number" ? response.serverNowMs : Date.now(),
  };
}

export async function openDmConversation(peerId: string): Promise<string> {
  const response = await onlineAction<{ conversationId?: string }>("chat_open_dm", { peerId });
  if (typeof response.conversationId !== "string" || !response.conversationId) {
    throw new Error("Resposta inválida do chat.");
  }
  return response.conversationId;
}

/**
 * Reads the public profile of a message author for Realtime rows that carry
 * only a sender uuid. RLS (`profiles_read_authenticated`) allows this read for
 * any signed-in profile; failures resolve to a minimal placeholder.
 */
export async function loadChatSenderProfile(userId: string): Promise<SocialProfile> {
  try {
    const { data } = await supabase
      .from("profiles")
      .select("id,username,display_name,avatar_url,is_guest")
      .eq("id", userId)
      .maybeSingle();
    if (data) return normalizeProfile(data, userId);
  } catch {
    /* fall through to placeholder */
  }
  return { id: userId, username: null, displayName: "Jogador", avatarUrl: null, isGuest: false };
}
