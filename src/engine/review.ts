import { outcomeOfFen } from "@/core/chess/position";
import type { GameOutcome } from "@/core/chess/types";
import { engine } from "./client";
import { analysisOptions } from "./levels";
import type { InfoLine, Score } from "./uci";

export interface PositionEval {
  score: Score;
  best: string | null;
  depth: number;
  lines: InfoLine[];
}

const cache = new Map<string, PositionEval>();
const key = (fen: string, multiPv: number) => `${fen}|${multiPv}`;

export function getCachedEval(fen: string, multiPv = 1): PositionEval | undefined {
  return cache.get(key(fen, multiPv));
}

export function putCachedEval(fen: string, multiPv: number, ev: PositionEval) {
  const k = key(fen, multiPv);
  const prev = cache.get(k);
  if (prev && prev.depth > ev.depth) return;
  if (cache.size > 600) cache.delete(cache.keys().next().value as string);
  cache.set(k, ev);
}

export function terminalScore(o: GameOutcome): Score {
  if (o.winner === "w") return { type: "cp", value: 10000 };
  if (o.winner === "b") return { type: "cp", value: -10000 };
  return { type: "cp", value: 0 };
}

export interface EvalOptions {
  depth: number;
  movetime?: number;
  hashMb: number;
  multiPv?: number;
}

/**
 * Avalia uma posição com o Stockfish (ou usa o cache). Retorna `null` se
 * cancelada via `signal.cancelled`.
 */
export async function evaluatePosition(
  fen: string,
  o: EvalOptions,
  signal: { cancelled: boolean },
): Promise<PositionEval | null> {
  const terminal = outcomeOfFen(fen);
  if (terminal) return { score: terminalScore(terminal), best: null, depth: 0, lines: [] };
  const multi = o.multiPv ?? 1;
  const hit = getCachedEval(fen, multi);
  if (hit && hit.depth >= o.depth) return hit;
  const handle = engine.search({
    fen,
    depth: o.depth,
    movetime: o.movetime,
    options: analysisOptions(multi, o.hashMb),
  });
  const abort = setInterval(() => {
    if (signal.cancelled) handle.cancel();
  }, 80);
  try {
    const res = await handle.promise;
    if (res.cancelled || signal.cancelled) return null;
    const top = res.lines[0];
    if (!top) return null;
    const ev: PositionEval = {
      score: top.score,
      best: res.bestMove ?? top.pv[0] ?? null,
      depth: res.depth,
      lines: res.lines,
    };
    putCachedEval(fen, multi, ev);
    return ev;
  } finally {
    clearInterval(abort);
  }
}
