"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useUi } from "@/components/providers/AppProviders";
import { TIME_CONTROLS, getTimeControl } from "@/play/timeControls";
import { loadOnlineHistory, listPublicGames, onlineAction } from "@/online/client";
import { supabase } from "@/online/supabase";
import type { OnlineHistoryItem, OnlineProfile, PublicLobby } from "@/online/types";
import { terminationLabel } from "@/online/presentation";
import { OnlineAvatar } from "./OnlineAvatar";
import { OnlineProfileCard } from "./OnlineProfileCard";
import { MyGamesSection } from "./MyGamesSection";
import { OnlineDmSection } from "./OnlineDmSection";
import { OnlineGlobalChat } from "./OnlineGlobalChat";
import { OnlineSocialPanel } from "./OnlineSocialPanel";
import type { SocialProfile } from "@/online/types";

function prettyTime(initialMs: number, incrementMs: number): string {
  if (initialMs <= 0) return "Sem relógio";
  const minutes = initialMs / 60_000;
  const base = Number.isInteger(minutes) ? `${minutes} min` : `${Math.floor(initialMs / 1000)} s`;
  return incrementMs > 0 ? `${base} + ${Math.floor(incrementMs / 1000)} s` : base;
}

function prettyDate(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

export function OnlineLobby({
  profile,
  onProfileChanged,
  onSignOut,
  onOpenGame,
  onOpenProfile,
  focus,
  focusDm,
}: {
  profile: OnlineProfile;
  onProfileChanged: (profile: OnlineProfile) => void;
  onSignOut: () => void;
  onOpenGame: (id: string) => void;
  onOpenProfile?: (profile: SocialProfile) => void;
  focus?: "friends" | "invites";
  /** Peer requested from a DM notification or `?dm=` link. */
  focusDm?: string | null;
}) {
  const ui = useUi();
  const [timeControlId, setTimeControlId] = useState("3+2");
  const [color, setColor] = useState<"white" | "black" | "random">("random");
  const [inviteCode, setInviteCode] = useState("");
  const [publicGames, setPublicGames] = useState<PublicLobby[]>([]);
  const [history, setHistory] = useState<OnlineHistoryItem[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [eventPeer, setEventPeer] = useState<string | null>(null);
  const dmPeer = eventPeer ?? focusDm ?? null;
  const [dmUnread, setDmUnread] = useState(0);

  const control = useMemo(() => getTimeControl(timeControlId), [timeControlId]);

  // Cross-screen navigation: "Mensagem" on a friend row and notification taps.
  useEffect(() => {
    const onOpenDm = (event: Event) => {
      const peerId = (event as CustomEvent<string>).detail;
      if (typeof peerId === "string" && peerId) {
        setEventPeer(peerId);
        requestAnimationFrame(() => {
          document.getElementById("online-dms")?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
    };
    const onOpenChat = () => {
      document.getElementById("online-chat")?.scrollIntoView({ behavior: "smooth", block: "start" });
    };
    window.addEventListener("vanta:open-dm", onOpenDm);
    window.addEventListener("vanta:open-chat", onOpenChat);
    return () => {
      window.removeEventListener("vanta:open-dm", onOpenDm);
      window.removeEventListener("vanta:open-chat", onOpenChat);
    };
  }, []);

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const [rooms, recent] = await Promise.all([listPublicGames(), loadOnlineHistory()]);
      setPublicGames(rooms);
      setHistory(recent);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível atualizar as salas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const initialRefresh = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => void refresh(true), 15_000);
    const channel = supabase
      .channel("vanta-online-lobby")
      .on("postgres_changes", { event: "*", schema: "public", table: "games" }, () => void refresh(true))
      .subscribe();
    return () => {
      window.clearTimeout(initialRefresh);
      window.clearInterval(timer);
      void supabase.removeChannel(channel);
    };
  }, [refresh]);

  const matchPublic = async () => {
    setBusy("match");
    setError(null);
    try {
      const { game, created } = await onlineAction<{ game: { id: string; status: string }; created: boolean }>("match_public", {
        initialMs: control.initialSec * 1000,
        incrementMs: control.incrementSec * 1000,
        color,
      });
      if (created || game.status === "waiting") ui.toast("Busca pública criada. A sala ficará aberta até alguém entrar.", "success");
      onOpenGame(game.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "A busca pública falhou.");
    } finally {
      setBusy(null);
    }
  };

  const createPrivate = async () => {
    setBusy("private");
    setError(null);
    try {
      const { game } = await onlineAction<{ game: { id: string } }>("create_private", {
        initialMs: control.initialSec * 1000,
        incrementMs: control.incrementSec * 1000,
        color,
      });
      onOpenGame(game.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível criar o convite.");
    } finally {
      setBusy(null);
    }
  };

  const messageFriend = (friend: SocialProfile) => {
    setEventPeer(friend.id);
    requestAnimationFrame(() => {
      document.getElementById("online-dms")?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  };

  const joinPublic = async (id: string) => {
    setBusy(`join:${id}`);
    setError(null);
    try {
      const { game } = await onlineAction<{ game: { id: string } }>("join_public", { gameId: id });
      onOpenGame(game.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível entrar na sala.");
      void refresh(true);
    } finally {
      setBusy(null);
    }
  };

  const joinInvite = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = inviteCode.trim().toUpperCase();
    if (!/^[A-HJ-NP-Z2-9]{9}$/.test(code)) {
      setError("O código de convite deve ter 9 caracteres.");
      return;
    }
    setBusy("invite");
    setError(null);
    try {
      const { game } = await onlineAction<{ game: { id: string } }>("join_invite", { code });
      onOpenGame(game.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Código inválido ou sala encerrada.");
    } finally {
      setBusy(null);
    }
  };

  const refreshProfile = async (next: OnlineProfile) => {
    onProfileChanged(next);
    await refresh(true);
  };

  return (
    <div className="page online-page">
      <div className="mb-7">
        <p className="eyebrow">VANTA CHESS · ONLINE</p>
        <div className="mt-2 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="display text-[2.5rem] leading-none sm:text-[3rem]">Jogar online</h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-dim">Partidas validadas pelo servidor, com reconexão, relógios compartilhados e histórico associado ao seu perfil.</p>
          </div>
          <span className="chip"><span className="h-1.5 w-1.5 rounded-full bg-ok" /> Sessão online ativa</span>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-8">
        <div className="flex min-w-0 flex-col gap-6">
          <section className="rounded-2xl border border-line bg-raised p-4 sm:p-5" aria-labelledby="online-new-game-title">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="eyebrow">Nova partida</p>
                <h2 id="online-new-game-title" className="display mt-1 text-[1.8rem] leading-tight">Encontre alguém para jogar</h2>
              </div>
              <Icon name="users" size={22} className="mt-1 text-accent" />
            </div>

            <div className="mt-5 grid gap-5 sm:grid-cols-2">
              <div>
                <p className="mb-2 text-xs font-medium text-dim">Controle de tempo</p>
                <div className="grid grid-cols-4 gap-1.5" role="radiogroup" aria-label="Controle de tempo online">
                  {TIME_CONTROLS.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="radio"
                      aria-checked={timeControlId === item.id}
                      onClick={() => setTimeControlId(item.id)}
                      className={`rounded-lg border px-2 py-1.5 text-xs transition-colors ${timeControlId === item.id ? "border-accent bg-accent/10 text-ink" : "border-line text-dim hover:border-faint"}`}
                      title={`${item.group}${item.incrementSec ? ` · +${item.incrementSec}s por lance` : ""}`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <p className="mb-2 text-xs font-medium text-dim">Sua cor</p>
                <div className="seg grid w-full grid-cols-3" role="group" aria-label="Cor online">
                  {([
                    ["white", "Brancas"],
                    ["random", "Aleatória"],
                    ["black", "Pretas"],
                  ] as const).map(([value, label]) => (
                    <button key={value} type="button" aria-pressed={color === value} onClick={() => setColor(value)}>{label}</button>
                  ))}
                </div>
                <p className="mt-2 text-xs text-faint">Na busca pública, a cor é respeitada quando houver uma sala compatível.</p>
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-2 sm:flex-row">
              <button type="button" className="btn btn-primary btn-lg flex-1" onClick={() => void matchPublic()} disabled={busy !== null}>
                {busy === "match" ? <span className="spinner" /> : <Icon name="play" size={18} />}
                {busy === "match" ? "Procurando…" : "Buscar partida pública"}
              </button>
              <button type="button" className="btn btn-outline btn-lg flex-1" onClick={() => void createPrivate()} disabled={busy !== null}>
                {busy === "private" ? <span className="spinner" /> : <Icon name="copy" size={18} />}
                Criar convite privado
              </button>
            </div>

            <form className="mt-4 flex gap-2 border-t border-line pt-4" onSubmit={(event) => void joinInvite(event)}>
              <input
                className="input num uppercase tracking-[0.12em]"
                aria-label="Código de convite"
                placeholder="CÓDIGO DO CONVITE"
                maxLength={9}
                value={inviteCode}
                onChange={(event) => setInviteCode(event.target.value.replace(/[^a-z0-9]/gi, "").toUpperCase())}
              />
              <button type="submit" className="btn btn-outline" disabled={busy !== null || inviteCode.length !== 9}>
                {busy === "invite" ? <span className="spinner" /> : <Icon name="right" size={18} />}
                Entrar
              </button>
            </form>
            <p className="mt-3 text-xs leading-relaxed text-faint">A sala pública não simula oponentes: ela só aparece quando uma sessão real está aguardando. Convites privados só podem ser usados por quem recebeu o código/link.</p>
          </section>

          {error && <p className="rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm" role="alert">{error}</p>}

          <MyGamesSection userId={profile.id} onOpenGame={onOpenGame} />

          <OnlineSocialPanel focus={focus} onOpenGame={onOpenGame} onMessage={messageFriend} />

          <OnlineDmSection
            profile={profile}
            focusDm={dmPeer}
            onFocusHandled={() => setEventPeer(null)}
            onOpenProfile={onOpenProfile}
            onUnreadChange={setDmUnread}
          />

          <OnlineGlobalChat profile={profile} onOpenProfile={onOpenProfile} />

          <section aria-labelledby="public-rooms-title">
            <div className="mb-3 flex items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Salas abertas</p>
                <h2 id="public-rooms-title" className="display mt-1 text-2xl">Partidas públicas</h2>
              </div>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()} disabled={loading} aria-label="Atualizar salas públicas">
                <Icon name="refresh" size={16} /> Atualizar
              </button>
            </div>
            <div className="divide-y divide-line border-y border-line">
              {loading && publicGames.length === 0 ? (
                <p className="py-6 text-center text-sm text-faint">Carregando salas…</p>
              ) : publicGames.length === 0 ? (
                <p className="py-7 text-center text-sm leading-relaxed text-faint">Nenhuma sala pública está aguardando agora.<br />Você pode abrir uma busca pública acima.</p>
              ) : publicGames.map((room) => (
                <div key={room.id} className="flex items-center justify-between gap-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{room.creatorName} <span className="text-faint">· {room.color === "w" ? "Brancas" : "Pretas"}</span></p>
                    <p className="mt-0.5 text-xs text-faint">{prettyTime(room.initialMs, room.incrementMs)} · aguardando adversário</p>
                  </div>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => void joinPublic(room.id)} disabled={busy !== null}>
                    {busy === `join:${room.id}` ? <span className="spinner" /> : <Icon name="right" size={15} />}
                    Entrar
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section aria-labelledby="online-history-title">
            <div className="mb-3 flex items-end justify-between gap-3">
              <div>
                <p className="eyebrow">Seu histórico</p>
                <h2 id="online-history-title" className="display mt-1 text-2xl">Partidas online recentes</h2>
              </div>
              <span className="text-xs text-faint">{history.length} recentes</span>
            </div>
            <div className="divide-y divide-line border-y border-line">
              {history.length === 0 ? (
                <p className="py-6 text-center text-sm text-faint">Suas partidas concluídas aparecerão aqui.</p>
              ) : history.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm transition-colors hover:bg-raised/70"
                  onClick={() => onOpenGame(item.id)}
                  aria-label={`Rever partida: ${item.outcome === "win" ? "vitória" : item.outcome === "loss" ? "derrota" : "empate"} contra ${item.opponent}`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <OnlineAvatar size="sm" name={item.opponent} avatarUrl={item.opponentAvatarUrl ?? null} />
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{item.outcome === "win" ? "Vitória" : item.outcome === "loss" ? "Derrota" : "Empate"} <span className="font-normal text-faint">· {item.opponent}</span></span>
                      <span className="mt-0.5 block text-xs text-faint">
                        {prettyDate(item.endedAt)} · {item.color === "w" ? "Brancas" : "Pretas"} · {terminationLabel(item.termination)} · {item.plies} lances · {prettyTime(item.initialMs, item.incrementMs)}
                      </span>
                    </span>
                  </span>
                  <span className="num flex-none text-xs text-dim">{item.result}</span>
                </button>
              ))}
            </div>
          </section>
        </div>

        <aside className="flex flex-col gap-4">
          <OnlineProfileCard profile={profile} onProfileChanged={(next) => void refreshProfile(next)} onSignOut={onSignOut} />
          <div className="rounded-xl border border-line/70 px-4 py-3 text-xs leading-relaxed text-faint">
            <p className="font-medium text-dim">Integridade da partida</p>
            <p className="mt-1">Turnos, lances, relógios e resultados são confirmados no servidor. Uma reconexão recarrega o estado salvo, não o tabuleiro local.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
