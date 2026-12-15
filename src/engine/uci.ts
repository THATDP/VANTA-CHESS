import type { Color } from "@/core/chess/types";

/** Avaliação sempre do ponto de vista das brancas. */
export interface Score {
  type: "cp" | "mate";
  value: number;
}

export interface InfoLine {
  multipv: number;
  depth: number;
  seldepth: number;
  score: Score;
  bound: "exact" | "lower" | "upper";
  nodes: number;
  nps: number;
  time: number;
  pv: string[];
}

/**
 * Interpreta uma linha `info ...` do Stockfish. O motor reporta a pontuação
 * do ponto de vista de quem joga; aqui convertemos para o das brancas.
 * Linhas sem `score` (currmove, string...) retornam `null`.
 */
export function parseInfo(line: string, turn: Color): InfoLine | null {
  if (!line.startsWith("info ")) return null;
  const tokens = line.split(/\s+/);
  const get = (key: string): string | undefined => {
    const i = tokens.indexOf(key);
    return i >= 0 ? tokens[i + 1] : undefined;
  };
  const si = tokens.indexOf("score");
  if (si < 0) return null;
  const kind = tokens[si + 1];
  const raw = Number(tokens[si + 2]);
  if ((kind !== "cp" && kind !== "mate") || Number.isNaN(raw)) return null;
  const sign = turn === "w" ? 1 : -1;
  const bound = tokens[si + 3] === "lowerbound" ? "lower" : tokens[si + 3] === "upperbound" ? "upper" : "exact";
  const pvIdx = tokens.indexOf("pv");
  return {
    multipv: Number(get("multipv") ?? 1),
    depth: Number(get("depth") ?? 0),
    seldepth: Number(get("seldepth") ?? 0),
    score: { type: kind, value: raw * sign },
    bound,
    nodes: Number(get("nodes") ?? 0),
    nps: Number(get("nps") ?? 0),
    time: Number(get("time") ?? 0),
    pv: pvIdx >= 0 ? tokens.slice(pvIdx + 1) : [],
  };
}

export function parseBestMove(line: string): { best: string | null } | null {
  if (!line.startsWith("bestmove")) return null;
  const move = line.split(/\s+/)[1];
  return { best: !move || move === "(none)" || move === "0000" ? null : move };
}
