"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useUi } from "@/components/providers/AppProviders";
import {
  loadDmList,
  setChatBlock,
  type DmConversationSummary,
} from "@/online/chat";
import { refreshHub, useHub } from "@/online/hub";
import { presenceLabel, relativeTime } from "@/online/presentation";
import { supabase } from "@/online/supabase";
import type { OnlineProfile, SocialProfile } from "@/online/types";
import { OnlineAvatar } from "./OnlineAvatar";
import { ChatPanel } from "./chat/ChatPanel";

function previewText(entry: DmConversationSummary, selfId: string): string {
  const last = entry.lastMessage;
  if (!last) return "Sem mensagens ainda";
  if (last.deletedAt) return "Mensagem apagada";
  const prefix = last.senderId === selfId ? "Você: " : "";
  return `${prefix}${last.body ?? ""}`;
}

export function OnlineDmSection({
  profile,
  focusDm,
  onFocusHandled,
  onOpenProfile,
  onUnreadChange,
}: {
  profile: OnlineProfile;
  /** Peer id requested from a notification/deep link (`?dm=`). */
  focusDm?: string | null;
  onFocusHandled?: () => void;
  onOpenProfile?: (profile: SocialProfile) => void;
  onUnreadChange?: (unread: number) => void;
}) {
  const hub = useHub();
  const ui = useUi();
  const [conversations, setConversations] = useState<DmConversationSummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [activePeerId, setActivePeerId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<"list" | "thread">("list");
  const [activityAt, setActivityAt] = useState(() => Date.now());

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const result = await loadDmList();
      setConversations(result.conversations);
      setActivityAt(result.serverNowMs || Date.now());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar suas conversas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initial = window.setTimeout(() => void refresh(), 0);
    const poll = window.setInterval(() => {
      if (typeof document !== "undefined" && document.hidden) return;
      void refresh(true);
    }, 20_000);
    // Realtime on conversations/messages keeps the list current without relying
    // on the global hub channel (which handles notifications only).
    const channel = supabase
      .channel("vanta-dm-list")
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "messages" }, () => void refresh(true))
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "messages" }, () => void refresh(true))
      .subscribe();
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(poll);
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  const friends = useMemo(() => hub.social?.friends ?? [], [hub.social]);

  // Presence for friends comes from the hub social state (fresh via ping/presence events).
  const presenceByPeer = useMemo(() => {
    const map = new Map<string, "online" | "away" | "offline">();
    for (const friend of friends) map.set(friend.profile.id, friend.presence);
    return map;
  }, [friends]);

  const friendIds = useMemo(() => new Set(friends.map((friend) => friend.profile.id)), [friends]);

  // Friends with no conversation yet appear as startable chats (after any existing ones).
  const rows = useMemo(() => {
    const byPeer = new Map((conversations ?? []).map((entry) => [entry.peer.id, entry]));
    const list: DmConversationSummary[] = [];
    for (const entry of conversations ?? []) {
      if (friendIds.has(entry.peer.id)) list.push(entry);
    }
    for (const friend of friends) {
      if (byPeer.has(friend.profile.id)) continue;
      list.push({
        id: `friend:${friend.profile.id}`,
        peer: friend.profile,
        peerPresence: friend.presence,
        lastMessage: null,
        unread: 0,
        blockedByMe: false,
        blockedMe: false,
        lastActivityAt: friend.since,
      });
    }
    const term = query.trim().toLowerCase().replace(/^@/, "");
    return list
      .map((entry) => ({
        ...entry,
        peerPresence: presenceByPeer.get(entry.peer.id) ?? entry.peerPresence,
      }))
      .filter((entry) => {
        if (!term) return true;
        return entry.peer.displayName.toLowerCase().includes(term)
          || (entry.peer.username ?? "").toLowerCase().includes(term);
      })
      .sort((a, b) => {
        if (a.lastMessage && b.lastMessage) return Date.parse(b.lastActivityAt) - Date.parse(a.lastActivityAt);
        if (a.lastMessage) return -1;
        if (b.lastMessage) return 1;
        return a.peer.displayName.localeCompare(b.peer.displayName);
      });
  }, [conversations, friendIds, friends, presenceByPeer, query]);

  const totalUnread = useMemo(
    () => (conversations ?? []).filter((entry) => friendIds.has(entry.peer.id)).reduce((sum, entry) => sum + entry.unread, 0),
    [conversations, friendIds],
  );

  useEffect(() => {
    onUnreadChange?.(totalUnread);
  }, [onUnreadChange, totalUnread]);

  const active = activePeerId
    ? rows.find((entry) => entry.peer.id === activePeerId)
      ?? (conversations ?? []).find((entry) => entry.peer.id === activePeerId)
      ?? null
    : null;

  const requestActivityRefresh = useCallback(() => {
    void refresh(true);
    void refreshHub({ social: false, notifications: true, games: false });
  }, [refresh]);

  // Deep link (`?dm=` or a DM notification): open that friend's thread. The
  // state update happens through the same handler as a click so the effect only
  // synchronizes with the external request prop.
  const focusKnown = !!focusDm && rows.some((entry) => entry.peer.id === focusDm);
  const focusMissing = !!focusDm && !loading && !!conversations && !focusKnown;
  useEffect(() => {
    if (!focusDm) return;
    if (focusKnown) {
      const timer = window.setTimeout(() => {
        setActivePeerId(focusDm);
        setMobileView("thread");
        onFocusHandled?.();
      }, 0);
      return () => window.clearTimeout(timer);
    }
    if (focusMissing) {
      const timer = window.setTimeout(() => {
        ui.toast("Essa conversa não está disponível: só é possível trocar mensagens diretas com amigos.", "error");
        onFocusHandled?.();
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [focusDm, focusKnown, focusMissing, onFocusHandled, ui]);

  const select = (peerId: string) => {
    setActivePeerId(peerId);
    setMobileView("thread");
  };

  const closeThread = () => {
    setActivePeerId(null);
    setMobileView("list");
  };

  const toggleBlockPeer = async () => {
    if (!active) return;
    const blocking = !active.blockedByMe;
    const accepted = await ui.confirm({
      title: blocking ? "Bloquear jogador?" : "Desbloquear jogador?",
      message: blocking
        ? `${active.peer.displayName} não poderá trocar mensagens diretas com você e as mensagens dessa pessoa no chat global ficam ocultas para você.`
        : `${active.peer.displayName} poderá voltar a enviar mensagens diretas se você permitir.`,
      confirmLabel: blocking ? "Bloquear" : "Desbloquear",
      danger: blocking,
    });
    if (!accepted) return;
    try {
      await setChatBlock(active.peer.id, blocking);
      ui.toast(blocking ? `${active.peer.displayName} foi bloqueado.` : `${active.peer.displayName} foi desbloqueado.`, "success");
      requestActivityRefresh();
    } catch (cause) {
      ui.toast(cause instanceof Error ? cause.message : "Não foi possível atualizar o bloqueio.", "error");
    }
  };

  return (
    <section
      id="online-dms"
      className="rounded-2xl border border-line bg-raised p-4 sm:p-5"
      aria-labelledby="online-dms-title"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Mensagens diretas</p>
          <h2 id="online-dms-title" className="display mt-1 text-[1.8rem] leading-tight">
            Conversas com amigos {totalUnread > 0 && <span className="chat-unread-pill ml-1 align-middle">{totalUnread > 99 ? "99+" : totalUnread}</span>}
          </h2>
        </div>
        <Icon name="mail" size={22} className="mt-1 text-accent" />
      </div>

      <div className="chat-dm-panel chat-dm-layout" data-mobile-view={active ? mobileView : "list"}>
        <div className="flex min-w-0 flex-col gap-2">
          <label className="relative block">
            <span className="sr-only">Pesquisar conversas</span>
            <input
              className="input pl-9"
              placeholder="Pesquisar conversas ou amigos"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label="Pesquisar conversas"
            />
            <Icon name="target" size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          </label>
          <div className="chat-dm-list" role="list" aria-label="Conversas diretas">
            {loading && !conversations ? (
              <p className="flex items-center justify-center gap-2 px-3 py-6 text-sm text-faint"><span className="spinner" /> Carregando conversas…</p>
            ) : error && !conversations ? (
              <div className="flex flex-col items-center gap-2 px-3 py-6 text-center text-sm text-faint">
                <p>{error}</p>
                <button type="button" className="btn btn-outline btn-sm" onClick={() => void refresh()}><Icon name="refresh" size={14} /> Tentar novamente</button>
              </div>
            ) : rows.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm leading-relaxed text-faint">
                {query.trim()
                  ? "Nenhuma conversa encontrada."
                  : "Adicione amigos na seção de amigos para conversar por mensagem direta."}
              </p>
            ) : rows.map((entry) => {
              const selected = active?.peer.id === entry.peer.id;
              const isFriend = friendIds.has(entry.peer.id);
              return (
                <button
                  key={entry.peer.id}
                  type="button"
                  role="listitem"
                  className="chat-dm-row"
                  aria-current={selected ? "true" : undefined}
                  data-peer={entry.peer.id}
                  onClick={() => select(entry.peer.id)}
                >
                  <OnlineAvatar size="sm" name={entry.peer.displayName} avatarUrl={entry.peer.avatarUrl} presence={entry.peerPresence} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium">{entry.peer.displayName}</span>
                      {entry.lastMessage && (
                        <span className="num flex-none text-[0.6875rem] text-faint">{relativeTime(entry.lastActivityAt, activityAt)}</span>
                      )}
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className={`truncate text-xs ${entry.unread > 0 ? "text-ink" : "text-faint"}`}>
                        {entry.blockedByMe || entry.blockedMe ? "Conversa bloqueada" : previewText(entry, profile.id)}
                      </span>
                      {entry.unread > 0 && <span className="chat-unread-pill flex-none">{entry.unread > 99 ? "99+" : entry.unread}</span>}
                    </span>
                    {!isFriend && (
                      <span className="mt-0.5 block text-[0.6875rem] text-faint">Somente amigos podem trocar mensagens diretas</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-w-0">
          {active ? (
            <div className="chat-shell chat-shell-desktop">
              <ChatPanel
                profile={profile}
                target={{ kind: "dm", peerId: active.peer.id }}
                title={active.peer.displayName}
                subtitle={active.peer.username ? `@${active.peer.username}` : undefined}
                peerPresence={active.peerPresence}
                onBack={closeThread}
                onOpenProfile={onOpenProfile}
                onBlockedChange={() => requestActivityRefresh()}
                disabledReason={
                  active.blockedByMe || active.blockedMe
                    ? active.blockedByMe
                      ? "Você bloqueou este jogador. Desbloqueie para voltar a enviar mensagens."
                      : "Não é possível enviar mensagens: você foi bloqueado por este jogador."
                    : !friendIds.has(active.peer.id)
                      ? "Só é possível trocar mensagens diretas com amigos."
                      : null
                }
                placeholder={`Mensagem para ${active.peer.displayName}…`}
                className="min-h-0 flex-1"
              />
              {friendIds.has(active.peer.id) && (
                <div className="flex items-center justify-between gap-2 border-t border-line px-3 py-1.5 text-[0.6875rem] text-faint">
                  <span className="flex items-center gap-1.5">
                    <span className={`h-1.5 w-1.5 rounded-full ${active.peerPresence === "online" ? "bg-ok" : active.peerPresence === "away" ? "bg-accent" : "bg-faint"}`} />
                    {presenceLabel(active.peerPresence)}
                  </span>
                  <button type="button" className="underline-offset-2 hover:underline" onClick={() => void toggleBlockPeer()}>
                    {active.blockedByMe ? "Desbloquear" : "Bloquear"}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="chat-shell chat-shell-desktop chat-empty-thread items-center justify-center px-4 text-center text-sm text-faint">
              <div className="flex flex-col items-center gap-2">
                <Icon name="mail" size={24} />
                <p>Escolha uma conversa para ler e responder.</p>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
