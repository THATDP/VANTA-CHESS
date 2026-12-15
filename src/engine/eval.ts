import type { Color } from "@/core/chess/types";
import type { Score } from "./uci";

export type EvalUnit = "pawns" | "centipawns";

/** Probabilidade de vitória das brancas (0–100) a partir da avaliação. */
export function winPercent(score: Score): number {
  if (score.type === "mate") return score.value > 0 ? 100 : score.value < 0 ? 0 : 50;
  const cp = Math.max(-1000, Math.min(1000, score.value));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function formatScore(score: Score, unit: EvalUnit = "pawns"): string {
  if (score.type === "mate") {
    if (score.value === 0) return "#";
    return `${score.value > 0 ? "" : "-"}M${Math.abs(score.value)}`;
  }
  if (Math.abs(score.value) >= 10000) return score.value > 0 ? "1-0" : "0-1";
  const sign = score.value > 0 ? "+" : score.value < 0 ? "−" : "";
  if (unit === "centipawns") return `${sign}${Math.abs(score.value)}`;
  return `${sign}${(Math.abs(score.value) / 100).toFixed(2)}`;
}

export function describeScore(score: Score, unit: EvalUnit): string {
  if (score.type === "mate") {
    const side = score.value > 0 ? "Brancas" : "Pretas";
    return score.value === 0 ? "Xeque-mate" : `${side} dão mate em ${Math.abs(score.value)}`;
  }
  return unit === "centipawns"
    ? `${formatScore(score, unit)} centipeões`
    : `${formatScore(score, unit)} peões`;
}

export type MoveQuality =
  | "best"
  | "good"
  | "inaccuracy"
  | "mistake"
  | "blunder";

export const QUALITY_LABEL: Record<MoveQuality, string> = {
  best: "Melhor lance",
  good: "Bom",
  inaccuracy: "Imprecisão",
  mistake: "Erro",
  blunder: "Erro grave",
};

export const QUALITY_SYMBOL: Record<MoveQuality, string> = {
  best: "★",
  good: "",
  inaccuracy: "?!",
  mistake: "?",
  blunder: "??",
};

export interface MoveJudgement {
  quality: MoveQuality;
  /** Perda de chance de vitória (pontos percentuais, ≥ 0). */
  loss: number;
}

/** Classifica um lance comparando a avaliação antes e depois (ambas das brancas). */
export function judgeMove(
  before: Score,
  after: Score,
  mover: Color,
  playedUci: string,
  bestUci: string | null,
): MoveJudgement {
  const wb = winPercent(before);
  const wa = winPercent(after);
  const loss = Math.max(0, mover === "w" ? wb - wa : wa - wb);
  let quality: MoveQuality;
  if ((bestUci && playedUci === bestUci) || loss < 1) quality = "best";
  else if (loss < 5) quality = "good";
  else if (loss < 10) quality = "inaccuracy";
  else if (loss < 15) quality = "mistake";
  else quality = "blunder";
  return { quality, loss };
}

/** Precisão por lance (fórmula usada pelo Lichess). */
export function moveAccuracy(loss: number): number {
  const a = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
  return Math.max(0, Math.min(100, a));
}
