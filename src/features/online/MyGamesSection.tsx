"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { useHub } from "@/online/hub";
import {
  colorLabel,
  describeLastMove,
  liveGameStatusLabel,
  presenceLabel,
  relativeTime,
  timeControlLabel,
} from "@/online/presentation";
import { formatClock } from "@/utils/files";
import type { LiveGameSummary } from "@/online/types";
import { OnlineAvatar } from "./OnlineAvatar";

function remainingFor(game: LiveGameSummary, color: "w" | "b", now: number, baseAt: number): number {
  const base = color === "w" ? game.whiteMs : game.blackMs;
  if (game.status !== "active" || game.initialMs <= 0) return base;
  if (game.clockRunningColor !== color) return base;
  return Math.max(0, base - Math.max(0, now - baseAt));
}

export function MyGamesSection({
  userId,
  onOpenGame,
}: {
  userId: string;
  onOpenGame: (gameId: string) => void;
}) {
  const hub = useHub();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const hasRunning = hub.myGames.some((game) => game.status === "active" && game.clockRunningColor !== null);
    if (!hasRunning) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [hub.myGames]);

  const live = hub.myGames;

  return (
    <section aria-labelledby="online-my-games-title">
      <div className="mb-3 flex items-end justify-between gap-3">
        <div>
          <p className="eyebrow">Continuidade</p>
          <h2 id="online-my-games-title" className="display mt-1 text-2xl">Minhas partidas</h2>
        </div>
        <span className="text-xs text-faint">{live.length} em andamento</span>
      </div>

      {hub.myGamesLoading && live.length === 0 ? (
        <div className="flex items-center gap-3 border-y border-line py-6 text-sm text-dim">
          <span className="spinner" /> Carregando suas partidas…
        </div>
      ) : live.length === 0 ? (
        <p className="border-y border-line py-6 text-center text-sm leading-relaxed text-faint">
          Nenhuma partida em andamento. Crie uma sala ou convide um amigo acima.
        </p>
      ) : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {live.map((game) => (
            <LiveGameCard key={game.id} game={game} userId={userId} now={now} baseAt={hub.myGamesAt || now} onOpenGame={onOpenGame} />
          ))}
        </div>
      )}
    </section>
  );
}

function LiveGameCard({
  game,
  userId,
  now,
  baseAt,
  onOpenGame,
}: {
  game: LiveGameSummary;
  userId: string;
  now: number;
  baseAt: number;
  onOpenGame: (gameId: string) => void;
}) {
  const opponent = game.opponent;
  const white = remainingFor(game, "w", now, baseAt);
  const black = remainingFor(game, "b", now, baseAt);
  const myMs = game.myColor === "w" ? white : black;
  const theirMs = game.myColor === "w" ? black : white;
  const lastMove = describeLastMove(game, userId);
  const isMyTurn = game.status === "active" && game.turn === game.myColor;
  const canContinue = game.status === "active" || (game.status === "waiting" && !opponent);

  return (
    <article className="game-card" data-game-id={game.id}>
      <div className="flex items-center gap-3">
        <OnlineAvatar
          name={opponent?.displayName ?? "Aguardando"}
          avatarUrl={opponent?.avatarUrl ?? null}
          presence={opponent ? game.opponentPresence : null}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">
            {opponent ? opponent.displayName : "Aguardando adversário"}
          </p>
          <p className="truncate text-xs text-faint">
            {opponent?.username ? `@${opponent.username}` : opponent ? "Convidado" : "Sala aberta"}
            {" · "}{colorLabel(game.myColor)}
            {opponent && game.opponentPresence ? ` · ${presenceLabel(game.opponentPresence)}` : ""}
          </p>
        </div>
        <span className="chip flex-none">{liveGameStatusLabel(game)}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <span className="clock-pill" data-running={game.status === "active" && game.clockRunningColor === game.myColor} data-mine="true" title="Seu relógio">
          <Icon name="history" size={12} /> {game.initialMs > 0 ? formatClock(myMs) : "Sem relógio"}
        </span>
        <span className="clock-pill" data-running={game.status === "active" && game.clockRunningColor !== game.myColor && game.clockRunningColor !== null} data-mine="false" title="Relógio do adversário">
          {game.initialMs > 0 ? formatClock(theirMs) : "—"}
        </span>
        <span className="text-faint">{timeControlLabel(game.initialMs, game.incrementMs)}</span>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-faint">
        <span>{lastMove ? `Último lance: ${lastMove}` : "Nenhum lance ainda"}</span>
        <span title={game.updatedAt}>Última atividade {relativeTime(game.updatedAt, now)}</span>
      </div>

      {game.status === "active" && (
        <p className="text-xs font-medium text-dim">
          {isMyTurn ? "Sua vez de jogar" : "Vez do adversário"}
          {game.opponentAway ? " · adversário ausente" : ""}
        </p>
      )}

      {canContinue && (
        <button type="button" className={`btn btn-sm ${isMyTurn ? "btn-primary" : "btn-outline"}`} onClick={() => onOpenGame(game.id)}>
          <Icon name="play" size={15} /> Continuar partida
        </button>
      )}
    </article>
  );
}
