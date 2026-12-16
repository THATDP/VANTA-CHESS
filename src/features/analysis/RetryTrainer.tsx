"use client";

import { useCallback, useMemo, useState } from "react";
import { Board } from "@/components/board/Board";
import { Icon } from "@/components/ui/Icon";
import { applyMove, legalTargets, uciLineToSan } from "@/core/chess/position";
import type { MoveInput } from "@/core/chess/types";
import { judgeRetry } from "@/analysis/gameReview";
import type { RetryPrompt } from "@/analysis/gameReview";
import { verdictTone } from "./GameReviewPanel";

export interface RetryTrainerProps {
  prompt: RetryPrompt;
  index: number;
  total: number;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}

type Attempt =
  | { kind: "idle" }
  | { kind: "wrong"; uci: string; san: string; message: string; fen: string }
  | { kind: "right"; message: string; fen: string; expected: string };

/**
 * Interactive "try again" exercise: the position before the mistake is shown
 * with the side that blundered to move. The user must find the best move; a
 * wrong attempt is played on the board and can be undone, a right attempt
 * reveals the reference line.
 */
export function RetryTrainer({ prompt, index, total, onNext, onPrevious, onClose }: RetryTrainerProps) {
  const [attempt, setAttempt] = useState<Attempt>({ kind: "idle" });
  const [showHint, setShowHint] = useState(false);
  const [fen, setFen] = useState(prompt.fen);
  const [ply, setPly] = useState(1);

  // Reset internal state whenever the prompt changes (component is keyed by
  // ply in the parent, but keep this resilient for direct reuse).
  const promptKey = `${prompt.ply}:${prompt.fen}`;
  const [lastKey, setLastKey] = useState(promptKey);
  if (lastKey !== promptKey) {
    setLastKey(promptKey);
    setAttempt({ kind: "idle" });
    setShowHint(false);
    setFen(prompt.fen);
    setPly(1);
  }

  const legal = useMemo(() => legalTargets(fen), [fen]);
  const expectedSan = useMemo(
    () => (prompt.bestUci ? uciLineToSan(prompt.fen, [prompt.bestUci], 1)[0] ?? null : prompt.bestSan),
    [prompt.bestSan, prompt.bestUci, prompt.fen],
  );

  const reset = useCallback(() => {
    setAttempt({ kind: "idle" });
    setFen(prompt.fen);
    setPly(1);
  }, [prompt.fen]);

  const onMove = useCallback(
    (input: MoveInput) => {
      if (attempt.kind === "right") return;
      const applied = applyMove(fen, input, ply);
      if (!applied) return;
      const result = judgeRetry(applied.uci, prompt);
      if (result.ok) {
        setAttempt({ kind: "right", message: result.message, fen: applied.fen, expected: expectedSan ?? applied.san });
        setFen(applied.fen);
        setPly(2);
        return;
      }
      setAttempt({ kind: "wrong", uci: applied.uci, san: applied.san, message: result.message, fen: applied.fen });
      setFen(applied.fen);
      setPly(2);
    },
    [attempt.kind, expectedSan, fen, ply, prompt],
  );

  const retry = () => reset();

  return (
    <section className="review-trainer flex min-h-0 flex-col gap-3 rounded-2xl bg-raised p-3" aria-label="Treino de erros">
      <header className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="eyebrow">Treinar erro · {index + 1} de {total}</p>
          <h2 className="display mt-0.5 text-[1.3rem] leading-tight">
            Lance {Math.ceil(prompt.ply / 2)}{prompt.color === "w" ? "." : "…"} — encontre o melhor lance
          </h2>
        </div>
        <button type="button" className="btn btn-ghost btn-sm flex-none" onClick={onClose} aria-label="Fechar treino">
          <Icon name="close" size={16} /> Sair
        </button>
      </header>

      <p className="rounded-xl bg-elev px-3 py-2 text-xs leading-relaxed text-dim">{prompt.instruction}</p>

      <div className="mx-auto w-full max-w-[34rem]">
        <Board
          fen={fen}
          orientation={prompt.color}
          legalMoves={attempt.kind === "right" ? new Map() : legal}
          movableColor={attempt.kind === "right" ? null : prompt.color}
          onMove={onMove}
          label="Tabuleiro do exercício de treino"
        />
      </div>

      {attempt.kind === "idle" && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowHint(true)} disabled={showHint}>
            <Icon name="sparkle" size={14} /> Ver dica
          </button>
          {showHint && (
            <span className="text-xs text-dim">
              Dica: começa com <span className="font-semibold text-ink">{prompt.bestSan ?? (prompt.bestUci ? uciLineToSan(prompt.fen, [prompt.bestUci], 1)[0] : null) ?? "?"}</span>.
            </span>
          )}
        </div>
      )}

      {attempt.kind === "wrong" && (
        <div className="rounded-xl border border-danger/40 bg-danger/10 p-3 text-xs" role="alert">
          <p className="font-medium">Você jogou {attempt.san}. {attempt.message}</p>
          <p className="mt-1 text-dim">A posição resultante está no tabuleiro — observe por que a avaliação mudou e tente de novo.</p>
          <button type="button" className="btn btn-outline btn-sm mt-2" onClick={retry}>
            <Icon name="undo" size={14} /> Tentar outra vez
          </button>
        </div>
      )}

      {attempt.kind === "right" && (
        <div className="rounded-xl border border-ok/40 bg-ok/10 p-3 text-xs" role="status">
          <p className="font-medium">{attempt.message}</p>
          <p className="mt-1 text-dim">
            Referência: <span className="font-semibold text-ink">{attempt.expected}</span>. O lance que você jogou na partida foi{" "}
            <span className="font-semibold text-danger">{prompt.playedSan}</span> ({prompt.verdict === "blunder" ? "erro grave" : "erro"}).
          </p>
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <button type="button" className="btn btn-ghost btn-sm" onClick={onPrevious} disabled={index === 0}>
          <Icon name="left" size={14} /> Anterior
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={reset}>
          <Icon name="refresh" size={14} /> Reiniciar
        </button>
        <button type="button" className={`btn btn-sm ${prompt.verdict === "blunder" ? "btn-danger" : "btn-outline"}`} disabled>
          <span className={verdictTone(prompt.verdict)}>{prompt.verdict === "blunder" ? "Erro grave" : "Erro"}</span>
        </button>
        <button type="button" className="btn btn-primary btn-sm" onClick={onNext} disabled={index >= total - 1}>
          Próximo <Icon name="right" size={14} />
        </button>
      </div>
    </section>
  );
}
