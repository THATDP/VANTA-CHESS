"use client";

import { Icon } from "@/components/ui/Icon";
import { MoveTable } from "@/components/game/MoveTable";
import type { NotationStyle } from "@/core/chess/notation";
import type { GameState } from "@/core/controller/types";
import { getLevel } from "@/engine/levels";
import { useSettings } from "@/settings/store";
import { describeOutcome } from "@/play/helpers";

export interface GamePanelProps {
  state: GameState;
  viewPly: number;
  onView: (ply: number) => void;
  notation: NotationStyle;
  canUndo: boolean;
  thinking: boolean;
  engineMessage: string | null;
  engineStatusText: string | null;
  onRetryEngine: () => void;
  onUndo: () => void;
  onResign: () => void;
  onDraw: () => void;
  onNew: () => void;
  onRestart: () => void;
  onFlip: () => void;
  onCopyPgn: () => void;
  onDownloadPgn: () => void;
  onAnalyze: () => void;
}

function statusLine(state: GameState, thinking: boolean, engineStatusText: string | null): string {
  if (state.status === "over") return "Partida encerrada";
  if (state.config.mode === "engine") {
    if (thinking) return engineStatusText ?? "Stockfish está pensando…";
    return "Sua vez";
  }
  return state.turn === "w" ? "Vez das brancas" : "Vez das pretas";
}

export function GameHeader({ state, thinking, engineStatusText }: Pick<GamePanelProps, "state" | "thinking" | "engineStatusText">) {
  const { config } = state;
  const level = getLevel(config.engineLevel);
  const result = state.outcome ? describeOutcome(state.outcome, config) : null;
  return (
    <div>
      <p className="eyebrow">
        {config.mode === "engine" ? `Contra o computador · ${level.name} (~${level.elo})` : "Dois jogadores"}
      </p>
      {result ? (
        <div className="mt-1">
          <h1 className="display text-[2rem] leading-none">{result.headline}</h1>
          <p className="mt-1 text-sm text-dim">
            {result.detail} · <span className="num">{state.outcome?.result}</span>
          </p>
        </div>
      ) : (
        <h1 className="display mt-1 text-[1.75rem] leading-none" aria-live="polite">
          {statusLine(state, thinking, engineStatusText)}
        </h1>
      )}
    </div>
  );
}

export function NavButtons({
  viewPly,
  total,
  onView,
}: {
  viewPly: number;
  total: number;
  onView: (p: number) => void;
}) {
  const btn = "btn btn-ghost btn-icon";
  return (
    <div className="flex items-center justify-between gap-1">
      <button type="button" className={btn} disabled={viewPly <= 0} onClick={() => onView(0)} aria-label="Início da partida" title="Início (Home)">
        <Icon name="first" />
      </button>
      <button type="button" className={btn} disabled={viewPly <= 0} onClick={() => onView(viewPly - 1)} aria-label="Lance anterior" title="Anterior (←)">
        <Icon name="left" />
      </button>
      <span className="num min-w-14 text-center text-xs text-faint">
        {viewPly}/{total}
      </span>
      <button type="button" className={btn} disabled={viewPly >= total} onClick={() => onView(viewPly + 1)} aria-label="Próximo lance" title="Próximo (→)">
        <Icon name="right" />
      </button>
      <button type="button" className={btn} disabled={viewPly >= total} onClick={() => onView(total)} aria-label="Lance atual" title="Atual (End)">
        <Icon name="last" />
      </button>
    </div>
  );
}

export function GameActions(p: GamePanelProps) {
  const over = p.state.status === "over";
  return (
    <div className="grid grid-cols-4 gap-1.5">
      <ActionBtn icon="flip" label="Girar" onClick={p.onFlip} title="Girar tabuleiro" />
      <ActionBtn icon="undo" label="Desfazer" onClick={p.onUndo} disabled={!p.canUndo} title="Desfazer lance" />
      {over ? (
        <ActionBtn icon="analysis" label="Analisar" onClick={p.onAnalyze} title="Abrir na análise" />
      ) : p.state.config.mode === "local" ? (
        <ActionBtn icon="users" label="Empate" onClick={p.onDraw} title="Empate por acordo" />
      ) : (
        <ActionBtn icon="analysis" label="Analisar" onClick={p.onAnalyze} title="Abrir na análise" />
      )}
      {over ? (
        <ActionBtn icon="plus" label="Nova" onClick={p.onNew} title="Nova partida" accent />
      ) : (
        <ActionBtn icon="flag" label="Abandonar" onClick={p.onResign} title="Abandonar partida" danger />
      )}
      <ActionBtn icon="copy" label="Copiar PGN" onClick={p.onCopyPgn} wide />
      <ActionBtn icon="download" label="Baixar PGN" onClick={p.onDownloadPgn} wide />
      <button type="button" className={`btn btn-sm col-span-2 ${over ? "btn-primary" : "btn-outline"}`} onClick={p.onRestart}>
        <Icon name="refresh" size={16} /> {over ? "Jogar novamente" : "Reiniciar"}
      </button>
      <button type="button" className="btn btn-outline btn-sm col-span-2" onClick={p.onNew}>
        <Icon name="plus" size={16} /> Nova partida
      </button>
    </div>
  );
}

function ActionBtn({
  icon,
  label,
  onClick,
  disabled,
  title,
  danger,
  accent,
  wide,
}: {
  icon: Parameters<typeof Icon>[0]["name"];
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  danger?: boolean;
  accent?: boolean;
  wide?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`btn btn-sm flex-col gap-1 !py-2 ${wide ? "col-span-2 !flex-row" : "!min-h-[3.25rem]"} ${
        danger ? "btn-danger" : accent ? "btn-primary" : "btn-outline"
      }`}
    >
      <Icon name={icon} size={18} />
      <span className="text-xs">{label}</span>
    </button>
  );
}

/** Painel lateral completo (desktop / tablet paisagem). */
export function GamePanel(p: GamePanelProps) {
  const total = p.state.moves.length;
  const showMoves = useSettings().interface.showMoveList;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <GameHeader state={p.state} thinking={p.thinking} engineStatusText={p.engineStatusText} />
      {p.engineMessage && (
        <div role="alert" className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm">
          <div className="flex items-start gap-2">
            <Icon name="alert" size={18} className="mt-0.5 flex-none text-danger" />
            <div>
              <p>{p.engineMessage}</p>
              <button type="button" className="btn btn-sm btn-outline mt-2" onClick={p.onRetryEngine}>
                <Icon name="refresh" size={16} /> Tentar novamente
              </button>
            </div>
          </div>
        </div>
      )}
      {showMoves ? (
        <div className="min-h-0 flex-1 rounded-2xl bg-raised p-1.5">
          <MoveTable
            startFen={p.state.config.startFen}
            moves={p.state.moves}
            current={p.viewPly}
            onSelect={p.onView}
            notation={p.notation}
          />
        </div>
      ) : (
        <div className="flex-1" />
      )}
      <NavButtons viewPly={p.viewPly} total={total} onView={p.onView} />
      <GameActions {...p} />
    </div>
  );
}
