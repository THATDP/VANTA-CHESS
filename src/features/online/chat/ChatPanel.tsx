"use client";

import { FormEvent, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/controls";
import { useUi } from "@/components/providers/AppProviders";
import type { ChatMessage, ChatReportReason } from "@/online/chat";
import type { OnlineProfile, SocialProfile } from "@/online/types";
import { OnlineAvatar } from "../OnlineAvatar";
import { useChat, type ChatController, type ChatTarget } from "./useChat";

const REPORT_REASONS: { value: ChatReportReason; label: string }[] = [
  { value: "spam", label: "Spam ou propaganda" },
  { value: "abuse", label: "Ofensas ou abuso" },
  { value: "harassment", label: "Assédio" },
  { value: "other", label: "Outro motivo" },
];

/** Local PT-BR time + day grouping label for chat messages. */
function messageTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function dayLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(now) - start(date)) / 86_400_000);
  if (diff <= 0) return "Hoje";
  if (diff === 1) return "Ontem";
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

function profileFromOnline(profile: OnlineProfile): SocialProfile {
  return {
    id: profile.id,
    username: profile.username,
    displayName: profile.display_name,
    avatarUrl: profile.avatar_url,
    isGuest: profile.is_guest,
  };
}

export interface ChatPanelProps {
  profile: OnlineProfile;
  target: Omit<ChatTarget, "userId" | "selfProfile">;
  title: string;
  subtitle?: string;
  /** Optional peer presence for DM headers. */
  peerPresence?: "online" | "away" | "offline" | null;
  /** Rendered above the message list (e.g. "voltar à lista" on mobile). */
  onBack?: () => void;
  /** Renders the panel in a fixed-height flex column for use inside a sheet. */
  className?: string;
  /** Compact header used by the in-game panel. */
  compact?: boolean;
  /** Hide composer controls for read-only situations (e.g. empty conversation id). */
  disabledReason?: string | null;
  /** Called when the user opens a message author's profile. */
  onOpenProfile?: (profile: SocialProfile) => void;
  /** Reports the controller upward (e.g. to show unread badges). */
  onController?: (controller: ChatController) => void;
  /** Notifies the host when the signed-in user blocks/unblocks someone. */
  onBlockedChange?: (userId: string, blocked: boolean) => void;
  placeholder?: string;
}

export function ChatPanel({
  profile,
  target,
  title,
  subtitle,
  peerPresence,
  onBack,
  className = "",
  compact = false,
  disabledReason = null,
  onOpenProfile,
  onController,
  onBlockedChange,
  placeholder = "Escreva uma mensagem…",
}: ChatPanelProps) {
  const ui = useUi();
  const selfProfile = useMemo(() => profileFromOnline(profile), [profile]);
  const chat = useChat({
    ...target,
    userId: profile.id,
    selfProfile,
  });
  const { status, error, conversation, messages, outbox, hasMore, loadingOlder, newBelow, connection } = chat;

  useEffect(() => {
    onController?.(chat);
  }, [chat, onController]);

  const listRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [reportTarget, setReportTarget] = useState<ChatMessage | null>(null);
  const [reportReason, setReportReason] = useState<ChatReportReason>("spam");
  const [reportDetail, setReportDetail] = useState("");
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const stickToBottom = useRef(true);
  const lastCountRef = useRef(0);
  const lastConversationRef = useRef<string | null>(null);

  const total = messages.length + outbox.length;

  const scrollToBottom = useCallback((behavior: ScrollBehavior = "auto") => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior });
    stickToBottom.current = true;
    chat.noteScrolled(true);
  }, [chat]);

  // Jump to the newest message when the conversation changes.
  useEffect(() => {
    const conversationId = conversation?.id ?? null;
    if (conversationId !== lastConversationRef.current) {
      lastConversationRef.current = conversationId;
      lastCountRef.current = 0;
      stickToBottom.current = true;
      requestAnimationFrame(() => scrollToBottom("auto"));
    }
  }, [conversation?.id, scrollToBottom]);

  // Smart autoscroll: follow new messages only when the reader is at the bottom.
  useLayoutEffect(() => {
    if (total === lastCountRef.current) return;
    const previousCount = lastCountRef.current;
    lastCountRef.current = total;
    if (stickToBottom.current) {
      requestAnimationFrame(() => scrollToBottom("auto"));
    } else if (total > previousCount) {
      // Reader is up in history: keep position, the "new messages" pill appears.
    }
  }, [total, scrollToBottom]);

  const onScroll = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distance < 48;
    stickToBottom.current = atBottom;
    chat.noteScrolled(atBottom);
    if (atBottom) chat.clearNewBelow();
  }, [chat]);

  // Load older messages when the reader reaches the top.
  const onScrollForOlder = useCallback(() => {
    const el = listRef.current;
    if (!el || !hasMore || loadingOlder) return;
    if (el.scrollTop < 24) {
      const before = el.scrollHeight;
      void chat.loadOlder().then(() => {
        requestAnimationFrame(() => {
          const node = listRef.current;
          if (node) node.scrollTop += node.scrollHeight - before;
        });
      });
    }
  }, [chat, hasMore, loadingOlder]);

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const body = draft.trim();
    if (!body || sending || disabledReason) return;
    setSending(true);
    setActionError(null);
    setDraft("");
    const replyId = replyTo?.id ?? null;
    setReplyTo(null);
    try {
      await chat.send(body, replyId);
      requestAnimationFrame(() => scrollToBottom("smooth"));
    } finally {
      setSending(false);
      textareaRef.current?.focus();
    }
  };

  const startEdit = (message: ChatMessage) => {
    setMenuFor(null);
    setEditing(message);
    setEditDraft(message.body ?? "");
  };

  const submitEdit = async () => {
    if (!editing) return;
    const body = editDraft.trim();
    if (!body) return;
    try {
      await chat.editMessage(editing.id, body);
      setEditing(null);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Não foi possível editar a mensagem.");
    }
  };

  const confirmDelete = async (message: ChatMessage) => {
    setMenuFor(null);
    const accepted = await ui.confirm({
      title: "Apagar mensagem?",
      message: "A mensagem será marcada como apagada para todos os participantes. Esta ação não pode ser desfeita.",
      confirmLabel: "Apagar",
      danger: true,
    });
    if (!accepted) return;
    try {
      await chat.deleteMessage(message.id);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Não foi possível apagar a mensagem.");
    }
  };

  const submitReport = async () => {
    if (!reportTarget) return;
    setReportBusy(true);
    setReportError(null);
    try {
      await chat.reportMessage(reportTarget.id, reportReason, reportDetail);
      setReportTarget(null);
      setReportDetail("");
      ui.toast("Denúncia registrada para revisão.", "success");
    } catch (cause) {
      setReportError(cause instanceof Error ? cause.message : "Não foi possível registrar a denúncia.");
    } finally {
      setReportBusy(false);
    }
  };

  const toggleBlock = async (message: ChatMessage) => {
    setMenuFor(null);
    const blocked = await ui.confirm({
      title: "Bloquear jogador?",
      message: `${message.sender.displayName} não poderá enviar mensagens diretas para você, nem você para essa pessoa, e as mensagens dessa pessoa no chat global ficam ocultas para você.`,
      confirmLabel: "Bloquear",
      danger: true,
    });
    if (!blocked) return;
    try {
      await chat.blockUser(message.sender.id, true);
      onBlockedChange?.(message.sender.id, true);
      ui.toast(`${message.sender.displayName} foi bloqueado.`, "success");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Não foi possível bloquear o jogador.");
    }
  };

  const insertMention = (author: SocialProfile) => {
    if (!author.username) return;
    const tag = `@${author.username} `;
    setDraft((value) => (value.includes(tag) ? value : `${value}${value && !value.endsWith(" ") ? " " : ""}${tag}`));
    textareaRef.current?.focus();
  };

  const copyMessage = async (message: ChatMessage) => {
    if (!message.body) return;
    setMenuFor(null);
    try {
      await navigator.clipboard.writeText(message.body);
      ui.toast("Mensagem copiada.", "success");
    } catch {
      ui.toast("Não foi possível copiar.", "error");
    }
  };

  // Close an open message menu on outside pointerdown / Escape.
  useEffect(() => {
    if (!menuFor) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-chat-menu]")) return;
      setMenuFor(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuFor(null);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuFor]);

  /* Group messages by day. */
  const grouped = useMemo(() => {
    const groups: { label: string; items: ChatMessage[] }[] = [];
    let lastDay = "";
    for (const message of messages) {
      const label = dayLabel(message.createdAt);
      if (!label) continue;
      if (label !== lastDay) {
        groups.push({ label, items: [] });
        lastDay = label;
      }
      groups[groups.length - 1].items.push(message);
    }
    return groups;
  }, [messages]);

  const blockedState = disabledReason;
  const connectionLabel = connection === "live" ? "Tempo real" : connection === "polling" ? "Atualizando" : connection === "offline" ? "Sem conexão" : "Conectando";

  return (
    <div className={`chat-panel flex min-h-0 flex-col ${className}`} data-chat-kind={target.kind}>
      <header className="chat-head flex items-center gap-2.5 border-b border-line px-3 py-2.5">
        {onBack && (
          <button type="button" className="btn btn-ghost btn-icon btn-sm chat-mobile-back flex-none" onClick={onBack} aria-label="Voltar à lista de conversas">
            <Icon name="left" size={18} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <p className={`${compact ? "text-sm font-semibold" : "display text-lg"} truncate leading-tight`}>{title}</p>
          {(subtitle || peerPresence) && (
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-faint">
              {peerPresence && (
                <span className={`h-1.5 w-1.5 flex-none rounded-full ${peerPresence === "online" ? "bg-ok" : peerPresence === "away" ? "bg-accent" : "bg-faint"}`} aria-hidden="true" />
              )}
              {peerPresence && <span className="flex-none">{peerPresence === "online" ? "Online" : peerPresence === "away" ? "Ausente" : "Offline"}</span>}
              {peerPresence && subtitle && <span className="flex-none text-faint/60">·</span>}
              {subtitle && <span className="truncate">{subtitle}</span>}
            </p>
          )}
        </div>
        <span className="chip flex-none" title={`Canal do chat: ${connectionLabel}`}>
          <span className={`h-1.5 w-1.5 rounded-full ${connection === "live" ? "bg-ok" : connection === "offline" ? "bg-danger" : "bg-accent"}`} />
          <span className="hidden sm:inline">{connectionLabel}</span>
        </span>
      </header>

      <div className="relative min-h-0 flex-1">
        <div
          ref={listRef}
          className="chat-list h-full overflow-y-auto overscroll-contain px-3 py-2"
          onScroll={() => {
            onScroll();
            onScrollForOlder();
          }}
          role="log"
          aria-live="polite"
          aria-label={`Mensagens de ${title}`}
        >
          {status === "loading" && messages.length === 0 ? (
            <div className="flex h-full items-center justify-center gap-2 text-sm text-faint">
              <span className="spinner" /> Carregando mensagens…
            </div>
          ) : status === "error" && messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-sm text-faint">
              <Icon name="alert" size={20} className="text-danger" />
              <p>{error ?? "Não foi possível carregar as mensagens."}</p>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => void chat.reload()}>
                <Icon name="refresh" size={15} /> Tentar novamente
              </button>
            </div>
          ) : messages.length === 0 && outbox.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-center text-sm text-faint">
              <Icon name="chat" size={22} />
              <p>{target.kind === "dm" ? "Nenhuma mensagem ainda. Diga olá!" : target.kind === "game" ? "Nenhuma mensagem na partida." : "Ninguém falou nada ainda. Comece a conversa."}</p>
            </div>
          ) : (
            <>
              {hasMore && (
                <div className="mb-2 flex justify-center">
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => void chat.loadOlder()} disabled={loadingOlder}>
                    {loadingOlder ? <span className="spinner" /> : <Icon name="up" size={15} />} Carregar anteriores
                  </button>
                </div>
              )}
              {grouped.map((group) => (
                <div key={group.label} className="chat-day">
                  <div className="chat-day-label" aria-hidden="true">{group.label}</div>
                  {group.items.map((message) => {
                    const own = message.sender.id === profile.id;
                    const deleted = message.deletedAt !== null;
                    const open = menuFor === message.id;
                    return (
                      <div key={message.id} className={`chat-row ${own ? "is-own" : ""}`} data-deleted={deleted}>
                        {!own && (
                          <button
                            type="button"
                            className="chat-avatar-btn"
                            onClick={() => onOpenProfile?.(message.sender)}
                            aria-label={`Abrir perfil de ${message.sender.displayName}`}
                            disabled={!onOpenProfile}
                          >
                            <OnlineAvatar size="sm" name={message.sender.displayName} avatarUrl={message.sender.avatarUrl} />
                          </button>
                        )}
                        <div className="chat-bubble-wrap">
                          {!own && (
                            <button
                              type="button"
                              className="chat-author"
                              onClick={() => onOpenProfile?.(message.sender)}
                              disabled={!onOpenProfile}
                            >
                              {message.sender.displayName}
                            </button>
                          )}
                          {message.replyTo && (
                            <div className="chat-reply-ref">
                              <span className="font-medium">{message.replyTo.senderName ?? "Jogador"}</span>
                              <span className="text-faint"> · </span>
                              <span>{message.replyTo.deletedAt ? "mensagem apagada" : (message.replyTo.body ?? "").slice(0, 120)}</span>
                            </div>
                          )}
                          <div className={`chat-bubble ${own ? "is-own" : ""}`} data-deleted={deleted}>
                            {deleted ? (
                              <span className="text-faint italic">Mensagem apagada</span>
                            ) : editing?.id === message.id ? (
                              <div className="chat-edit">
                                <textarea
                                  className="input min-h-16 w-full text-sm"
                                  value={editDraft}
                                  maxLength={1000}
                                  onChange={(event) => setEditDraft(event.target.value)}
                                  aria-label="Editar mensagem"
                                />
                                <div className="mt-1 flex justify-end gap-1.5">
                                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancelar</button>
                                  <button type="button" className="btn btn-primary btn-sm" onClick={() => void submitEdit()} disabled={!editDraft.trim()}>Salvar</button>
                                </div>
                              </div>
                            ) : (
                              <p className="chat-body">{message.body}</p>
                            )}
                          </div>
                          <div className="chat-meta">
                            <span>{messageTime(message.createdAt)}</span>
                            {message.editedAt && !deleted && <span> · editada</span>}
                            {!deleted && (
                              <button
                                type="button"
                                className="chat-menu-btn"
                                data-chat-menu
                                aria-label={`Opções da mensagem de ${message.sender.displayName}`}
                                aria-expanded={open}
                                onClick={() => setMenuFor(open ? null : message.id)}
                              >
                                <Icon name="menu" size={13} />
                              </button>
                            )}
                            {open && (
                              <div className="chat-menu" data-chat-menu role="menu">
                                {!deleted && message.body && (
                                  <button type="button" role="menuitem" onClick={() => void copyMessage(message)}>
                                    <Icon name="copy" size={14} /> Copiar
                                  </button>
                                )}
                                {!deleted && (
                                  <button type="button" role="menuitem" onClick={() => { setReplyTo(message); setMenuFor(null); textareaRef.current?.focus(); }}>
                                    <Icon name="undo" size={14} /> Responder
                                  </button>
                                )}
                                {!own && !deleted && message.sender.username && (
                                  <button type="button" role="menuitem" onClick={() => { insertMention(message.sender); setMenuFor(null); }}>
                                    <Icon name="userPlus" size={14} /> Mencionar
                                  </button>
                                )}
                                {own && !deleted && (
                                  <button type="button" role="menuitem" onClick={() => startEdit(message)}>
                                    <Icon name="settings" size={14} /> Editar
                                  </button>
                                )}
                                {own && (
                                  <button type="button" role="menuitem" onClick={() => void confirmDelete(message)}>
                                    <Icon name="trash" size={14} /> Apagar
                                  </button>
                                )}
                                {!own && (
                                  <>
                                    <button type="button" role="menuitem" onClick={() => { setReportTarget(message); setMenuFor(null); setReportError(null); }}>
                                      <Icon name="flag" size={14} /> Denunciar
                                    </button>
                                    <button type="button" role="menuitem" onClick={() => void toggleBlock(message)}>
                                      <Icon name="close" size={14} /> Bloquear
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
              {outbox.map((item) => (
                <div key={item.clientId} className="chat-row is-own" data-pending={item.status}>
                  <div className="chat-bubble-wrap">
                    <div className="chat-bubble is-own">
                      <p className="chat-body">{item.body}</p>
                    </div>
                    <div className="chat-meta">
                      <span>{messageTime(item.createdAt)}</span>
                      {item.status === "sending" ? (
                        <span className="flex items-center gap-1"><span className="spinner !h-3 !w-3" /> enviando…</span>
                      ) : (
                        <span className="flex flex-wrap items-center gap-1 text-danger">
                          falhou{item.error ? `: ${item.error}` : ""}
                          <button type="button" className="underline" onClick={() => void chat.retryOutbox(item.clientId)}>tentar de novo</button>
                          <button type="button" className="underline" onClick={() => chat.discardOutbox(item.clientId)}>descartar</button>
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
        {newBelow > 0 && (
          <button
            type="button"
            className="chat-new-pill"
            onClick={() => {
              scrollToBottom("smooth");
              chat.clearNewBelow();
            }}
          >
            <Icon name="down" size={14} /> {newBelow} nova{newBelow > 1 ? "s" : ""}
          </button>
        )}
      </div>

      {actionError && (
        <p className="mx-3 mb-1 rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs" role="alert">{actionError}</p>
      )}
      {error && messages.length > 0 && (
        <p className="mx-3 mb-1 rounded-lg border border-danger/40 bg-danger/10 px-3 py-1.5 text-xs" role="alert">{error}</p>
      )}

      <footer className="chat-composer border-t border-line px-3 py-2.5">
        {blockedState ? (
          <p className="py-1 text-center text-xs text-faint">{blockedState}</p>
        ) : (
          <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-1.5">
            {replyTo && (
              <div className="chat-reply-bar">
                <span className="truncate text-xs text-dim">
                  Respondendo a <span className="font-medium text-ink">{replyTo.sender.displayName}</span>: {(replyTo.body ?? "").slice(0, 80)}
                </span>
                <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={() => setReplyTo(null)} aria-label="Cancelar resposta">
                  <Icon name="close" size={14} />
                </button>
              </div>
            )}
            <div className="flex items-end gap-2">
              <textarea
                ref={textareaRef}
                className="input chat-input min-h-10 flex-1 resize-none text-sm"
                rows={1}
                placeholder={placeholder}
                value={draft}
                maxLength={1000}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void submit();
                  }
                }}
                aria-label="Mensagem"
              />
              <button type="submit" className="btn btn-primary btn-icon flex-none" disabled={sending || !draft.trim()} aria-label="Enviar mensagem">
                {sending ? <span className="spinner" /> : <Icon name="right" size={18} />}
              </button>
            </div>
            <div className="flex items-center justify-between text-[0.6875rem] text-faint">
              <span>Enter envia · Shift+Enter quebra linha</span>
              <span className="num">{draft.length}/1000</span>
            </div>
          </form>
        )}
      </footer>

      <Modal
        open={reportTarget !== null}
        onClose={() => setReportTarget(null)}
        title="Denunciar mensagem"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setReportTarget(null)}>Cancelar</button>
            <button type="button" className="btn btn-primary" onClick={() => void submitReport()} disabled={reportBusy}>
              {reportBusy ? <span className="spinner" /> : <Icon name="flag" size={16} />} Enviar denúncia
            </button>
          </>
        }
      >
        <p className="mb-3 text-sm text-dim">
          A denúncia será revisada pela moderação. Ela não apaga a mensagem automaticamente.
        </p>
        <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Motivo da denúncia">
          {REPORT_REASONS.map((option) => (
            <label key={option.value} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm ${reportReason === option.value ? "border-accent bg-accent/10" : "border-line"}`}>
              <input
                type="radio"
                name="chat-report-reason"
                value={option.value}
                checked={reportReason === option.value}
                onChange={() => setReportReason(option.value)}
              />
              {option.label}
            </label>
          ))}
        </div>
        <label className="mt-3 flex flex-col gap-1 text-xs text-dim">
          <span>Detalhes (opcional)</span>
          <textarea
            className="input min-h-16"
            maxLength={300}
            value={reportDetail}
            onChange={(event) => setReportDetail(event.target.value)}
            aria-label="Detalhes da denúncia"
          />
        </label>
        {reportError && <p className="mt-2 text-xs text-danger" role="alert">{reportError}</p>}
      </Modal>
    </div>
  );
}
