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
/** Exhaustively prove mate on the next solver move against every legal defense.
 * This does not use a numerical engine evaluation or claim other moves are bad. */
export function proveMateNext(chess: Chess) {
  if (chess.isGameOver()) return null;
  const defenses = chess.moves({ verbose: true });
  if (!defenses.length) return null;
  let first: {fen: string; reply: string; hint: string} | null = null;
  for (const defense of defenses) {
    const reply = chess.move(defense);
    if (chess.isGameOver()) { chess.undo(); return null; }
    let matingMove = "";
    for (const candidate of chess.moves({ verbose: true })) {
      chess.move(candidate);
      const mate = chess.isCheckmate();
      chess.undo();
      if (mate) { matingMove = candidate.from + candidate.to + (candidate.promotion ?? ""); break; }
    }
    if (!matingMove) { chess.undo(); return null; }
    if (!first) first = {fen: chess.fen(), reply: reply.san, hint: matingMove};
    chess.undo();
  }
  return first;
}
export function attempt(puzzle: Puzzle, fen: string, index: number, move: MoveInput, alternative = false) {
  const chess = new Chess(fen);
  const line = puzzle.moves.split(" ");
  if (alternative) {
    try { const played = chess.move(move); return chess.isCheckmate() ? { kind: "solved" as const, fen: chess.fen(), san: played.san, reply: "", index: line.length } : { kind: "wrong" as const }; } catch { return {kind: "illegal" as const}; }
  }
  // Only validate the solver's turn at the exact published position. FEN clocks
  // are not position identity, but castling and en-passant rights are.
  if (line.length % 2 !== 0 || index < 1 || index >= line.length || index % 2 !== 1) return { kind: "illegal" as const };
  try {
    const expected = new Chess(puzzle.fen);
    for (const uci of line.slice(0, index)) moveUci(expected, uci);
    if (expected.fen().split(" ").slice(0, 4).join(" ") !== chess.fen().split(" ").slice(0, 4).join(" ")) return { kind: "illegal" as const };
  } catch { return { kind: "illegal" as const }; }
  let played;
  try { played = chess.move(move); } catch { return { kind: "illegal" as const }; }
  const uci = played.from + played.to + (played.promotion ?? "");
  // Any immediate mate is objectively equivalent, even if absent from the database line.
  if (chess.isCheckmate()) return { kind: "solved" as const, fen: chess.fen(), san: played.san, reply: "", index: line.length };
  if (uci !== line[index]) {
    const themes = puzzle.themes.split(" ");
    if ((themes.includes("mateIn2") || themes.includes("mateIn3")) && line.length - index >= 3) {
      const proof = proveMateNext(chess);
      if (proof) return {kind: "alternative" as const, fen: proof.fen, san: played.san, reply: proof.reply, hint: proof.hint, index};
    }
    return { kind: "wrong" as const };
  }
  if (index + 1 >= line.length) return { kind: "solved" as const, fen: chess.fen(), san: played.san, reply: "", index: line.length };
  try {
    const reply = moveUci(chess, line[index + 1]);
    return { kind: "continue" as const, fen: chess.fen(), san: played.san, reply: reply.san, index: index + 2 };
  } catch { return { kind: "illegal" as const }; }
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

/** SAN and concrete move properties, not a fabricated explanation of intent. */
export function solutionMoves(puzzle: Puzzle) {
  const chess = startPuzzle(puzzle);
  return puzzle.moves.split(" ").slice(1).map(uci => {
    const move = moveUci(chess, uci);
    const detail = [move.captured ? "captura" : "", move.promotion ? "promoção" : "", chess.isCheckmate() ? "xeque-mate" : chess.isCheck() ? "xeque" : ""].filter(Boolean);
    return `${move.san}${detail.length ? ` (${detail.join(", ")})` : ""}`;
  });
}

/** Observable consequences of the published moves; no unverified strategic claims. */
export function solutionFacts(puzzle: Puzzle) {
  const names: Record<string, string> = {p:"peão", n:"cavalo", b:"bispo", r:"torre", q:"dama", k:"rei"};
  const chess = startPuzzle(puzzle);
  return puzzle.moves.split(" ").slice(1).map((uci, i) => {
    const m = moveUci(chess, uci);
    const facts = [m.captured ? `captura ${names[m.captured]} em ${m.to}` : "", m.promotion ? `promove para ${names[m.promotion]}` : "", chess.isCheckmate() ? "dá xeque-mate" : chess.isCheck() ? "dá xeque" : ""].filter(Boolean);
    return `${i % 2 === 0 ? "Seu lance" : "Resposta publicada"} ${m.san}: ${facts.length ? facts.join(", ") : `move ${names[m.piece]} de ${m.from} para ${m.to}`}.`;
  });
}

/** Rebuild the explicitly proved alternative sequence for display, never from stored text. */
export function alternativeLine(puzzle: Puzzle, originFen: string, index: number, uci: string) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  const result = attempt(puzzle, originFen, index, {from:uci.slice(0,2), to:uci.slice(2,4), ...(uci[4] ? {promotion:uci[4] as "q" | "r" | "b" | "n"} : {})});
  if (result.kind !== "alternative") return null;
  const board = new Chess(result.fen);
  const mate = moveUci(board,result.hint);
  return board.isCheckmate() ? `${result.san} ${result.reply} ${mate.san}` : null;
}
