import type { Color, GameOutcome, MoveRecord } from "@/core/chess/types";
import type { GameConfig } from "@/core/controller/types";
import { TERMINATION_LABEL } from "@/storage/games";

export function describeOutcome(outcome: GameOutcome, config: GameConfig): { headline: string; detail: string } {
  const detail = TERMINATION_LABEL[outcome.termination];
  if (!outcome.winner) return { headline: "Empate", detail };
  if (config.mode === "engine") {
    const won = outcome.winner === config.playerColor;
    return { headline: won ? "Você venceu" : "Stockfish venceu", detail };
  }
  return {
    headline: outcome.winner === "w" ? "Brancas vencem" : "Pretas vencem",
    detail,
  };
}

/** Quantos meios-lances desfazer para devolver a vez ao humano (ou 0 se impossível). */
export function undoPlies(config: GameConfig, moves: readonly MoveRecord[], turn: Color): number {
  if (moves.length === 0) return 0;
  if (config.mode === "local") return 1;
  if (turn !== config.playerColor) return 1;
  return moves.length >= 2 ? 2 : 0;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
