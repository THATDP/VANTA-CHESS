"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useUi } from "@/components/providers/AppProviders";
import { TIME_CONTROLS, getTimeControl } from "@/play/timeControls";
import {
  cancelFriendRequest,
  cancelGameInvite,
  createGameInvite,
  removeFriend,
  respondFriendRequest,
  respondGameInvite,
  searchUsers,
  sendFriendRequest,
} from "@/online/client";
import {
  markNotificationRead,
  refreshHub,
  refreshSocial,
  useHub,
} from "@/online/hub";
import {
  inviteIsLive,
  presenceLabel,
  timeControlLabel,
} from "@/online/presentation";
import type {
  FriendEntry,
  FriendRequestEntry,
  GameInviteEntry,
  OnlineNotification,
  SocialProfile,
  UserSearchResult,
} from "@/online/types";
import { OnlineAvatar } from "./OnlineAvatar";

export function OnlineSocialPanel({
  onOpenGame,
  onMessage,
  focus,
}: {
  onOpenGame: (gameId: string) => void;
  /** Opens the direct-message thread with a friend. */
  onMessage?: (profile: SocialProfile) => void;
  focus?: "friends" | "invites";
}) {
  const hub = useHub();
  const social = hub.social;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<UserSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (focus === "invites") {
      document.getElementById("online-invites-title")?.scrollIntoView({ block: "nearest" });
    }
  }, [focus]);

  const run = useCallback(async (key: string, action: () => Promise<string | void>) => {
    setBusy(key);
    setActionError(null);
    setNotice(null);
    try {
      const message = await action();
      if (message) setNotice(message);
      await refreshSocial();
      void refreshHub({ social: false, notifications: true, games: true });
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Não foi possível concluir a ação.");
    } finally {
      setBusy(null);
    }
  }, []);

  const submitSearch = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const term = query.trim().toLowerCase();
    if (!term) {
      setResults(null);
      setSearchError(null);
      return;
    }
    setSearching(true);
    setSearchError(null);
    try {
      setResults(await searchUsers(term));
    } catch (cause) {
      setSearchError(cause instanceof Error ? cause.message : "Não foi possível pesquisar agora.");
    } finally {
      setSearching(false);
    }
  };

  // Keep search rows in sync with social mutations without another request.
  const searchRows = useMemo(() => {
    if (!results) return null;
    return results.map((row) => {
      const friend = social?.friends.find((entry) => entry.profile.id === row.id);
      if (friend) {
        // Search only discloses presence for confirmed friends; once the
        // friendship exists, use the live presence from social_state.
        return { ...row, relationship: "friends" as const, presence: friend.presence };
      }
      const outgoing = social?.outgoingRequests.find((request) => request.profile.id === row.id);
      if (outgoing) return { ...row, relationship: "outgoing" as const, requestId: outgoing.id };
      const incoming = social?.incomingRequests.find((request) => request.profile.id === row.id);
      if (incoming) return { ...row, relationship: "incoming" as const, requestId: incoming.id };
      return row;
    });
  }, [results, social]);

  const handleAdd = (row: UserSearchResult) => run(`add:${row.id}`, async () => {
    const result = await sendFriendRequest(row.id);
    return result.autoAccepted
      ? `Vocês agora são amigos de ${row.displayName}.`
      : `Pedido de amizade enviado para ${row.displayName}.`;
  });

  const inviteFriend = (friend: FriendEntry, timeControlId: string, color: "white" | "black" | "random") => run(`invite:${friend.profile.id}`, async () => {
    const control = getTimeControl(timeControlId);
    await createGameInvite({
      recipientId: friend.profile.id,
      initialMs: control.initialSec * 1000,
      incrementMs: control.incrementSec * 1000,
      color,
    });
    return `Convite enviado para ${friend.profile.displayName}.`;
  });

  const acceptInvite = (invite: GameInviteEntry) => run(`accept-invite:${invite.id}`, async () => {
    const result = await respondGameInvite(invite.id, "accept");
    const related = hub.notifications.find((item) => item.inviteId === invite.id && !item.readAt);
    if (related) void markNotificationRead(related.id);
    if (result.game) {
      onOpenGame(result.game.id);
      return;
    }
    throw new Error("A partida não pôde ser aberta.");
  });

  const incomingInvites = (social?.incomingInvites ?? []).filter((invite) => inviteIsLive(invite, now));
  const outgoingInvites = (social?.outgoingInvites ?? []).filter((invite) => inviteIsLive(invite, now));

  return (
    <section className="rounded-2xl border border-line bg-raised p-4 sm:p-5" aria-labelledby="online-friends-title" id="online-friends">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="eyebrow">Rede</p>
          <h2 id="online-friends-title" className="display mt-1 text-[1.8rem] leading-tight">Amigos</h2>
        </div>
        <Icon name="users" size={22} className="mt-1 text-accent" />
      </div>

      <form className="mt-4 flex gap-2" onSubmit={(event) => void submitSearch(event)}>
        <input
          className="input"
          aria-label="Pesquisar por nome de usuário"
          placeholder="Pesquisar por @usuário"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          maxLength={20}
          value={query}
          onChange={(event) => {
            const next = event.target.value.replace(/[^a-zA-Z0-9_]/g, "");
            setQuery(next);
            if (!next) {
              setResults(null);
              setSearchError(null);
            }
          }}
        />
        <button type="submit" className="btn btn-outline" disabled={searching || !query.trim()}>
          {searching ? <span className="spinner" /> : <Icon name="target" size={16} />} Buscar
        </button>
      </form>

      {searchError && <p className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs" role="alert">{searchError}</p>}
      {actionError && <p className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs" role="alert">{actionError}</p>}
      {notice && <p className="mt-3 rounded-lg border border-ok/40 bg-ok/10 px-3 py-2 text-xs" role="status">{notice}</p>}

      {searchRows && (
        <div className="mt-4">
          <p className="text-xs font-medium text-dim">Resultados</p>
          {searchRows.length === 0 ? (
            <p className="mt-2 text-sm text-faint">Nenhuma conta com esse nome de usuário.</p>
          ) : (
            <div className="mt-1 divide-y divide-line/70">
              {searchRows.map((row) => (
                <SearchRow
                  key={row.id}
                  row={row}
                  busy={busy}
                  onAdd={() => handleAdd(row)}
                  onAcceptIncoming={() => row.requestId && run(`accept:${row.requestId}`, async () => {
                    await respondFriendRequest(row.requestId!, "accept");
                    return `Você e ${row.displayName} agora são amigos.`;
                  })}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {social && social.incomingRequests.length > 0 && (
        <div className="mt-5">
          <p className="text-xs font-medium text-dim">Pedidos recebidos</p>
          <div className="mt-1 divide-y divide-line/70">
            {social.incomingRequests.map((request) => (
              <RequestRow
                key={request.id}
                request={request}
                busy={busy}
                onAccept={() => run(`accept:${request.id}`, async () => {
                  await respondFriendRequest(request.id, "accept");
                  return `Você e ${request.profile.displayName} agora são amigos.`;
                })}
                onDecline={() => run(`decline:${request.id}`, async () => {
                  await respondFriendRequest(request.id, "decline");
                  return "Pedido recusado.";
                })}
              />
            ))}
          </div>
        </div>
      )}

      {social && social.outgoingRequests.length > 0 && (
        <div className="mt-5">
          <p className="text-xs font-medium text-dim">Pedidos enviados</p>
          <div className="mt-1 divide-y divide-line/70">
            {social.outgoingRequests.map((request) => (
              <div key={request.id} className="friend-row">
                <OnlineAvatar size="sm" name={request.profile.displayName} avatarUrl={request.profile.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{request.profile.displayName}</p>
                  <p className="truncate text-xs text-faint">{request.profile.username ? `@${request.profile.username}` : "Jogador"}</p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy === `cancel:${request.id}`}
                  onClick={() => void run(`cancel:${request.id}`, async () => {
                    await cancelFriendRequest(request.id);
                    return "Pedido cancelado.";
                  })}
                >
                  Cancelar
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5" id="online-invites-title">
        <p className="text-xs font-medium text-dim">Convites de partida</p>
        {incomingInvites.length === 0 && outgoingInvites.length === 0 ? (
          <p className="mt-2 text-sm text-faint">Nenhum convite pendente. Convide um amigo para jogar abaixo.</p>
        ) : (
          <div className="mt-1 divide-y divide-line/70">
            {incomingInvites.map((invite) => (
              <div key={invite.id} className="invite-row">
                <OnlineAvatar size="sm" name={invite.profile.displayName} avatarUrl={invite.profile.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{invite.profile.displayName} <span className="font-normal text-faint">convidou você</span></p>
                  <p className="mt-0.5 text-xs text-faint">
                    {timeControlLabel(invite.initialMs, invite.incrementMs)} · expira em {Math.max(0, Math.ceil((Date.parse(invite.expiresAt) - now) / 60_000))} min
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy === `accept-invite:${invite.id}`}
                    onClick={() => void acceptInvite(invite)}
                  >
                    {busy === `accept-invite:${invite.id}` ? <span className="spinner" /> : <Icon name="check" size={15} />} Aceitar
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy === `decline-invite:${invite.id}`}
                    onClick={() => void run(`decline-invite:${invite.id}`, async () => {
                      await respondGameInvite(invite.id, "decline");
                      return "Convite recusado.";
                    })}
                  >
                    Recusar
                  </button>
                </div>
              </div>
            ))}
            {outgoingInvites.map((invite) => (
              <div key={invite.id} className="invite-row">
                <OnlineAvatar size="sm" name={invite.profile.displayName} avatarUrl={invite.profile.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{invite.profile.displayName} <span className="font-normal text-faint">· aguardando resposta</span></p>
                  <p className="mt-0.5 text-xs text-faint">
                    {timeControlLabel(invite.initialMs, invite.incrementMs)} · expira em {Math.max(0, Math.ceil((Date.parse(invite.expiresAt) - now) / 60_000))} min
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy === `cancel-invite:${invite.id}`}
                  onClick={() => void run(`cancel-invite:${invite.id}`, async () => {
                    await cancelGameInvite(invite.id);
                    return "Convite cancelado.";
                  })}
                >
                  Cancelar
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-5 border-t border-line pt-4">
        <div className="flex items-end justify-between gap-3">
          <p className="text-xs font-medium text-dim">Sua lista ({social?.friends.length ?? 0})</p>
          {hub.socialLoading && !social && <span className="spinner" />}
        </div>
        {!social ? (
          <p className="mt-2 text-sm text-faint">Carregando amigos…</p>
        ) : social.friends.length === 0 ? (
          <p className="mt-2 text-sm leading-relaxed text-faint">Pesquise um nome de usuário acima e envie um pedido de amizade.</p>
        ) : (
          <div className="mt-1 divide-y divide-line/70">
            {social.friends.map((friend) => (
              <FriendRow
                key={friend.profile.id}
                friend={friend}
                busy={busy}
                onInvite={(timeControlId, color) => inviteFriend(friend, timeControlId, color)}
                onMessage={onMessage ? () => onMessage(friend.profile) : undefined}
                onRemove={() => run(`remove:${friend.profile.id}`, async () => {
                  await removeFriend(friend.profile.id);
                  return `${friend.profile.displayName} foi removido da sua lista.`;
                })}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function SearchRow({
  row,
  busy,
  onAdd,
  onAcceptIncoming,
}: {
  row: UserSearchResult;
  busy: string | null;
  onAdd: () => void;
  onAcceptIncoming: () => void;
}) {
  return (
    <div className="friend-row">
      <OnlineAvatar size="sm" name={row.displayName} avatarUrl={row.avatarUrl} presence={row.presence} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{row.displayName}</p>
        <p className="truncate text-xs text-faint">
          {row.username ? `@${row.username}` : "Jogador"}
          {row.presence ? ` · ${presenceLabel(row.presence)}` : ""}
        </p>
      </div>
      {row.relationship === "friends" ? (
        <span className="chip">Amigos</span>
      ) : row.relationship === "outgoing" ? (
        <span className="chip">Pedido enviado</span>
      ) : row.relationship === "incoming" ? (
        <button type="button" className="btn btn-primary btn-sm" disabled={busy !== null} onClick={onAcceptIncoming}>
          <Icon name="check" size={15} /> Aceitar
        </button>
      ) : (
        <button type="button" className="btn btn-outline btn-sm" disabled={busy === `add:${row.id}`} onClick={onAdd}>
          {busy === `add:${row.id}` ? <span className="spinner" /> : <Icon name="userPlus" size={15} />} Adicionar
        </button>
      )}
    </div>
  );
}

function RequestRow({
  request,
  busy,
  onAccept,
  onDecline,
}: {
  request: FriendRequestEntry;
  busy: string | null;
  onAccept: () => void;
  onDecline: () => void;
}) {
  return (
    <div className="friend-row">
      <OnlineAvatar size="sm" name={request.profile.displayName} avatarUrl={request.profile.avatarUrl} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{request.profile.displayName}</p>
        <p className="truncate text-xs text-faint">{request.profile.username ? `@${request.profile.username}` : "Jogador"}</p>
      </div>
      <div className="flex gap-1.5">
        <button type="button" className="btn btn-primary btn-sm" disabled={busy === `accept:${request.id}`} onClick={onAccept}>
          {busy === `accept:${request.id}` ? <span className="spinner" /> : <Icon name="check" size={15} />} Aceitar
        </button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy === `decline:${request.id}`} onClick={onDecline}>
          Recusar
        </button>
      </div>
    </div>
  );
}

function FriendRow({
  friend,
  busy,
  onInvite,
  onMessage,
  onRemove,
}: {
  friend: FriendEntry;
  busy: string | null;
  onInvite: (timeControlId: string, color: "white" | "black" | "random") => void;
  onMessage?: () => void;
  onRemove: () => void;
}) {
  const ui = useUi();
  const [inviting, setInviting] = useState(false);
  const [timeControlId, setTimeControlId] = useState("3+2");
  const [color, setColor] = useState<"white" | "black" | "random">("random");
  const invitingBusy = busy === `invite:${friend.profile.id}`;

  const remove = async () => {
    const accepted = await ui.confirm({
      title: "Remover amigo?",
      message: `${friend.profile.displayName} sairá da sua lista de amigos. Vocês poderão enviar novos pedidos depois.`,
      confirmLabel: "Remover",
      danger: true,
    });
    if (accepted) onRemove();
  };

  return (
    <div className="friend-row flex-col !items-stretch">
      <div className="flex items-center gap-3">
        <OnlineAvatar size="sm" name={friend.profile.displayName} avatarUrl={friend.profile.avatarUrl} presence={friend.presence} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{friend.profile.displayName}</p>
          <p className="truncate text-xs text-faint">
            {friend.profile.username ? `@${friend.profile.username}` : "Jogador"} · {presenceLabel(friend.presence)}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {onMessage && (
            <button
              type="button"
              className="btn btn-outline btn-sm"
              aria-label={`Enviar mensagem para ${friend.profile.displayName}`}
              title="Mensagem direta"
              onClick={onMessage}
            >
              <Icon name="chat" size={14} /> <span className="hidden sm:inline">Mensagem</span>
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline btn-sm"
            aria-expanded={inviting}
            onClick={() => setInviting((value) => !value)}
          >
            <Icon name="play" size={14} /> Convidar
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            aria-label={`Remover ${friend.profile.displayName}`}
            title="Remover amigo"
            disabled={busy === `remove:${friend.profile.id}`}
            onClick={() => void remove()}
          >
            <Icon name="trash" size={15} />
          </button>
        </div>
      </div>
      {inviting && (
        <div className="mt-2 rounded-xl border border-line bg-bg p-3">
          <p className="text-xs font-medium text-dim">Controle de tempo</p>
          <div className="mt-1.5 grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Controle de tempo do convite">
            {TIME_CONTROLS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={timeControlId === item.id}
                onClick={() => setTimeControlId(item.id)}
                className={`rounded-lg border px-2 py-1.5 text-xs transition-colors ${timeControlId === item.id ? "border-accent bg-accent/10 text-ink" : "border-line text-dim hover:border-faint"}`}
                title={item.group}
              >
                {item.label}
              </button>
            ))}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="seg grid grid-cols-3" role="group" aria-label="Sua cor no convite">
              {([["white", "Brancas"], ["random", "Aleatória"], ["black", "Pretas"]] as const).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={color === value} onClick={() => setColor(value)}>{label}</button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={invitingBusy}
              onClick={() => {
                onInvite(timeControlId, color);
                setInviting(false);
              }}
            >
              {invitingBusy ? <span className="spinner" /> : <Icon name="mail" size={15} />} Enviar convite
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export type { SocialProfile, OnlineNotification };
