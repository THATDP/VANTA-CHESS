"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { outcomeOfFen } from "@/core/chess/position";
import { engine } from "@/engine/client";
import { analysisOptions } from "@/engine/levels";
import { getCachedEval, putCachedEval, terminalScore } from "@/engine/review";
import type { InfoLine } from "@/engine/uci";

export function useEngineSnapshot() {
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
}

export interface AnalysisOptions {
  depth: number;
  movetime: number;
  multiPv: number;
  hashMb: number;
}

export interface AnalysisView {
  lines: InfoLine[];
  done: boolean;
  error: string | null;
  terminal: boolean;
}

interface Keyed {
  key: string;
  lines: InfoLine[];
  done: boolean;
  error: string | null;
}

/**
 * Análise contínua da posição pelo Stockfish. Cancela a busca ao mudar de
 * posição, ao desativar ou ao desmontar.
 */
export function useAnalysis(
  fen: string,
  enabled: boolean,
  o: AnalysisOptions,
  retry = 0,
): AnalysisView {
  const key = `${fen}|${o.depth}|${o.movetime}|${o.multiPv}|${o.hashMb}|${retry}`;
  const terminal = useMemo(() => outcomeOfFen(fen) !== null, [fen]);
  const [state, setState] = useState<Keyed>({ key: "", lines: [], done: false, error: null });

  useEffect(() => {
    if (!enabled || terminal) return;
    const cached = getCachedEval(fen, o.multiPv);
    if (cached && cached.depth >= o.depth) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pending: InfoLine[] | null = null;
    const flush = () => {
      timer = null;
      if (alive && pending) {
        const lines = pending;
        setState({ key, lines, done: false, error: null });
        pending = null;
      }
    };
    const handle = engine.search(
      {
        fen,
        depth: o.depth,
        movetime: o.movetime > 0 ? o.movetime : undefined,
        options: analysisOptions(o.multiPv, o.hashMb),
      },
      (lines) => {
        pending = lines;
        if (!timer) timer = setTimeout(flush, 120);
      },
    );
    handle.promise
      .then((res) => {
        if (!alive || res.cancelled) return;
        const top = res.lines[0];
        if (top)
          putCachedEval(fen, o.multiPv, {
            score: top.score,
            best: res.bestMove ?? top.pv[0] ?? null,
            depth: res.depth,
            lines: res.lines,
          });
        setState({ key, lines: res.lines, done: true, error: null });
      })
      .catch((e: unknown) => {
        if (alive)
          setState({
            key,
            lines: [],
            done: true,
            error: e instanceof Error ? e.message : "Falha no motor.",
          });
      });
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      handle.cancel();
    };
  }, [key, fen, enabled, terminal, o.depth, o.movetime, o.multiPv, o.hashMb]);

  if (terminal) return { lines: [], done: true, error: null, terminal: true };
  if (!enabled) {
    const c = getCachedEval(fen, o.multiPv);
    return { lines: c?.lines ?? [], done: true, error: null, terminal: false };
  }
  if (state.key === key) return { ...state, terminal: false };
  const cached = getCachedEval(fen, o.multiPv);
  if (cached && cached.depth >= o.depth)
    return { lines: cached.lines, done: true, error: null, terminal: false };
  return { lines: [], done: false, error: null, terminal: false };
}

export { terminalScore };
