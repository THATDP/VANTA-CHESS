import { Chess } from "chess.js";
import type { MoveInput } from "@/core/chess/types";
import puzzles from "./puzzles.json";

export type Puzzle = (typeof puzzles)[number];
export { puzzles };
export const bands = ["Iniciante", "Intermediário", "Avançado", "Especialista"] as const;
export function band(rating: number) { return rating < 1200 ? 0 : rating < 1600 ? 1 : rating < 2000 ? 2 : 3; }
export function moveUci(chess: Chess, uci: string) {
  return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
}
/** Lichess FEN precedes the opponent's setup move. */
export function startPuzzle(puzzle: Puzzle) {
  const chess = new Chess(puzzle.fen);
  moveUci(chess, puzzle.moves.split(" ")[0]);
  return chess;
}
export function attempt(puzzle: Puzzle, fen: string, index: number, move: MoveInput) {
  const chess = new Chess(fen);
  let played;
  try { played = chess.move(move); } catch { return { kind: "illegal" as const }; }
  const line = puzzle.moves.split(" ");
  const uci = played.from + played.to + (played.promotion ?? "");
  // Any immediate mate is objectively equivalent, even if absent from the database line.
  if (chess.isCheckmate()) return { kind: "solved" as const, fen: chess.fen(), san: played.san, reply: "", index: line.length };
  if (uci !== line[index]) return { kind: "wrong" as const };
  if (index + 1 >= line.length) return { kind: "solved" as const, fen: chess.fen(), san: played.san, reply: "", index: line.length };
  const reply = moveUci(chess, line[index + 1]);
  return { kind: index + 2 >= line.length ? "solved" as const : "continue" as const, fen: chess.fen(), san: played.san, reply: reply.san, index: index + 2 };
}
export function legalMap(fen: string) {
  const result = new Map<string, string[]>();
  for (const move of new Chess(fen).moves({ verbose: true })) {
    const targets = result.get(move.from) ?? [];
    if (!targets.includes(move.to)) targets.push(move.to);
    result.set(move.from, targets);
  }
  return result;
}
