"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { playSound } from "@/audio/sound";
import { Board } from "@/components/board/Board";
import { MoveTable } from "@/components/game/MoveTable";
import { PlayerStrip } from "@/components/game/PlayerStrip";
import { NavButtons } from "@/features/play/GamePanel";
import { Workspace } from "@/components/layout/Workspace";
import { Icon } from "@/components/ui/Icon";
import { useUi } from "@/components/providers/AppProviders";
import { applyMove, capturedFromMoves, legalTargets, materialBalance } from "@/core/chess/position";
import type { Color, MoveInput } from "@/core/chess/types";
import { opposite } from "@/core/chess/types";
import type { ClockSnapshot } from "@/core/controller/types";
import { buildPgn, pgnDate } from "@/core/chess/pgn";
import { onlineAction, loadOnlineGame } from "@/online/client";
import { markGameNotificationsRead, setPresenceFromEvent } from "@/online/hub";
import type { OnlineActionError, OnlineGame, OnlineProfile } from "@/online/types";
import { OnlineGameChat } from "./OnlineGameChat";
import { supabase } from "@/online/supabase";
import { useSettings } from "@/settings/store";
import { copyText, downloadText } from "@/utils/files";
import { setHandoff } from "@/utils/handoff";

const TERMINATION_LABEL: Record<string, string> = {
  checkmate: "Xeque-mate",
  stalemate: "Afogamento",
  "insufficient-material": "Material insuficiente",
  "threefold-repetition": "Tripla repetição",
  "fifty-move": "Regra dos 50 lances",
  resignation: "Abandono",
  timeout: "Tempo esgotado",
  abandoned: "Abandono",
  agreement: "Acordo",
};

function adjustedForTransit(game: OnlineGame, requestStarted: number, receivedAt: number): OnlineGame {
  const estimatedTransit = Math.max(0, Math.floor((receivedAt - requestStarted) / 2));
  return {
    ...game,
    whiteMs: game.clockRunningColor === "w" ? Math.max(0, game.whiteMs - estimatedTransit) : game.whiteMs,
    blackMs: game.clockRunningColor === "b" ? Math.max(0, game.blackMs - estimatedTransit) : game.blackMs,
    serverNowMs: receivedAt,
  };
}

function resultHeading(game: OnlineGame, userId: string): string {
  if (game.result === "1/2-1/2") return "Empate";
  const whiteWon = game.result === "1-0";
  const won = (whiteWon && game.whitePlayerId === userId) || (!whiteWon && game.blackPlayerId === userId);
  return won ? "Vitória" : "Derrota";
}

export function OnlineGameView({
  gameId,
  userId,
  profile,
  onExit,
}: {
  gameId: string;
  userId: string;
  /** Signed-in profile, required for the in-game chat identity. */
  profile?: OnlineProfile | null;
  onExit: () => void;
}) {
  const settings = useSettings();
  const ui = useUi();
  const router = useRouter();
  const [game, setGame] = useState<OnlineGame | null>(null);
  const gameRef = useRef<OnlineGame | null>(null);
  const viewRef = useRef(0);
  const [viewPly, setViewPlyState] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pendingMove, setPendingMove] = useState<MoveInput | null>(null);
  const [flip, setFlip] = useState(false);
  const [connection, setConnection] = useState<"connecting" | "subscribed" | "live" | "polling" | "offline">("connecting");
  const [error, setError] = useState<string | null>(null);

  const setViewPly = useCallback((ply: number) => {
    const next = Math.max(0, ply);
    viewRef.current = next;
    setViewPlyState(next);
  }, []);

  const applyServerGame = useCallback((raw: OnlineGame, requestStarted: number, receivedAt: number) => {
    const next = adjustedForTransit(raw, requestStarted, receivedAt);
    const previous = gameRef.current;
    const wasAtLive = previous === null || viewRef.current >= previous.ply;
    gameRef.current = next;
    setGame(next);
    if (wasAtLive) setViewPly(next.ply);
    else if (viewRef.current > next.ply) setViewPly(next.ply);
    if (next.status !== "active") setPendingMove(null);
    setError(null);
    setLoading(false);
  }, [setViewPly]);

  const markedRead = useRef(false);
  const refresh = useCallback(async (quiet = false) => {
    const startedAt = Date.now();
    if (!quiet) setLoading(true);
    try {
      const next = await loadOnlineGame(gameId);
      applyServerGame(next, startedAt, Date.now());
      if (!markedRead.current) {
        markedRead.current = true;
        void markGameNotificationsRead(gameId);
      }
      setConnection((current) => current === "live" || current === "subscribed" ? current : "polling");
    } catch (cause) {
      setLoading(false);
      const actionError = cause as OnlineActionError;
      if (actionError.game) applyServerGame(actionError.game, startedAt, Date.now());
      setError(cause instanceof Error ? cause.message : "Não foi possível carregar esta partida.");
      if (typeof navigator !== "undefined" && !navigator.onLine) setConnection("offline");
    }
  }, [applyServerGame, gameId]);

  const heartbeat = useCallback(async () => {
    const startedAt = Date.now();
    const away = typeof document !== "undefined" && document.hidden;
    try {
      // Tab hidden = present but away: the server stops treating this player as
      // actively watching so opponent moves can be notified, while the
      // opponent's online indicator keeps its existing heartbeat meaning.
      const response = await onlineAction<{ game: OnlineGame }>("heartbeat", { gameId, away });
      applyServerGame(response.game, startedAt, Date.now());
      if (typeof navigator === "undefined" || navigator.onLine) setConnection((current) => current === "live" || current === "subscribed" ? current : "polling");
    } catch (cause) {
      if (typeof navigator !== "undefined" && !navigator.onLine) setConnection("offline");
      const actionError = cause as OnlineActionError;
      if (actionError.game) applyServerGame(actionError.game, startedAt, Date.now());
    }
  }, [applyServerGame, gameId]);

  useEffect(() => {
    let mounted = true;
    const initialRefresh = window.setTimeout(() => { if (mounted) void refresh(); }, 0);
    const poll = window.setInterval(() => {
      if (mounted) void refresh(true);
    }, 5_000);
    const presence = window.setInterval(() => {
      if (mounted) void heartbeat();
    }, 10_000);
    const onOnline = () => {
      setConnection("connecting");
      void refresh(true);
    };
    window.addEventListener("online", onOnline);
    const onVisibility = () => {
      if (mounted) void heartbeat();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const onRealtimeEvent = () => {
      if (!mounted) return;
      setConnection("live");
      void refresh(true);
    };
    const channel = supabase
      .channel(`vanta-game-${gameId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "games", filter: `id=eq.${gameId}` }, onRealtimeEvent)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "game_moves", filter: `game_id=eq.${gameId}` }, onRealtimeEvent)
      .on("postgres_changes", { event: "*", schema: "public", table: "game_presence", filter: `game_id=eq.${gameId}` }, (payload) => {
        const row = (payload.new ?? {}) as { user_id?: string; last_seen_at?: string; away?: boolean };
        if (row.user_id && row.last_seen_at) setPresenceFromEvent(row.user_id, row.last_seen_at, row.away === true);
        onRealtimeEvent();
      })
      .subscribe((status) => {
        if (!mounted) return;
        if (status === "SUBSCRIBED") {
          // Joining the channel is not proof that a Postgres change was delivered.
          setConnection((current) => current === "live" ? "live" : "subscribed");
          void refresh(true);
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setConnection("polling");
        }
      });
    return () => {
      mounted = false;
      window.clearTimeout(initialRefresh);
      window.clearInterval(poll);
      window.clearInterval(presence);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisibility);
      void supabase.removeChannel(channel);
    };
  }, [gameId, heartbeat, refresh]);

  const setMoveView = useCallback((ply: number) => {
    const total = gameRef.current?.ply ?? 0;
    setViewPly(Math.max(0, Math.min(total, ply)));
    setPendingMove(null);
  }, [setViewPly]);

  const sendMove = useCallback(async (input: MoveInput) => {
    const current = gameRef.current;
    if (!current || current.status !== "active" || busy) return;
    setBusy(true);
    setError(null);
    try {
      const startedAt = Date.now();
      const response = await onlineAction<{ game: OnlineGame }>("make_move", {
        gameId: current.id,
        expectedVersion: current.version,
        move: input,
        idempotencyKey: crypto.randomUUID(),
      });
      applyServerGame(response.game, startedAt, Date.now());
      setPendingMove(null);
      setMoveView(response.game.ply);
      playSound("move");
    } catch (cause) {
      const actionError = cause as OnlineActionError;
      if (actionError.game) applyServerGame(actionError.game, Date.now(), Date.now());
      setPendingMove(null);
      setError(cause instanceof Error ? cause.message : "O lance não foi confirmado.");
      playSound("error");
    } finally {
      setBusy(false);
    }
  }, [applyServerGame, busy, setMoveView]);

  const submitBoardMove = useCallback((input: MoveInput) => {
    if (settings.gameplay.confirmMoves) setPendingMove(input);
    else void sendMove(input);
  }, [sendMove, settings.gameplay.confirmMoves]);

  const runGameAction = useCallback(async (action: "offer" | "accept" | "decline" | "cancel") => {
    const current = gameRef.current;
    if (!current) return;
    setBusy(true);
    setError(null);
    try {
      const startedAt = Date.now();
      const response = await onlineAction<{ game: OnlineGame }>("draw", { gameId: current.id, drawAction: action });
      applyServerGame(response.game, startedAt, Date.now());
    } catch (cause) {
      const actionError = cause as OnlineActionError;
      if (actionError.game) applyServerGame(actionError.game, Date.now(), Date.now());
      setError(cause instanceof Error ? cause.message : "A ação não foi confirmada.");
    } finally {
      setBusy(false);
    }
  }, [applyServerGame]);

  const resign = useCallback(async () => {
    const current = gameRef.current;
    if (!current) return;
    const accepted = await ui.confirm({
      title: "Abandonar a partida?",
      message: "A partida será encerrada como derrota e o resultado ficará no histórico online.",
      confirmLabel: "Abandonar",
      danger: true,
    });
    if (!accepted) return;
    setBusy(true);
    setError(null);
    try {
      const startedAt = Date.now();
      const response = await onlineAction<{ game: OnlineGame }>("resign", { gameId: current.id, termination: "abandoned" });
      applyServerGame(response.game, startedAt, Date.now());
    } catch (cause) {
      const actionError = cause as OnlineActionError;
      if (actionError.game) applyServerGame(actionError.game, Date.now(), Date.now());
      setError(cause instanceof Error ? cause.message : "Não foi possível encerrar a partida.");
    } finally {
      setBusy(false);
    }
  }, [applyServerGame, ui]);

  const cancelWaiting = useCallback(async () => {
    const current = gameRef.current;
    if (!current) return;
    const accepted = await ui.confirm({
      title: "Encerrar a sala?",
      message: "A busca será cancelada e ninguém poderá mais entrar nesta sala.",
      confirmLabel: "Encerrar sala",
      danger: true,
    });
    if (!accepted) return;
    setBusy(true);
    try {
      await onlineAction("cancel_waiting", { gameId: current.id });
      onExit();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível encerrar a sala.");
    } finally {
      setBusy(false);
    }
  }, [onExit, ui]);

  const live = game?.moves.length ?? 0;
  const safeViewPly = Math.min(viewPly, live);
  const atLive = safeViewPly === live;
  const myColor: Color | null = !game ? null : game.whitePlayerId === userId ? "w" : game.blackPlayerId === userId ? "b" : null;
  const baseOrientation = settings.board.defaultOrientation === "white" ? "w" : settings.board.defaultOrientation === "black" ? "b" : myColor ?? "w";
  const orientation: Color = flip ? opposite(baseOrientation) : baseOrientation;
  const pendingRecord = useMemo(
    () => pendingMove && game && pendingMove ? applyMove(game.fen, pendingMove, game.ply + 1) : null,
    [game, pendingMove],
  );
  const shownMove = pendingRecord ?? (game && safeViewPly > 0 ? game.moves[safeViewPly - 1] : null);
  const fen = pendingRecord?.fen ?? (game
    ? safeViewPly === live ? game.fen : safeViewPly === 0 ? game.startFen : game.moves[safeViewPly - 1]?.fen ?? game.startFen
    : "");
  const legal = useMemo(() => fen ? legalTargets(fen) : new Map(), [fen]);
  const canMove = !!game && game.status === "active" && !!myColor && myColor === game.turn && atLive && !busy && !pendingMove;
  const checkSquare = shownMove?.check ? null : null;
  const captured = useMemo(() => capturedFromMoves(game ? game.moves.slice(0, safeViewPly) : []), [game, safeViewPly]);
  const balance = fen ? materialBalance(fen) : 0;
  const clock = game && game.initialMs > 0 ? {
    w: game.whiteMs,
    b: game.blackMs,
    running: game.clockRunningColor,
    at: game.serverNowMs,
  } satisfies ClockSnapshot : null;

  const pgn = useMemo(() => {
    if (!game) return "";
    return buildPgn({
      headers: {
        Event: "VANTA CHESS · Online",
        Site: "VANTA CHESS",
        Date: pgnDate(game.startedAt ? Date.parse(game.startedAt) : Date.parse(game.createdAt)),
        Round: "-",
        White: game.white?.name ?? "Brancas",
        Black: game.black?.name ?? "Pretas",
        TimeControl: game.initialMs > 0 ? `${Math.floor(game.initialMs / 1000)}+${Math.floor(game.incrementMs / 1000)}` : "-",
        ...(game.termination ? { Termination: TERMINATION_LABEL[game.termination] ?? game.termination } : {}),
        Annotator: "VANTA CHESS",
      },
      startFen: game.startFen,
      sans: game.moves.map((move) => move.san),
      result: game.result as "1-0" | "0-1" | "1/2-1/2" | "*",
    });
  }, [game]);

  const copyInvite = async () => {
    if (!game?.inviteCode || typeof window === "undefined") return;
    const link = new URL("./", window.location.href);
    link.search = "";
    link.searchParams.set("invite", game.inviteCode);
    const success = await copyText(link.toString());
    ui.toast(success ? "Link de convite copiado" : "Não foi possível copiar o link", success ? "success" : "error");
  };

  const copyPgn = async () => {
    const success = await copyText(pgn);
    ui.toast(success ? "PGN copiado" : "Não foi possível copiar o PGN", success ? "success" : "error");
  };

  const openAnalysis = () => {
    setHandoff(pgn);
    router.push("/analysis?from=handoff");
  };

  const strip = (color: Color) => {
    const player = color === "w" ? game?.white : game?.black;
    const name = player?.name ?? "Aguardando adversário";
    const adv = color === "w" ? balance : -balance;
    return (
      <PlayerStrip
        color={color}
        name={name}
        detail={player ? (player.isGuest ? "Convidado" : player.username ? `@${player.username}` : undefined) : undefined}
        captured={captured[color]}
        advantage={adv}
        clock={clock}
        active={game?.status === "active" && game.turn === color}
        thinking={false}
      />
    );
  };

  const showMoves = settings.interface.showMoveList;
  const playerLabel = myColor === "w" ? game?.white?.name : myColor === "b" ? game?.black?.name : null;
  const opponentOnline = myColor === "w" ? game?.black?.online : myColor === "b" ? game?.white?.online : false;
  const opponentName = myColor === "w" ? game?.black?.name ?? null : myColor === "b" ? game?.white?.name ?? null : game?.white?.name ?? game?.black?.name ?? null;
  const isParticipant = myColor !== null;

  if (loading && !game) {
    return <div className="grid min-h-[60dvh] place-items-center"><div className="flex items-center gap-3 text-sm text-dim"><span className="spinner" /> Reconectando à partida…</div></div>;
  }

  if (!game) {
    return (
      <div className="page online-page">
        <p className="eyebrow">VANTA CHESS · ONLINE</p>
        <h1 className="display mt-2 text-3xl">Partida indisponível</h1>
        <p className="mt-3 max-w-lg text-sm leading-relaxed text-dim">{error ?? "Esta sessão não pode abrir a partida. Entre com uma das identidades participantes para reconectar."}</p>
        <button type="button" className="btn btn-primary mt-5" onClick={onExit}><Icon name="left" size={17} /> Voltar ao lobby</button>
      </div>
    );
  }

  if (game.status === "waiting" || game.status === "cancelled") {
    const linkState = game.isPublic ? "Sala pública" : "Convite privado";
    return (
      <div className="page online-page">
        <div className="mb-5 flex items-center justify-between gap-4">
          <div><p className="eyebrow">{linkState}</p><h1 className="display mt-1 text-3xl">{game.status === "waiting" ? "Aguardando adversário" : "Sala encerrada"}</h1></div>
          <span className="chip">{connection === "live" ? "Evento recebido" : connection === "subscribed" ? "Inscrito · evento pendente" : connection === "offline" ? "Reconectando" : "Atualizando"}</span>
        </div>
        <section className="max-w-2xl rounded-2xl border border-line bg-raised p-5 sm:p-7">
          {game.status === "cancelled" ? (
            <p className="text-sm text-dim">Esta sala foi encerrada antes de a partida começar.</p>
          ) : (
            <>
              <p className="text-sm leading-relaxed text-dim">
                {game.isPublic
                  ? "A sala pública está visível no lobby. Ela começará assim que outro jogador entrar."
                  : "Compartilhe o link abaixo com seu adversário. A sala começará quando ele entrar."}
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-3 rounded-xl border border-line bg-bg p-3">
                <div className="min-w-0 flex-1">
                  <p className="eyebrow">{prettyClock(game.initialMs, game.incrementMs)}</p>
                  <p className="mt-1 text-sm">Você joga de {myColor === "w" ? "brancas" : myColor === "b" ? "pretas" : "—"}</p>
                </div>
                {!game.isPublic && game.inviteCode && (
                  <div className="flex items-center gap-2">
                    <span className="num rounded-lg border border-line bg-raised px-3 py-2 text-lg tracking-[0.18em]">{game.inviteCode}</span>
                    <button type="button" className="btn btn-outline btn-icon" onClick={() => void copyInvite()} aria-label="Copiar link de convite" title="Copiar link de convite"><Icon name="copy" size={17} /></button>
                  </div>
                )}
              </div>
              <div className="mt-5 flex items-center gap-3 text-sm text-dim"><span className="spinner" /> Mantendo a sala sincronizada…</div>
              {error && <p className="mt-3 text-sm text-danger" role="alert">{error}</p>}
              <button type="button" className="btn btn-danger mt-5" onClick={() => void cancelWaiting()} disabled={busy}>
                {busy ? <span className="spinner" /> : <Icon name="close" size={17} />} Encerrar sala
              </button>
            </>
          )}
          {game.status === "cancelled" && <button type="button" className="btn btn-primary mt-5" onClick={onExit}>Voltar ao lobby</button>}
        </section>
      </div>
    );
  }

  const terminationText = game.termination ? (TERMINATION_LABEL[game.termination] ?? game.termination) : "Partida encerrada";
  const drawFromOpponent = !!game.drawOfferedBy && game.drawOfferedBy !== userId;
  const ownDrawOffer = game.drawOfferedBy === userId;
  const statusText = game.status === "finished"
    ? `${resultHeading(game, userId)} · ${terminationText}`
    : game.turn === myColor ? "Sua vez" : "Vez do adversário";

  const controls = (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div>
        <p className="eyebrow">Partida online · {prettyClock(game.initialMs, game.incrementMs)}</p>
        {game.status === "finished" ? (
          <>
            <h1 className="display mt-1 text-[1.8rem] leading-tight">{resultHeading(game, userId)}</h1>
            <p className="mt-1 text-sm text-dim">{terminationText} · <span className="num">{game.result}</span></p>
          </>
        ) : (
          <h1 className="display mt-1 text-[1.75rem] leading-none" aria-live="polite">{statusText}</h1>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line py-2 text-xs text-faint">
        <span className="flex items-center gap-1.5"><span className={`h-1.5 w-1.5 rounded-full ${connection === "live" ? "bg-ok" : connection === "offline" ? "bg-danger" : "bg-accent"}`} />{connection === "live" ? "Evento em tempo real recebido" : connection === "subscribed" ? "Inscrito · aguardando evento" : connection === "offline" ? "Sem conexão · tentando reconectar" : connection === "polling" ? "Sincronizando por consulta" : "Conectando"}</span>
        <span>{game.status === "active" ? opponentOnline ? "Adversário online" : "Adversário desconectado" : "Partida concluída"}</span>
      </div>

      {error && <div role="alert" className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm">{error}<button type="button" className="btn btn-ghost btn-sm ml-2" onClick={() => void refresh(true)}>Sincronizar</button></div>}

      {showMoves ? (
        <div className="min-h-0 flex-1 rounded-2xl bg-raised p-1.5">
          <MoveTable
            startFen={game.startFen}
            moves={game.moves}
            current={safeViewPly}
            onSelect={setMoveView}
            notation={settings.gameplay.notation}
          />
        </div>
      ) : <div className="flex-1" />}
      <NavButtons viewPly={safeViewPly} total={live} onView={setMoveView} />

      {game.status === "active" && drawFromOpponent && (
        <div className="rounded-xl border border-accent/40 bg-accent/10 p-3">
          <p className="text-sm font-medium">O adversário ofereceu empate.</p>
          <div className="mt-2 flex gap-2">
            <button type="button" className="btn btn-primary btn-sm flex-1" onClick={() => void runGameAction("accept")} disabled={busy}>Aceitar</button>
            <button type="button" className="btn btn-outline btn-sm flex-1" onClick={() => void runGameAction("decline")} disabled={busy}>Recusar</button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-4 gap-1.5">
        <ActionButton icon="flip" label="Girar" onClick={() => setFlip((value) => !value)} />
        {game.status === "active" && !drawFromOpponent && !ownDrawOffer && (
          <ActionButton icon="users" label="Empate" onClick={() => void runGameAction("offer")} disabled={busy} />
        )}
        {game.status === "active" && ownDrawOffer && (
          <ActionButton icon="pause" label="Cancelar empate" onClick={() => void runGameAction("cancel")} disabled={busy} />
        )}
        {game.status === "active" && <ActionButton icon="flag" label="Abandonar" onClick={() => void resign()} danger disabled={busy} />}
        {game.status === "finished" && <ActionButton icon="analysis" label="Analisar" onClick={openAnalysis} />}
        <ActionButton icon="copy" label="Copiar PGN" onClick={() => void copyPgn()} wide />
        <ActionButton icon="download" label="Baixar PGN" onClick={() => downloadText(`vanta-online-${new Date().toISOString().slice(0, 10)}.pgn`, pgn, "application/x-chess-pgn")} wide />
        <button type="button" className="btn btn-outline btn-sm col-span-2" onClick={() => void refresh()} disabled={loading || busy}>
          <Icon name="refresh" size={16} /> Atualizar estado
        </button>
        {game.status === "finished" && <button type="button" className="btn btn-primary btn-sm col-span-2" onClick={onExit}><Icon name="plus" size={16} /> Voltar ao lobby</button>}
      </div>
      {profile && isParticipant && (
        <OnlineGameChat
          gameId={game.id}
          profile={profile}
          opponentName={opponentName}
          statusLabel={game.status}
        />
      )}
      {playerLabel && <p className="text-center text-xs text-faint">Conectado como {playerLabel}</p>}
    </div>
  );

  const preview = pendingMove && pendingRecord;
  return (
    <Workspace
      side={settings.interface.panelSide}
      top={strip(opposite(orientation))}
      bottom={strip(orientation)}
      board={
        <div className="relative">
          <Board
            fen={fen}
            orientation={orientation}
            legalMoves={legal}
            movableColor={canMove ? myColor : null}
            onMove={submitBoardMove}
            onInvalid={() => playSound("error")}
            lastMove={shownMove ? { from: shownMove.from, to: shownMove.to } : null}
            checkSquare={checkSquare}
            label="Tabuleiro da partida online"
          />
          {preview && pendingRecord && (
            <div className="absolute inset-x-0 bottom-3 z-40 flex justify-center gap-2 px-3">
              <button type="button" className="btn btn-outline bg-bg/90" onClick={() => setPendingMove(null)} disabled={busy}>
                <Icon name="close" size={18} /> Cancelar
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void sendMove(pendingMove!)} disabled={busy}>
                {busy ? <span className="spinner" /> : <Icon name="check" size={18} />} Confirmar {pendingRecord.san}
              </button>
            </div>
          )}
          {game.status === "finished" && (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-40 flex justify-center">
              <div className="rounded-full bg-bg/90 px-4 py-1.5 text-sm font-medium shadow-lg">{resultHeading(game, userId)} · {terminationText}</div>
            </div>
          )}
        </div>
      }
      panel={controls}
    />
  );
}

function prettyClock(initialMs: number, incrementMs: number): string {
  if (initialMs <= 0) return "Sem relógio";
  const base = initialMs % 60_000 === 0 ? `${initialMs / 60_000} min` : `${Math.floor(initialMs / 1000)} s`;
  return incrementMs > 0 ? `${base} + ${Math.floor(incrementMs / 1000)} s` : base;
}

function ActionButton({
  icon,
  label,
  onClick,
  disabled,
  danger,
  wide,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  wide?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`btn btn-sm flex-col gap-1 !py-2 ${wide ? "col-span-2 !flex-row" : "!min-h-[3.25rem]"} ${danger ? "btn-danger" : "btn-outline"}`}>
      <Icon name={icon} size={18} />
      <span className="text-xs">{label}</span>
    </button>
  );
}
