"use client";

import type { Color } from "@/core/chess/types";
import { formatScore, winPercent, type EvalUnit } from "@/engine/eval";
import type { Score } from "@/engine/uci";

export function EvalBar({
  score,
  orientation,
  unit,
}: {
  score: Score | null;
  orientation: Color;
  unit: EvalUnit;
}) {
  const pct = score ? winPercent(score) : 50;
  const whiteBottom = orientation === "w";
  const whiteAhead = pct >= 50;
  const text = score ? formatScore(score, unit === "centipawns" ? "centipawns" : "pawns") : "";
  const label = score
    ? `Avaliação: ${formatScore(score, unit)}`
    : "Sem avaliação do motor ainda";
  return (
    <div className="evalbar" role="img" aria-label={label} title={label}>
      <div
        className="white"
        style={{
          height: `${pct}%`,
          ...(whiteBottom ? { bottom: 0 } : { top: 0 }),
        }}
      />
      {score && (
        <span
          className="label"
          style={{
            ...(whiteAhead === whiteBottom ? { bottom: 4 } : { top: 4 }),
            color: whiteAhead ? "#1c1c1c" : "#ecebe6",
            fontSize: unit === "centipawns" ? "0.55rem" : "0.625rem",
          }}
        >
          {text.replace("−", "-").replace("+", "")}
        </span>
      )}
    </div>
  );
}

export type { Color };
