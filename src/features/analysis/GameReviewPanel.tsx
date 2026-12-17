"use client";

import { useMemo, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { uciLineToSan } from "@/core/chess/position";
import type { MoveRecord } from "@/core/chess/types";
import { formatMove } from "@/core/chess/notation";
import { EvalGraph } from "@/components/game/EvalGraph";
import {
  buildRetryPrompts,
  graphQuality,
  verdictLabel,
  type GameReview,
  type ReviewMove,
  type ReviewVerdict,
} from "@/analysis/gameReview";
import type { RetryPrompt } from "@/analysis/gameReview";
import { VerdictIcon } from "./VerdictIcon";
import { useSettings } from "@/settings/store";

const VERDICT_CLASS: Record<ReviewVerdict, string> = {
  brilliant: "q-brilliant",
  great: "q-great",
  best: "q-best",
  excellent: "q-excellent",
  good: "q-good",
  book: "q-book",
  inaccuracy: "q-inaccuracy",
  mistake: "q-mistake",
  miss: "q-miss",
  blunder: "q-blunder",
};

export function verdictTone(verdict: ReviewVerdict): string {
  switch (verdict) {
    case "brilliant": return "text-[#66d9c8]";
    case "great": return "text-accent";
    case "best": return "text-ok";
    case "excellent": return "text-ok";
    case "book": return "text-dim";
    case "inaccuracy": return "text-[#e0b050]";
    case "mistake": return "text-[#e58b45]";
    case "miss": return "text-[#d96a95]";
    case "blunder": return "text-danger";
    default: return "text-ink";
  }
}

export interface GameReviewPanelProps {
  review: GameReview;
  moves: readonly MoveRecord[];
  startFen: string;
  /** Node ids of the mainline in order (index 0 is the root position). */
  mainIds: readonly number[];
  /** Engine evals indexed by ply: 0 = before move 1, i = after move i. */
  evals: readonly ({ score: { type: "cp" | "mate"; value: number }; best: string | null } | null)[];
  /** Current ply: 0 = initial position, i = after the mainline move i. */
  currentPly: number;
  onGoToPly: (ply: number) => void;
  onStartRetry: (prompt: RetryPrompt) => void;
  onStartReview: () => void;
  reviewing: boolean;
  progress: { done: number; total: number } | null;
  onStopReview: () => void;
  /** True when the review is fresh and can be exported. */
  canExport: boolean;
}

export function GameReviewPanel({
  review,
  moves,
  startFen,
  mainIds,
  evals,
  currentPly,
  onGoToPly,
  onStartRetry,
  onStartReview,
  reviewing,
  progress,
  onStopReview,
  canExport,
}: GameReviewPanelProps) {
  const settings = useSettings();
  const [filter, setFilter] = useState<"all" | "errors" | "brilliant">("all");
  const [tab, setTab] = useState<"overview" | "moves" | "coach">("overview");
  const prompts = useMemo(() => buildRetryPrompts(review, moves, startFen), [review, moves, startFen]);

  const shownMoves = useMemo(() => {
    if (filter === "errors") {
      return review.moves.filter((move) => move.verdict === "inaccuracy" || move.verdict === "mistake" || move.verdict === "blunder");
    }
    if (filter === "brilliant") {
      return review.moves.filter((move) => move.verdict === "brilliant" || move.verdict === "great");
    }
    return review.moves;
  }, [filter, review.moves]);

  const graphEvals = useMemo(
    () => evals.map((entry) => entry?.score ?? null) as ({ type: "cp" | "mate"; value: number } | null)[],
    [evals],
  );
  const graphCurrent = Math.max(0, Math.min(graphEvals.length - 1, currentPly));

  const accuracyPct = (side: "w" | "b") => (side === "w" ? review.whiteAccuracy : review.blackAccuracy);
  const errorTotal = (side: "w" | "b") => {
    const stats = side === "w" ? review.white : review.black;
    return stats.inaccuracy + stats.mistake + stats.blunder;
  };

  const exportReport = () => {
    const lines: string[] = [];
    lines.push(`# Relatório VANTA CHESS — ${review.resultLabel}`);
    if (review.opening.name) {
      lines.push(`Abertura: ${review.opening.eco ? review.opening.eco + " · " : ""}${review.opening.name}`);
      if (review.opening.line) lines.push(`Linha: ${review.opening.line}`);
    } else {
      lines.push("Abertura: fora do livro");
    }
    lines.push("");
    lines.push(`Precisão — Brancas: ${review.whiteAccuracy.toFixed(1)}% · Pretas: ${review.blackAccuracy.toFixed(1)}%`);
    lines.push("");
    lines.push("| # | Lado | Lance | Veredicto | Perda (p.p.) | Precisão | Motor |");
    lines.push("|---|------|-------|-----------|--------------|----------|-------|");
    for (const move of review.moves) {
      const number = Math.ceil(move.ply / 2);
      lines.push(
        `| ${number}${move.color === "w" ? "." : "…"} | ${move.color === "w" ? "B" : "P"} | ${move.san} | ${verdictLabel(move.verdict)} | ${move.loss.toFixed(1)} | ${move.accuracy.toFixed(1)}% | ${move.improvementSan ? "melhor: " + move.improvementSan : "—"} |`,
      );
    }
    lines.push("");
    lines.push(review.summary);
    lines.push("");
    lines.push("Gerado por VANTA CHESS · Game Review");
    return lines.join("\n");
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(exportReport());
    } catch {
      /* clipboard may be unavailable in some contexts */
    }
  };

  const downloadReport = () => {
    const blob = new Blob([exportReport()], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vanta-game-review.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="review-panel flex min-h-0 flex-col gap-3 rounded-2xl bg-raised p-3" aria-label="Game Review">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="eyebrow">Game Review</p>
          <h2 className="display mt-0.5 text-[1.4rem] leading-tight">
            {review.opening.name ? (
              <>
                {review.opening.eco && <span className="mr-1.5 text-faint">{review.opening.eco}</span>}
                {review.opening.name}
              </>
            ) : (
              "Partida fora do livro"
            )}
          </h2>
          <p className="mt-0.5 text-xs text-faint">
            {review.opening.plies > 0 ? `${Math.ceil(review.opening.plies / 2)} lances de teoria` : "Sem teoria reconhecida"} · {review.resultLabel}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {reviewing ? (
            <button type="button" className="btn btn-outline btn-sm" onClick={onStopReview}>
              <Icon name="stop" size={14} /> Interromper
            </button>
          ) : (
            <button type="button" className="btn btn-outline btn-sm" onClick={onStartReview}>
              <Icon name="refresh" size={14} /> Revisar de novo
            </button>
          )}
        </div>
      </header>

      {reviewing && progress && (
        <div>
          <div className="mb-1 flex items-center justify-between text-[0.6875rem] text-faint">
            <span>Analisando com Stockfish…</span>
            <span className="num">{progress.done}/{progress.total}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-elev">
            <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.min(100, (progress.done / Math.max(1, progress.total)) * 100)}%` }} />
          </div>
        </div>
      )}

      <div className="seg w-fit" role="radiogroup" aria-label="Aba do relatório">
        {([
          ["overview", "Visão geral"],
          ["moves", "Lances"],
          ["coach", "Treino"],
        ] as const).map(([value, label]) => (
          <button key={value} type="button" role="radio" aria-checked={tab === value} onClick={() => setTab(value)}>
            {label}
          </button>
        ))}
      </div>

      {tab === "overview" && (
        <>
          <div className="rounded-xl bg-elev p-3">
            <EvalGraph
              evals={graphEvals as never}
              current={graphCurrent}
              onSelect={(ply) => onGoToPly(ply)}
              quality={(ply) => {
                const move = ply > 0 ? review.moves[ply - 1] : undefined;
                return move ? graphQuality(move.verdict) : undefined;
              }}
            />
            <p className="mt-1 text-[0.6875rem] text-faint">Clique no gráfico para ir ao lance. Pontos coloridos indicam veredictos.</p>
          </div>

          <div className="review-accuracy-row grid grid-cols-2 gap-2">
            {(["w", "b"] as const).map((side) => {
              const stats = side === "w" ? review.white : review.black;
              return (
                <div key={side} className="rounded-xl border border-line bg-bg/40 p-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-dim">{side === "w" ? "Brancas" : "Pretas"}</span>
                    <span className="num text-2xl font-semibold leading-none">{accuracyPct(side).toFixed(1)}%</span>
                  </div>
                  <div className="review-accuracy-bar mt-2">
                    <span style={{ width: `${Math.max(0, Math.min(100, accuracyPct(side)))}%` }} />
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-x-2 gap-y-0.5 text-[0.6875rem]">
                    <span className="text-dim">Brilhantes</span><span className="num text-right">{stats.brilliant}</span>
                    <span className="text-dim">Ótimos</span><span className="num text-right">{stats.great}</span>
                    <span className="text-dim">Excelentes</span><span className="num text-right">{stats.excellent}</span>
                    <span className="text-dim">Teoria</span><span className="num text-right">{stats.book}</span>
                    <span className="text-dim">Erros</span><span className="num text-right">{errorTotal(side)}</span>
                    <span className="text-dim">Erros graves</span><span className="num text-right">{stats.blunder}</span>
                    <span className="text-dim">Oportunidades perdidas</span><span className="num text-right">{stats.miss}</span>
                  </div>
                </div>
              );
            })}
          </div>

          {review.turningPointPly !== null && review.moves[review.turningPointPly - 1] && (
            <button
              type="button"
              className="flex w-full items-center gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-left text-xs"
              onClick={() => onGoToPly(review.turningPointPly!)}
            >
              <Icon name="alert" size={15} className="flex-none text-danger" />
              <span className="min-w-0">
                <span className="block font-medium">Ponto de virada no lance {Math.ceil(review.turningPointPly / 2)}{review.moves[review.turningPointPly - 1].color === "w" ? "." : "…"} {review.moves[review.turningPointPly - 1].san}</span>
                <span className="block truncate text-faint">{verdictLabel(review.moves[review.turningPointPly - 1].verdict)} · perda de {review.moves[review.turningPointPly - 1].loss.toFixed(1)} p.p. de chance de vitória</span>
              </span>
              <Icon name="right" size={15} className="ml-auto flex-none text-faint" />
            </button>
          )}

          {canExport && (
            <div className="review-export-actions flex gap-1.5">
              <button type="button" className="btn btn-outline btn-sm flex-1" onClick={() => void copyReport()}>
                <Icon name="copy" size={14} /> Copiar relatório
              </button>
              <button type="button" className="btn btn-outline btn-sm flex-1" onClick={downloadReport}>
                <Icon name="download" size={14} /> Baixar .md
              </button>
            </div>
          )}
        </>
      )}

      {tab === "moves" && (
        <>
          <div className="seg w-fit" role="radiogroup" aria-label="Filtrar lances">
            {([
              ["all", "Todos"],
              ["errors", "Erros"],
              ["brilliant", "Destaques"],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={filter === value} onClick={() => setFilter(value)}>
                {label}
              </button>
            ))}
          </div>
          <ul className="review-move-list flex max-h-[22rem] flex-col overflow-y-auto">
            {shownMoves.length === 0 ? (
              <li className="px-2 py-4 text-center text-xs text-faint">
                {filter === "errors" ? "Nenhum erro ou imprecisão encontrado." : filter === "brilliant" ? "Nenhum lance brilhante ou ótimo detectado." : "Sem lances revisados."}
              </li>
            ) : shownMoves.map((move) => (
              <MoveRow
                key={move.ply}
                move={move}
                notation={settings.gameplay.notation}
                fenBefore={move.ply === 1 ? startFen : moves[move.ply - 2]?.fen ?? ""}
                active={move.ply === currentPly}
                onSelect={() => onGoToPly(move.ply)}
              />
            ))}
          </ul>
        </>
      )}

      {tab === "coach" && (
        <>
          <div className="rounded-xl bg-elev p-3 text-xs leading-relaxed">
            <p className="font-medium text-ink">Resumo do treinador</p>
            <p className="mt-1 text-dim">{review.summary}</p>
          </div>
          {prompts.length === 0 ? (
            <p className="rounded-xl border border-line px-3 py-4 text-center text-xs text-faint">
              Nenhum erro grave nesta partida — nada para treinar. Jogue mais para receber novos exercícios.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-dim">Reveja as posições em que a avaliação caiu e tente encontrar o melhor lance:</p>
              {prompts.map((prompt) => {
                const item = review.moves[prompt.ply - 1];
                return (
                  <div key={prompt.ply} className="flex items-center gap-2 rounded-xl border border-line bg-bg/40 px-3 py-2">
                    <span className={`num w-9 flex-none text-xs ${verdictTone(item.verdict)}`}>
                      {Math.ceil(prompt.ply / 2)}{prompt.color === "w" ? "." : "…"}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{formatMove(moves[prompt.ply - 1], settings.gameplay.notation)} <span className={`inline-flex items-center gap-1 text-xs ${verdictTone(item.verdict)}`}><VerdictIcon verdict={item.verdict} size={12} />{verdictLabel(item.verdict)}</span></span>
                      <span className="block truncate text-[0.6875rem] text-faint">{item.coach ?? prompt.instruction}</span>
                    </span>
                    <button type="button" className="btn btn-primary btn-sm flex-none" onClick={() => onStartRetry(prompt)}>
                      Treinar
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function MoveRow({
  move,
  notation,
  fenBefore,
  active,
  onSelect,
}: {
  move: ReviewMove;
  notation: Parameters<typeof formatMove>[1];
  fenBefore: string;
  active: boolean;
  onSelect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const bestSan = useMemo(
    () => (move.improvementSan ? move.improvementSan : move.bestSan ? move.bestSan : null),
    [move.improvementSan, move.bestSan],
  );
  void fenBefore;
  return (
    <li className="border-b border-line/60 last:border-b-0">
      <button
        type="button"
        className={`flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs transition-colors hover:bg-elev ${active ? "bg-elev" : ""}`}
        onClick={() => {
          onSelect();
          setOpen((value) => !value);
        }}
        aria-expanded={open}
      >
        <span className="num w-8 flex-none text-faint">{Math.ceil(move.ply / 2)}{move.color === "w" ? "." : "…"}</span>
        <span className="w-14 flex-none font-medium">{move.san}</span>
        <span className={`flex max-w-[60%] flex-none items-center gap-1 ${verdictTone(move.verdict)}`}>
          <VerdictIcon verdict={move.verdict} size={13} reason={move.coach ?? undefined} />
          <span className="truncate">{verdictLabel(move.verdict)}</span>
        </span>
        <span className="num ml-auto flex-none text-faint">{move.accuracy.toFixed(0)}%</span>
      </button>
      {open && (
        <div className="px-2 pb-2 text-[0.6875rem] leading-relaxed text-dim">
          <p>
            Perda: <span className="num">{move.loss.toFixed(1)}</span> p.p. · Precisão do lance: <span className="num">{move.accuracy.toFixed(1)}%</span> · Fase: {move.phase === "opening" ? "abertura" : move.phase === "middlegame" ? "meio-jogo" : "final"}
            {move.materialSwing > 0 && (<> · ganhou <span className="num">{move.materialSwing}</span> de material</>)}
          </p>
          {move.improvementSan && (
            <p className="mt-0.5">Melhor era <span className="font-semibold text-accent">{move.improvementSan}</span>.</p>
          )}
          {move.coach && <p className="mt-0.5 text-faint">{move.coach}</p>}
          {move.bestSan && !move.improvementSan && <p className="mt-0.5 text-faint">Motor sugeria {move.bestSan}.</p>}
        </div>
      )}
    </li>
  );
}
