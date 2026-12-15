import { applyMove, applyUci, START_FEN } from "@/core/chess/position";
import { buildPgn, type PgnHeaders } from "@/core/chess/pgn";
import type { GameResult, MoveInput, MoveRecord } from "@/core/chess/types";

export interface TreeNode {
  id: number;
  parent: number | null;
  fen: string;
  /** `null` apenas na raiz. */
  move: MoveRecord | null;
  /** O primeiro filho é a linha principal; os demais são variantes. */
  children: number[];
}

export interface MoveTree {
  startFen: string;
  nodes: Record<number, TreeNode>;
  nextId: number;
}

export const ROOT = 0;

export function createTree(startFen: string = START_FEN): MoveTree {
  return {
    startFen,
    nodes: { [ROOT]: { id: ROOT, parent: null, fen: startFen, move: null, children: [] } },
    nextId: 1,
  };
}

export function treeFromMoves(startFen: string, moves: readonly MoveRecord[]): MoveTree {
  let tree = createTree(startFen);
  let parent = ROOT;
  for (const m of moves) {
    const r = addMove(tree, parent, { from: m.from, to: m.to, promotion: m.promotion });
    if (!r) break;
    tree = r.tree;
    parent = r.id;
  }
  return tree;
}

/** Adiciona (ou reutiliza) um lance a partir de `parentId`. */
export function addMove(
  tree: MoveTree,
  parentId: number,
  input: MoveInput,
): { tree: MoveTree; id: number } | null {
  const parent = tree.nodes[parentId];
  if (!parent) return null;
  const uci = `${input.from}${input.to}${input.promotion ?? ""}`;
  const existing = parent.children.find((c) => tree.nodes[c].move?.uci === uci);
  if (existing !== undefined) return { tree, id: existing };
  const ply = depthOf(tree, parentId) + 1;
  const record = applyMove(parent.fen, input, ply);
  if (!record) return null;
  const id = tree.nextId;
  return {
    id,
    tree: {
      ...tree,
      nextId: id + 1,
      nodes: {
        ...tree.nodes,
        [parentId]: { ...parent, children: [...parent.children, id] },
        [id]: { id, parent: parentId, fen: record.fen, move: record, children: [] },
      },
    },
  };
}

export function addUci(tree: MoveTree, parentId: number, uci: string) {
  const parent = tree.nodes[parentId];
  if (!parent) return null;
  const rec = applyUci(parent.fen, uci);
  if (!rec) return null;
  return addMove(tree, parentId, { from: rec.from, to: rec.to, promotion: rec.promotion });
}

export function depthOf(tree: MoveTree, id: number): number {
  let d = 0;
  let cur = tree.nodes[id];
  while (cur && cur.parent !== null) {
    d += 1;
    cur = tree.nodes[cur.parent];
  }
  return d;
}

/** Ids da raiz até `id`. */
export function pathTo(tree: MoveTree, id: number): number[] {
  const path: number[] = [];
  let cur: TreeNode | undefined = tree.nodes[id];
  while (cur) {
    path.push(cur.id);
    cur = cur.parent === null ? undefined : tree.nodes[cur.parent];
  }
  return path.reverse();
}

export function mainline(tree: MoveTree): number[] {
  const out = [ROOT];
  let cur = tree.nodes[ROOT];
  while (cur.children.length > 0) {
    out.push(cur.children[0]);
    cur = tree.nodes[cur.children[0]];
  }
  return out;
}

/** Segue sempre o primeiro filho a partir de `id`. */
export function lastOfLine(tree: MoveTree, id: number): number {
  let cur = tree.nodes[id];
  while (cur.children.length > 0) cur = tree.nodes[cur.children[0]];
  return cur.id;
}

/** Remove o nó e toda a sua subárvore. */
export function removeNode(tree: MoveTree, id: number): MoveTree {
  if (id === ROOT) return tree;
  const node = tree.nodes[id];
  if (!node || node.parent === null) return tree;
  const nodes = { ...tree.nodes };
  const drop = (n: number) => {
    tree.nodes[n].children.forEach(drop);
    delete nodes[n];
  };
  drop(id);
  const parent = nodes[node.parent];
  nodes[node.parent] = { ...parent, children: parent.children.filter((c) => c !== id) };
  return { ...tree, nodes };
}

/** Promove a variante `id` a linha principal do seu ponto de ramificação. */
export function promoteVariation(tree: MoveTree, id: number): MoveTree {
  const node = tree.nodes[id];
  if (!node || node.parent === null) return tree;
  const parent = tree.nodes[node.parent];
  return {
    ...tree,
    nodes: {
      ...tree.nodes,
      [parent.id]: { ...parent, children: [id, ...parent.children.filter((c) => c !== id)] },
    },
  };
}

function writeLine(tree: MoveTree, firstId: number, forceNumber: boolean, out: string[]) {
  let id: number | undefined = firstId;
  let force = forceNumber;
  while (id !== undefined) {
    const node: TreeNode = tree.nodes[id];
    const parent = tree.nodes[node.parent as number];
    const no = Number(parent.fen.split(" ")[5]) || 1;
    const m = node.move as MoveRecord;
    if (m.color === "w") out.push(`${no}. ${m.san}`);
    else out.push(force ? `${no}... ${m.san}` : m.san);
    force = false;
    // variantes que partem do mesmo ponto
    const siblings = parent.children.filter((c) => c !== id);
    if (parent.children[0] === id) {
      for (const s of siblings) {
        out.push("(");
        writeLine(tree, s, true, out);
        out.push(")");
        force = true;
      }
    }
    id = node.children[0];
  }
}

export function treeToPgn(tree: MoveTree, headers: PgnHeaders, result: GameResult): string {
  const root = tree.nodes[ROOT];
  if (root.children.length === 0)
    return buildPgn({ headers, startFen: tree.startFen, sans: [], result });
  const parts: string[] = [];
  writeLine(tree, root.children[0], true, parts);
  const text = parts.join(" ").replace(/\( /g, "(").replace(/ \)/g, ")");
  const base = buildPgn({ headers, startFen: tree.startFen, sans: [], result });
  return base.replace(/\n\n[^\n]*\n$/, `\n\n${text} ${result}\n`);
}
