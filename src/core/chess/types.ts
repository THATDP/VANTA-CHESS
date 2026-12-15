/**
 * Tipos fundamentais do domínio de xadrez.
 * Nenhum módulo em `src/core` depende de React ou do DOM.
 */
export type Color = "w" | "b";
export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";
export type PromotionPiece = "q" | "r" | "b" | "n";
export type Square = string; // "a1".."h8"

export interface PieceInfo {
  color: Color;
  type: PieceType;
}

export interface PieceOnSquare extends PieceInfo {
  square: Square;
}

export interface MoveInput {
  from: Square;
  to: Square;
  promotion?: PromotionPiece;
}

export interface MoveRecord {
  /** Meio-lance (1-based). */
  ply: number;
  san: string;
  uci: string;
  from: Square;
  to: Square;
  color: Color;
  piece: PieceType;
  captured?: PieceType;
  promotion?: PromotionPiece;
  flags: string;
  /** FEN depois do lance. */
  fen: string;
  check: boolean;
  checkmate: boolean;
}

export type GameResult = "1-0" | "0-1" | "1/2-1/2" | "*";

export type Termination =
  | "checkmate"
  | "stalemate"
  | "insufficient-material"
  | "threefold-repetition"
  | "fifty-move"
  | "resignation"
  | "timeout"
  | "abandoned"
  | "agreement";

export interface GameOutcome {
  result: GameResult;
  termination: Termination;
  winner: Color | null;
}

export const opposite = (c: Color): Color => (c === "w" ? "b" : "w");

export const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"] as const;

export function squareToCoords(sq: Square): { file: number; rank: number } {
  return { file: sq.charCodeAt(0) - 97, rank: sq.charCodeAt(1) - 49 };
}

export function coordsToSquare(file: number, rank: number): Square {
  return `${FILES[file]}${rank + 1}`;
}

export const PIECE_VALUE: Record<PieceType, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 0,
};
