"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteChatMessage,
  editChatMessage,
  loadChatMessages,
  loadChatSenderProfile,
  markChatRead,
  messageFromRealtimeRow,
  reportChatMessage,
  sendChatMessage,
  setChatBlock,
  type ChatConversation,
  type ChatKind,
  type ChatMessage,
  type ChatReportReason,
  type ChatReplyPreview,
} from "@/online/chat";
import { supabase } from "@/online/supabase";
import type { SocialProfile } from "@/online/types";

export interface OutboxItem {
  clientId: string;
  body: string;
  replyToId: string | null;
  createdAt: string;
  status: "sending" | "failed";
  error: string | null;
}

export interface ChatTarget {
  kind: ChatKind;
  conversationId?: string;
  peerId?: string;
  gameId?: string;
  /** Identity of the signed-in profile (for own-message detection). */
  userId: string;
  /** Signed-in profile used to render own Realtime messages. */
  selfProfile: SocialProfile;
  enabled?: boolean;
}

export interface ChatController {
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  conversation: ChatConversation | null;
  messages: ChatMessage[];
  outbox: OutboxItem[];
  hasMore: boolean;
  loadingOlder: boolean;
  unread: number;
  newBelow: number;
  connection: "connecting" | "live" | "polling" | "offline";
  reload: () => Promise<void>;
  loadOlder: () => Promise<void>;
  send: (body: string, replyToId?: string | null) => Promise<void>;
  retryOutbox: (clientId: string) => Promise<void>;
  discardOutbox: (clientId: string) => void;
  editMessage: (messageId: string, body: string) => Promise<void>;
  deleteMessage: (messageId: string) => Promise<void>;
  reportMessage: (messageId: string, reason: ChatReportReason, detail?: string) => Promise<void>;
  blockUser: (userId: string, blocked: boolean) => Promise<void>;
  markRead: () => Promise<void>;
  noteScrolled: (atBottom: boolean) => void;
  clearNewBelow: () => void;
}

const NEW_MESSAGES_POLL_MS = 20_000;

function sortKey(message: Pick<ChatMessage, "createdAt" | "id">): string {
  return `${message.createdAt}|${message.id}`;
}

/** Merges server messages by id, keeping ascending chronological order. */
export function mergeChatMessages(existing: readonly ChatMessage[], incoming: readonly ChatMessage[]): ChatMessage[] {
  if (incoming.length === 0) return existing as ChatMessage[];
  const map = new Map(existing.map((message) => [message.id, message]));
  for (const message of incoming) {
    const previous = map.get(message.id);
    // Prefer the row that carries more information (authoritative refresh wins
    // over a partial Realtime row: a partial row has no reply preview).
    if (!previous) map.set(message.id, message);
    else if (message.replyTo && !previous.replyTo && message.sender.displayName !== "Jogador") map.set(message.id, message);
    else map.set(message.id, { ...previous, ...message });
  }
  return [...map.values()].sort((a, b) => {
    const ka = sortKey(a);
    const kb = sortKey(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

export function useChat(target: ChatTarget): ChatController {
  const { kind, conversationId, peerId, gameId, userId, selfProfile } = target;
  const enabled = target.enabled !== false;
  const identity = `${kind}|${conversationId ?? ""}|${peerId ?? ""}|${gameId ?? ""}|${userId}`;

  const [status, setStatus] = useState<ChatController["status"]>("idle");
  const [error, setError] = useState<string | null>(null);
  const [conversation, setConversation] = useState<ChatConversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [unread, setUnread] = useState(0);
  const [newBelow, setNewBelow] = useState(0);
  const [connection, setConnection] = useState<ChatController["connection"]>("connecting");

  const conversationRef = useRef<ChatConversation | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const atBottomRef = useRef(true);
  const selfRef = useRef(selfProfile);
  const profileCache = useRef(new Map<string, SocialProfile>());
  const pullTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const markedIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  selfRef.current = selfProfile;
  conversationRef.current = conversation;
  messagesRef.current = messages;

  const reset = useCallback(() => {
    setStatus("loading");
    setError(null);
    setConversation(null);
    setMessages([]);
    setOutbox([]);
    setHasMore(false);
    setLoadingOlder(false);
    setUnread(0);
    setNewBelow(0);
    setConnection("connecting");
    conversationRef.current = null;
    messagesRef.current = [];
    markedIdRef.current = null;
    profileCache.current.clear();
  }, []);

  const applyPage = useCallback(
    (page: Awaited<ReturnType<typeof loadChatMessages>>, mode: "initial" | "pull" | "older") => {
      if (!mountedRef.current) return;
      setConversation((previous) => {
        conversationRef.current = page.conversation;
        return previous && previous.id === page.conversation.id
          ? { ...previous, ...page.conversation, title: page.conversation.title ?? previous.title }
          : page.conversation;
      });
      if (page.conversation.peer) profileCache.current.set(page.conversation.peer.id, page.conversation.peer);
      profileCache.current.set(selfRef.current.id, selfRef.current);
      if (mode === "older") {
        setMessages((previous) => mergeChatMessages(page.messages, previous));
        setHasMore(page.hasMore);
        return;
      }
      setMessages((previous) => mergeChatMessages(previous, page.messages));
      if (mode === "initial") {
        setUnread(page.unread);
        setHasMore(page.hasMore);
      }
    },
    [],
  );

  const fetchPage = useCallback(
    async (options: { before?: string | null; beforeId?: string | null } = {}) => {
      return loadChatMessages({
        kind: options.before ? kind : undefined,
        conversationId: conversationRef.current?.id ?? (options.before ? undefined : conversationId),
        peerId: options.before ? undefined : peerId,
        gameId: options.before ? undefined : gameId,
        before: options.before ?? undefined,
        beforeId: options.beforeId ?? undefined,
      });
    },
    [conversationId, gameId, kind, peerId],
  );

  const reload = useCallback(async () => {
    if (!enabled) return;
    try {
      const page = await loadChatMessages({ kind, conversationId, peerId, gameId });
      applyPage(page, "initial");
      setStatus("ready");
      setError(null);
    } catch (cause) {
      if (!mountedRef.current) return;
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar as mensagens.");
      setStatus("error");
    }
  }, [applyPage, conversationId, enabled, gameId, kind, peerId]);

  // Initial load whenever the target changes.
  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) {
      setStatus("idle");
      return;
    }
    reset();
    void reload();
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, enabled]);

  const pullLatest = useCallback(async () => {
    const current = conversationRef.current;
    if (!current) return;
    try {
      const page = await loadChatMessages({
        conversationId: current.id,
        before: undefined,
        beforeId: undefined,
      });
      applyPage(page, "pull");
      setConnection((value) => (value === "offline" ? "polling" : value));
    } catch {
      /* a failed quiet pull keeps the current list; the next poll retries */
    }
  }, [applyPage]);

  const schedulePull = useCallback(() => {
    if (pullTimer.current) clearTimeout(pullTimer.current);
    pullTimer.current = setTimeout(() => {
      pullTimer.current = null;
      void pullLatest();
    }, 300);
  }, [pullLatest]);

  useEffect(() => {
    return () => {
      if (pullTimer.current) clearTimeout(pullTimer.current);
    };
  }, [identity]);

  // Realtime on the conversation's own channel (separate from the game sync).
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let currentConversationId: string | null = null;

    const handleIncoming = async (row: Record<string, unknown>, isNew: boolean) => {
      const senderId = typeof row.sender_id === "string" ? row.sender_id : "";
      if (!senderId) return;
      let sender = profileCache.current.get(senderId) ?? null;
      if (!sender) {
        if (senderId === selfRef.current.id) {
          sender = selfRef.current;
        } else {
          sender = await loadChatSenderProfile(senderId);
          if (cancelled) return;
          profileCache.current.set(senderId, sender);
        }
      }
      let replyTo: ChatReplyPreview | null = null;
      if (typeof row.reply_to_id === "string") {
        const target = messagesRef.current.find((message) => message.id === row.reply_to_id);
        if (target) {
          replyTo = {
            id: target.id,
            senderId: target.sender.id,
            senderName: target.sender.displayName,
            body: target.deletedAt ? null : target.body,
            deletedAt: target.deletedAt,
          };
        }
      }
      // The own-message profile fetch above is asynchronous; skip inserting a
      // partial row for a message whose full copy is already known.
      if (messagesRef.current.some((message) => message.id === String(row.id))) {
        schedulePull();
        return;
      }
      const message = messageFromRealtimeRow(row, sender, replyTo);
      if (!message || cancelled) return;
      setMessages((previous) => mergeChatMessages(previous, [message]));
      if (isNew && senderId !== selfRef.current.id) {
        if (!atBottomRef.current) setNewBelow((count) => count + 1);
        setUnread((count) => count + 1);
      }
      // Reconcile with the authoritative list (reply preview, deletions).
      schedulePull();
    };

    const join = () => {
      const id = conversationRef.current?.id ?? null;
      if (!id || cancelled || currentConversationId === id) return;
      if (channel) {
        void supabase.removeChannel(channel);
        channel = null;
      }
      currentConversationId = id;
      channel = supabase
        .channel(`vanta-chat-${id}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${id}` },
          (payload) => void handleIncoming((payload.new ?? {}) as Record<string, unknown>, true),
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${id}` },
          (payload) => void handleIncoming((payload.new ?? {}) as Record<string, unknown>, false),
        )
        .subscribe((subscribeStatus) => {
          if (cancelled) return;
          if (subscribeStatus === "SUBSCRIBED") {
            setConnection("live");
            schedulePull();
          } else if (subscribeStatus === "CHANNEL_ERROR" || subscribeStatus === "TIMED_OUT" || subscribeStatus === "CLOSED") {
            setConnection("polling");
          }
        });
    };

    // The conversation id may only be known after the first page loads.
    join();
    const joinTimer = setInterval(join, 500);

    const onReconnect = () => {
      setConnection("connecting");
      schedulePull();
    };
    const onVisibility = () => {
      if (!document.hidden) schedulePull();
    };
    window.addEventListener("online", onReconnect);
    document.addEventListener("visibilitychange", onVisibility);
    const poll = setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      schedulePull();
    }, NEW_MESSAGES_POLL_MS);

    return () => {
      cancelled = true;
      clearInterval(joinTimer);
      clearInterval(poll);
      window.removeEventListener("online", onReconnect);
      document.removeEventListener("visibilitychange", onVisibility);
      if (channel) void supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity, enabled]);

  const noteScrolled = useCallback((atBottom: boolean) => {
    atBottomRef.current = atBottom;
    if (atBottom) setNewBelow(0);
  }, []);

  const clearNewBelow = useCallback(() => setNewBelow(0), []);

  const markRead = useCallback(async () => {
    const current = conversationRef.current;
    if (!current) return;
    const last = messagesRef.current[messagesRef.current.length - 1];
    try {
      const result = await markChatRead(current.id, last?.id ?? null);
      if (!mountedRef.current) return;
      setUnread(result.unread);
      setNewBelow(0);
    } catch {
      /* marking read is best-effort; the server keeps the previous marker */
    }
  }, []);

  // Persist the read marker whenever the newest server message is on screen.
  useEffect(() => {
    const current = conversation;
    if (!current || messages.length === 0 || status !== "ready") return;
    const last = messages[messages.length - 1];
    const key = `${current.id}|${last.id}`;
    if (markedIdRef.current === key) return;
    if (!atBottomRef.current) return;
    if (typeof document !== "undefined" && document.hidden) return;
    markedIdRef.current = key;
    void markRead();
  }, [conversation, markRead, messages, status]);

  const loadOlder = useCallback(async () => {
    const current = conversationRef.current;
    if (!current || loadingOlder) return;
    const oldest = messagesRef.current[0];
    if (!oldest) return;
    setLoadingOlder(true);
    try {
      const page = await loadChatMessages({
        conversationId: current.id,
        before: oldest.createdAt,
        beforeId: oldest.id,
      });
      applyPage(page, "older");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar mensagens anteriores.");
    } finally {
      if (mountedRef.current) setLoadingOlder(false);
    }
  }, [applyPage, loadingOlder]);

  const deliver = useCallback(async (item: OutboxItem) => {
    const current = conversationRef.current;
    try {
      const response = await sendChatMessage({
        conversationId: current?.id,
        kind: current ? undefined : kind,
        peerId: current ? undefined : peerId,
        gameId: current ? undefined : gameId,
        body: item.body,
        clientId: item.clientId,
        replyToId: item.replyToId,
      });
      if (!mountedRef.current) return;
      setOutbox((previous) => previous.filter((entry) => entry.clientId !== item.clientId));
      setMessages((previous) => mergeChatMessages(previous, [response.message]));
      if (!conversationRef.current) {
        // A DM/global conversation created by the first message reveals its id.
        void pullLatest();
      }
      setError(null);
    } catch (cause) {
      if (!mountedRef.current) return;
      setOutbox((previous) => previous.map((entry) =>
        entry.clientId === item.clientId
          ? { ...entry, status: "failed", error: cause instanceof Error ? cause.message : "Falha ao enviar." }
          : entry,
      ));
    }
  }, [gameId, kind, peerId, pullLatest]);

  const send = useCallback(async (body: string, replyToId: string | null = null) => {
    const trimmed = body.replace(/\r\n/g, "\n").trim();
    if (!trimmed) return;
    const item: OutboxItem = {
      clientId: crypto.randomUUID(),
      body: trimmed,
      replyToId,
      createdAt: new Date().toISOString(),
      status: "sending",
      error: null,
    };
    setOutbox((previous) => [...previous, item]);
    atBottomRef.current = true;
    setNewBelow(0);
    await deliver(item);
  }, [deliver]);

  const retryOutbox = useCallback(async (clientId: string) => {
    const item = outbox.find((entry) => entry.clientId === clientId);
    if (!item) return;
    const retry = { ...item, status: "sending" as const, error: null };
    setOutbox((previous) => previous.map((entry) => (entry.clientId === clientId ? retry : entry)));
    await deliver(retry);
  }, [deliver, outbox]);

  const discardOutbox = useCallback((clientId: string) => {
    setOutbox((previous) => previous.filter((entry) => entry.clientId !== clientId));
  }, []);

  const editMessage = useCallback(async (messageId: string, body: string) => {
    const updated = await editChatMessage(messageId, body);
    setMessages((previous) => mergeChatMessages(previous, [updated]));
  }, []);

  const deleteMessage = useCallback(async (messageId: string) => {
    const updated = await deleteChatMessage(messageId);
    setMessages((previous) => mergeChatMessages(previous, [updated]));
  }, []);

  const reportMessage = useCallback(async (messageId: string, reason: ChatReportReason, detail?: string) => {
    await reportChatMessage(messageId, reason, detail);
  }, []);

  const blockUser = useCallback(async (targetId: string, blocked: boolean) => {
    await setChatBlock(targetId, blocked);
    if (blocked) {
      // Global chat hides the blocked author's messages immediately.
      setMessages((previous) => previous.filter((message) => message.sender.id !== targetId));
    } else {
      schedulePull();
    }
  }, [schedulePull]);

  const controller = useMemo<ChatController>(() => ({
    status,
    error,
    conversation,
    messages,
    outbox,
    hasMore,
    loadingOlder,
    unread,
    newBelow,
    connection,
    reload,
    loadOlder,
    send,
    retryOutbox,
    discardOutbox,
    editMessage,
    deleteMessage,
    reportMessage,
    blockUser,
    markRead,
    noteScrolled,
    clearNewBelow,
  }), [
    blockUser, clearNewBelow, connection, conversation, deleteMessage, discardOutbox, editMessage,
    error, hasMore, loadOlder, loadingOlder, markRead, messages, newBelow, noteScrolled, outbox,
    reload, reportMessage, retryOutbox, send, status, unread,
  ]);

  // Expose the fetchPage helper for callers that preload before enabling.
  void fetchPage;
  // `userId` is part of `identity`; reference it so lint keeps the dependency clear.
  void userId;

  return controller;
}
