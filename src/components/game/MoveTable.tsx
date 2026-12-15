"use client";

import { Fragment, useEffect, useRef } from "react";
import { formatMove, type NotationStyle } from "@/core/chess/notation";
import { moveNumberOf, turnOf } from "@/core/chess/position";
import type { MoveRecord } from "@/core/chess/types";
import { QUALITY_SYMBOL, type MoveQuality } from "@/engine/eval";

interface Props {
  startFen: string;
  moves: readonly Pick<MoveRecord, "san" | "from" | "to" | "piece" | "captured" | "promotion" | "flags">[];
  /** Meio-lance exibido (0 = posição inicial). */
  current: number;
  onSelect: (ply: number) => void;
  notation: NotationStyle;
  quality?: (ply: number) => MoveQuality | undefined;
  inline?: boolean;
}

export function MoveTable({ startFen, moves, current, onSelect, notation, quality, inline }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const blackFirst = turnOf(startFen) === "b";
  const startNo = moveNumberOf(startFen);

  useEffect(() => {
    const c = box.current;
    const el = c?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!c || !el) {
      if (c && current === 0) c.scrollTo({ top: 0, left: 0 });
      return;
    }
    if (inline) c.scrollTo({ left: el.offsetLeft - c.clientWidth / 2, behavior: "smooth" });
    else {
      const top = el.offsetTop - c.offsetTop;
      if (top < c.scrollTop + 8 || top + el.offsetHeight > c.scrollTop + c.clientHeight - 8)
        c.scrollTo({ top: top - c.clientHeight / 2 });
    }
  }, [current, moves.length, inline]);

  const cell = (i: number) => {
    const m = moves[i];
    if (!m) return null;
    const q = quality?.(i + 1);
    return (
      <button
        type="button"
        className="mv"
        aria-current={current === i + 1}
        onClick={() => onSelect(i + 1)}
      >
        <span>{formatMove(m, notation)}</span>
        {q && QUALITY_SYMBOL[q] && <span className={`q-mark q-${q}`}>{QUALITY_SYMBOL[q]}</span>}
      </button>
    );
  };

  if (moves.length === 0)
    return <p className="px-2 py-6 text-center text-sm text-faint">Os lances aparecerão aqui.</p>;

  if (inline) {
    return (
      <div ref={box} className="hide-scroll relative flex gap-1 overflow-x-auto whitespace-nowrap py-1" aria-label="Lances">
        {moves.map((_, i) => {
          const isWhite = blackFirst ? i % 2 === 1 : i % 2 === 0;
          const no = startNo + Math.floor((i + (blackFirst ? 1 : 0)) / 2);
          return (
            <Fragment key={i}>
              {(isWhite || i === 0) && <span className="num flex-none self-center pl-1 text-xs text-faint">{no}{isWhite ? "." : "…"}</span>}
              <span className="flex-none">{cell(i)}</span>
            </Fragment>
          );
        })}
      </div>
    );
  }

  const rows: { no: number; w: number | null; b: number | null }[] = [];
  let idx = 0;
  let no = startNo;
  if (blackFirst && moves.length > 0) {
    rows.push({ no, w: null, b: 0 });
    idx = 1;
    no += 1;
  }
  for (; idx < moves.length; idx += 2, no += 1)
    rows.push({ no, w: idx, b: idx + 1 < moves.length ? idx + 1 : null });

  return (
    <div ref={box} className="scroll-y relative h-full" aria-label="Lista de lances">
      <div className="moves">
        {rows.map((r) => (
          <Fragment key={r.no}>
            <span className="no">{r.no}</span>
            <div>{r.w !== null && cell(r.w)}</div>
            <div>{r.b !== null && cell(r.b)}</div>
          </Fragment>
        ))}
      </div>
    </div>
  );
}
