"use client";

import { useMemo } from "react";
import { uciLineToSan } from "@/core/chess/position";
import type { EngineSnapshot } from "@/engine/client";
import { describeScore, formatScore, type EvalUnit } from "@/engine/eval";
import type { InfoLine } from "@/engine/uci";

export function EngineStatusChip({ snapshot, searching }: { snapshot: EngineSnapshot; searching: boolean }) {
  let text = "Motor em espera";
  let tone = "bg-faint";
  if (snapshot.status === "loading") {
    text = "Carregando Stockfish…";
    tone = "bg-accent animate-pulse";
  } else if (snapshot.status === "error") {
    text = "Erro no motor";
    tone = "bg-danger";
  } else if (searching || snapshot.status === "searching") {
    text = "Analisando";
    tone = "bg-ok animate-pulse";
  } else if (snapshot.status === "ready") {
    text = "Motor pronto";
    tone = "bg-ok";
  }
  return (
    <span className="chip" title={snapshot.name ?? "Stockfish"}>
      <span className={`h-1.5 w-1.5 rounded-full ${tone}`} />
      {text}
    </span>
  );
}

export function EngineLines({
  fen,
  lines,
  unit,
  onPlay,
}: {
  fen: string;
  lines: InfoLine[];
  unit: EvalUnit;
  onPlay: (uci: string) => void;
}) {
  const rows = useMemo(
    () =>
      lines.map((l) => ({
        line: l,
        san: uciLineToSan(fen, l.pv, 10),
      })),
    [lines, fen],
  );
  if (rows.length === 0) return null;
  return (
    <ol className="flex flex-col">
      {rows.map(({ line, san }) => (
        <li
          key={line.multipv}
          className="flex items-start gap-3 border-b border-line/60 py-2 last:border-b-0"
        >
          <span
            className="num mt-0.5 w-14 flex-none rounded-md bg-elev px-1.5 py-0.5 text-center text-xs font-semibold text-ink"
            title={describeScore(line.score, unit)}
          >
            {formatScore(line.score, unit)}
          </span>
          <button
            type="button"
            className="min-w-0 flex-1 text-left text-[0.8125rem] leading-relaxed text-dim hover:text-ink"
            onClick={() => line.pv[0] && onPlay(line.pv[0])}
            title="Jogar o primeiro lance desta linha"
          >
            <span className="font-medium text-ink">{san[0]}</span>{" "}
            <span>{san.slice(1).join(" ")}</span>
          </button>
          <span className="num flex-none pt-0.5 text-[0.6875rem] text-faint">d{line.depth}</span>
        </li>
      ))}
    </ol>
  );
}
