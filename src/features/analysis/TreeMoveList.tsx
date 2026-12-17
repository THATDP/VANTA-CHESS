"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { MoveTree, TreeNode } from "@/analysis/tree";
import { ROOT } from "@/analysis/tree";
import { formatMove, type NotationStyle } from "@/core/chess/notation";
import { QUALITY_SYMBOL, type MoveQuality } from "@/engine/eval";
import type { ReviewVerdict } from "@/analysis/gameReview";
import { VerdictIcon } from "./VerdictIcon";

interface Props {
  tree: MoveTree;
  current: number;
  onSelect: (id: number) => void;
  notation: NotationStyle;
  quality: (id: number) => MoveQuality | undefined;
  /** Classificação do Game Review (quando já revisada) — ícone próprio. */
  verdict?: (id: number) => ReviewVerdict | undefined;
}

function Line({
  tree,
  firstId,
  forceNo,
  current,
  onSelect,
  notation,
  quality,
  verdict,
}: Props & { firstId: number; forceNo: boolean }) {
  const items: ReactNode[] = [];
  let id: number | undefined = firstId;
  let force = forceNo;
  while (id !== undefined) {
    const node: TreeNode = tree.nodes[id];
    const parent: TreeNode = tree.nodes[node.parent as number];
    const m = node.move;
    if (!m) break;
    const no = Number(parent.fen.split(" ")[5]) || 1;
    if (m.color === "w") items.push(<span className="no" key={`n${id}`}>{no}.</span>);
    else if (force) items.push(<span className="no" key={`n${id}`}>{no}…</span>);
    const q = quality(id);
    const v = verdict?.(id);
    const nodeId = id;
    items.push(
      <button
        key={`m${id}`}
        type="button"
        className="mv"
        data-node={id}
        aria-current={id === current}
        onClick={() => onSelect(nodeId)}
      >
        {formatMove(m, notation)}
        {v ? (
          <VerdictIcon verdict={v} size={12} className="ml-0.5" />
        ) : (
          q && QUALITY_SYMBOL[q] && <span className={`q-mark q-${q} ml-0.5`}>{QUALITY_SYMBOL[q]}</span>
        )}
      </button>,
    );
    force = false;
    if (parent.children[0] === id) {
      for (const s of parent.children.slice(1)) {
        items.push(
          <div key={`v${s}`} className="var-block moves-inline" style={{ flexBasis: "100%" }}>
            <Line tree={tree} firstId={s} forceNo current={current} onSelect={onSelect} notation={notation} quality={quality} verdict={verdict} />
          </div>,
        );
        force = true;
      }
    }
    id = node.children[0];
  }
  return <>{items}</>;
}

export function TreeMoveList(props: Props) {
  const box = useRef<HTMLDivElement>(null);
  const { tree, current } = props;
  const first = tree.nodes[ROOT].children[0];

  useEffect(() => {
    const c = box.current;
    if (!c) return;
    const el = c.querySelector<HTMLElement>('[aria-current="true"]');
    if (!el) {
      c.scrollTo({ top: 0 });
      return;
    }
    const top = el.offsetTop - c.offsetTop;
    if (top < c.scrollTop + 8 || top + el.offsetHeight > c.scrollTop + c.clientHeight - 8)
      c.scrollTo({ top: top - c.clientHeight / 2 });
  }, [current, tree]);

  if (first === undefined)
    return (
      <p className="px-3 py-6 text-center text-sm text-faint">
        Jogue um lance no tabuleiro ou importe um PGN para começar.
      </p>
    );
  return (
    <div ref={box} className="scroll-y relative h-full px-2 py-1" aria-label="Lances e variantes">
      <div className="moves-inline">
        <Line {...props} firstId={first} forceNo />
      </div>
    </div>
  );
}
