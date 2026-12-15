import { parseBoard } from "./position";
import type { Color, PieceType, Square } from "./types";
import { squareToCoords } from "./types";

export interface TrackedPiece {
  id: number;
  color: Color;
  type: PieceType;
  square: Square;
}

export interface TrackResult {
  pieces: TrackedPiece[];
  nextId: number;
  /** Quantidade de peças que mudaram de casa (para decidir se anima). */
  moved: number;
}

const dist = (a: Square, b: Square): number => {
  const A = squareToCoords(a);
  const B = squareToCoords(b);
  return Math.max(Math.abs(A.file - B.file), Math.abs(A.rank - B.rank));
};

/**
 * Atribui identidades estáveis às peças entre duas posições, permitindo
 * animar deslizamentos (inclusive roque) sem manter estado no núcleo.
 */
export function trackPieces(
  prev: readonly TrackedPiece[],
  fen: string,
  nextId: number,
): TrackResult {
  const target = parseBoard(fen);
  const usedOld = new Set<number>();
  const result: TrackedPiece[] = [];
  const pending: typeof target = [];

  const prevBySquare = new Map(prev.map((p) => [p.square, p]));
  for (const t of target) {
    const old = prevBySquare.get(t.square);
    if (old && old.color === t.color && old.type === t.type) {
      usedOld.add(old.id);
      result.push({ id: old.id, ...t });
    } else pending.push(t);
  }

  let moved = 0;
  const free = prev.filter((p) => !usedOld.has(p.id));
  for (const t of pending) {
    let best: TrackedPiece | null = null;
    let bestD = Infinity;
    for (const o of free) {
      if (usedOld.has(o.id) || o.color !== t.color || o.type !== t.type)
        continue;
      const d = dist(o.square, t.square);
      if (d < bestD) {
        bestD = d;
        best = o;
      }
    }
    if (best) {
      usedOld.add(best.id);
      result.push({ id: best.id, ...t });
      moved += 1;
    } else {
      result.push({ id: nextId++, ...t });
      moved += 1;
    }
  }

  result.sort((a, b) => a.id - b.id);
  return { pieces: result, nextId, moved };
}
