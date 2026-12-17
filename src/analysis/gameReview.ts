import { parseBoard, START_FEN } from "@/core/chess/position";
import type { Color, GameResult, MoveRecord } from "@/core/chess/types";
import { judgeMove, moveAccuracy, winPercent, type MoveJudgement, type MoveQuality } from "@/engine/eval";
import type { Score } from "@/engine/uci";
import { OPENING_BOOK, type OpeningEntry } from "./openings";

export type ReviewVerdict =
  | "brilliant"
  | "great"
  | "best"
  | "excellent"
  | "good"
  | "book"
  | "inaccuracy"
  | "mistake"
  | "miss"
  | "blunder";

export interface ReviewMove {
  ply: number;
  color: "w" | "b";
  san: string;
  verdict: ReviewVerdict;
  /** Win-percent loss for the mover (0..100). */
  loss: number;
  accuracy: number;
  /** Mover's winning chances before/after the move (rounded percent). */
  winBefore: number;
  winAfter: number;
  bestSan: string | null;
  /** Suggested improvement when the move was an inaccuracy/mistake/blunder. */
  improvementSan: string | null;
  playedUci: string;
  bestUci: string | null;
  /** Short PT-BR coaching note for key moments. */
  coach: string | null;
  /** Material gained immediately by the mover (pawns). */
  materialSwing: number;
  /** True when the move offers material (mover's material drops ≥ 2 over the next reply). */
  sacrifice: boolean;
  phase: "opening" | "middlegame" | "endgame";
}

export interface ReviewStats {
  accuracy: number;
  moves: number;
  brilliant: number;
  great: number;
  best: number;
  excellent: number;
  good: number;
  book: number;
  inaccuracy: number;
  mistake: number;
  miss: number;
  blunder: number;
}

export interface ReviewOpening {
  eco: string | null;
  name: string | null;
  /** SAN mainline of the matched opening. */
  line: string;
  /** Number of opening plies matched from the book. */
  plies: number;
}

export interface GameReview {
  opening: ReviewOpening;
  moves: ReviewMove[];
  white: ReviewStats;
  black: ReviewStats;
  whiteAccuracy: number;
  blackAccuracy: number;
  /** Ply of the largest decisive loss, when it qualifies as a turning point. */
  turningPointPly: number | null;
  /** PT-BR one-paragraph summary used as coach intro. */
  summary: string;
  result: GameResult;
  resultLabel: string;
}

export interface ReviewEval {
  /** Engine score from White's perspective (`engine/uci.ts` normalizes it). */
  score: Score;
  /** Best move in UCI, may be null at terminal nodes. */
  best: string | null;
}

export interface ReviewInput {
  moves: readonly MoveRecord[];
  /**
   * Evals indexed by ply: index 0 is the position before White's first move,
   * index i is the position after move i. Scores are White-perspective.
   */
  evals: readonly (ReviewEval | null)[];
  /** Enables the brilliant/great heuristics (default true). */
  hints?: boolean;
  result?: GameResult;
  /** Resolves a best-move UCI at a ply into SAN using the parent position. */
  resolveSan?: (ply: number, uci: string) => string | null;
  /** Starting position for the material/sacrifice computation (defaults to START_FEN). */
  startFen?: string;
}

const VERDICT_LABEL: Record<ReviewVerdict, string> = {
  brilliant: "Brilhante",
  great: "Ótimo lance",
  best: "Melhor lance",
  excellent: "Excelente",
  good: "Bom",
  book: "Teoria",
  inaccuracy: "Imprecisão",
  mistake: "Erro",
  miss: "Oportunidade perdida",
  blunder: "Erro grave",
};

export function verdictLabel(verdict: ReviewVerdict): string {
  return VERDICT_LABEL[verdict];
}

/** Maps a review verdict onto the live-engine quality scale (graphs/dots). */
export function graphQuality(verdict: ReviewVerdict): MoveQuality {
  switch (verdict) {
    case "brilliant":
    case "great":
    case "best":
    case "excellent":
      return "best";
    case "inaccuracy":
      return "inaccuracy";
    case "mistake":
    case "miss":
      return "mistake";
    case "blunder":
      return "blunder";
    default:
      return "good";
  }
}

const COACH_NOTES: Record<string, string> = {
  brilliant: "Sacrifício sólido: o material entregue é compensado pela iniciativa e pela avaliação.",
  great: "Único lance que mantém a vantagem. Uma alternativa natural perderia quase tudo.",
  excellent: "Alternativa de altíssimo nível: praticamente tão boa quanto o lance preferido do motor.",
  inaccuracy: "O lance natural era outro; a pequena perda pode virar pressão com o tempo.",
  mistake: "Isso entrega vantagem clara. Compare com o lance sugerido antes de seguir.",
  miss: "A vitória estava ao alcance e o melhor lance não foi jogado.",
  blunder: "Perda decisiva de avaliação: verifique táticas forçadas do oponente.",
};

const PIECE_POINTS: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Normalizes SAN for book lookup: strips check/mate and annotation glyphs. */
function normalizeSan(san: string): string {
  return san.replace(/[+#!?]+$/g, "").replace(/0-0-0/g, "O-O-O").replace(/0-0/g, "O-O");
}

/**
 * Finds the deepest opening line that is a prefix of the game's moves.
 */
export function findOpening(moves: readonly Pick<MoveRecord, "san">[]): ReviewOpening {
  if (moves.length === 0) return { eco: null, name: null, line: "", plies: 0 };
  const played = moves.map((move) => normalizeSan(move.san));
  let best: { entry: OpeningEntry; plies: number } | null = null;
  for (const entry of OPENING_BOOK) {
    if (best && entry.moves.length <= best.entry.moves.length) continue;
    if (entry.moves.length > played.length) continue;
    let matches = true;
    for (let i = 0; i < entry.moves.length; i += 1) {
      if (entry.moves[i] !== played[i]) {
        matches = false;
        break;
      }
    }
    if (matches) best = { entry, plies: entry.moves.length };
  }
  if (!best) return { eco: null, name: null, line: "", plies: 0 };
  return {
    eco: best.entry.eco,
    name: best.entry.name,
    line: best.entry.moves.join(" "),
    plies: best.plies,
  };
}

/** Number of plies treated as known theory for this opening. */
export function bookPlies(opening: ReviewOpening): number {
  return opening.plies;
}

/** Net material gained by the mover in pawns on the move itself. */
export function materialDelta(move: Pick<MoveRecord, "captured" | "promotion">): number {
  let delta = move.captured ? PIECE_POINTS[move.captured] ?? 0 : 0;
  if (move.promotion) delta += (PIECE_POINTS[move.promotion] ?? 0) - 1;
  return delta;
}

/** Total material (pawns) of one side in a FEN, excluding the king. */
export function materialFor(fen: string, color: Color): number {
  let total = 0;
  for (const piece of parseBoard(fen)) {
    if (piece.color !== color || piece.type === "k") continue;
    total += PIECE_POINTS[piece.type] ?? 0;
  }
  return total;
}

function classifyPhase(ply: number, materialUnits: number): ReviewMove["phase"] {
  if (ply <= 20) return "opening";
  if (materialUnits <= 14) return "endgame";
  return "middlegame";
}

function countMaterialUnits(moves: readonly MoveRecord[], ply: number): number {
  let captured = 0;
  for (let i = 0; i < Math.min(ply, moves.length); i += 1) {
    if (moves[i].captured) captured += 1;
  }
  return 32 - captured;
}

function emptyStats(): ReviewStats {
  return { accuracy: 0, moves: 0, brilliant: 0, great: 0, best: 0, excellent: 0, good: 0, book: 0, inaccuracy: 0, mistake: 0, miss: 0, blunder: 0 };
}

/**
 * Heuristic recognition of brilliant/great moves: a sacrifice is judged over
 * the move plus the opponent's reply (mover's material drops by ≥ 2 while the
 * evaluation stays healthy).
 * - Brilliant: the engine's best move is the sacrifice and the position stays
 *   at least equal for the sacrificer.
 * - Great: a different (also strong) sacrifice keeps at least equality, or a
 *   best move escapes a clearly lost position without practical loss.
 */
function specialVerdict(
  loss: number,
  bestMovePlayed: boolean,
  sacrifice: boolean,
  winBefore: number,
  winAfter: number,
): ReviewVerdict | null {
  if (loss >= 1.5) return null;
  if (sacrifice && winAfter >= 50 && bestMovePlayed) return "brilliant";
  if (sacrifice && winAfter >= 50) return "great";
  if (winBefore <= 35 && winAfter >= 60 && bestMovePlayed) return "brilliant";
  if (winBefore <= 35 && winAfter >= 55 && loss < 1) return "great";
  return null;
}

/** True when the score is a forced mate in favour of `color`. */
function mateFor(score: Score | null, color: Color): boolean {
  return score !== null && score.type === "mate" && (color === "w" ? score.value > 0 : score.value < 0);
}

export function reviewGame(input: ReviewInput): GameReview {
  const { moves, evals, resolveSan } = input;
  const startFen = input.startFen ?? START_FEN;
  const hints = input.hints !== false;
  const opening = findOpening(moves);
  const theoryPlies = opening.plies;
  const out: ReviewMove[] = [];
  const white = emptyStats();
  const black = emptyStats();
  let worstLoss = 0;
  let turningPointPly: number | null = null;
  let whiteAccSum = 0;
  let whiteAccCount = 0;
  let blackAccSum = 0;
  let blackAccCount = 0;

  for (let index = 0; index < moves.length; index += 1) {
    const move = moves[index];
    const ply = index + 1;
    const before = evals[index] ?? null;
    const after = evals[index + 1] ?? null;
    if (!before) continue;
    // Every score is White-perspective (`engine/uci.ts`). `winPercent` is
    // White's probability, so flip it for a Black mover.
    const whiteBefore = winPercent(before.score);
    const whiteAfter = after ? winPercent(after.score) : whiteBefore;
    const moverWinBefore = move.color === "w" ? whiteBefore : 100 - whiteBefore;
    const moverWinAfter = move.color === "w" ? whiteAfter : 100 - whiteAfter;
    const judgement: MoveJudgement = judgeMove(before.score, after?.score ?? before.score, move.color, move.uci, before.best);
    const loss = Math.max(0, judgement.loss);
    const accuracy = moveAccuracy(loss);
    const swing = materialDelta(move);
    const bestMovePlayed = !!before.best && move.uci === before.best;
    // A "sacrifice" is judged over the move plus the opponent's reply: the
    // mover's material drops by at least a piece while the evaluation holds.
    const fenBefore = index === 0 ? startFen : moves[index - 1].fen;
    const fenAfterReply = moves[index + 1]?.fen ?? move.fen;
    const sacrifice = index + 1 < moves.length
      && materialFor(fenBefore, move.color) - materialFor(fenAfterReply, move.color) >= 2;

    let verdict: ReviewVerdict;
    // Missed win: the engine had a forced mate for the mover and the played
    // move — not the engine's first choice — no longer keeps it. Real errors
    // and the mating move itself take precedence, so a blunder is never
    // relabelled and a sacrifice alone never becomes a "miss".
    const missedWin =
      hints &&
      before.best !== null &&
      after !== null &&
      !bestMovePlayed &&
      mateFor(before.score, move.color) &&
      !mateFor(after.score, move.color);
    if (move.checkmate) {
      // A mating move always closes the game: never label it as a blunder.
      verdict = "best";
    } else if (judgement.quality === "mistake" || judgement.quality === "blunder") {
      // A real error is never relabelled — not even as a missed win.
      verdict = judgement.quality;
    } else if (missedWin) {
      verdict = "miss";
    } else if (judgement.quality === "inaccuracy") {
      // Theory never hides a real error: named lines can contain mistakes.
      verdict = judgement.quality;
    } else if (ply <= theoryPlies) {
      verdict = "book";
    } else {
      verdict = judgement.quality;
      if (hints) {
        const special = specialVerdict(loss, bestMovePlayed, sacrifice, moverWinBefore, moverWinAfter);
        if (special) verdict = special;
        // A near-best alternative that is not the engine's first choice.
        else if (verdict === "best" && before.best !== null && !bestMovePlayed) verdict = "excellent";
      }
    }

    const stats = move.color === "w" ? white : black;
    stats.moves += 1;
    stats[verdict] += 1;
    if (move.color === "w") {
      whiteAccSum += accuracy;
      whiteAccCount += 1;
    } else {
      blackAccSum += accuracy;
      blackAccCount += 1;
    }

    if (verdict !== "book" && loss > worstLoss) {
      worstLoss = loss;
      if (loss >= 8) turningPointPly = ply;
    }

    const bestSanResolved = before.best && resolveSan ? resolveSan(ply, before.best) : null;
    const improvementSan = verdict === "inaccuracy" || verdict === "mistake" || verdict === "blunder" ? bestSanResolved : null;

    out.push({
      ply,
      color: move.color,
      san: move.san,
      verdict,
      loss,
      accuracy,
      winBefore: Math.round(moverWinBefore),
      winAfter: Math.round(moverWinAfter),
      bestSan: bestSanResolved,
      improvementSan,
      playedUci: move.uci,
      bestUci: before.best,
      coach: COACH_NOTES[verdict] ?? null,
      materialSwing: swing,
      sacrifice,
      phase: classifyPhase(ply, countMaterialUnits(moves, ply)),
    });
  }

  finishStats(white, whiteAccSum, whiteAccCount);
  finishStats(black, blackAccSum, blackAccCount);

  const result: GameResult = input.result ?? "*";
  const summary = buildSummary(opening, white, black, turningPointPly, moves, out, result);
  return {
    opening,
    moves: out,
    white,
    black,
    whiteAccuracy: white.accuracy,
    blackAccuracy: black.accuracy,
    turningPointPly,
    summary,
    result,
    resultLabel: result === "1-0" ? "Vitória das brancas" : result === "0-1" ? "Vitória das pretas" : result === "1/2-1/2" ? "Empate" : "Em andamento",
  };
}

function finishStats(stats: ReviewStats, accSum: number, accCount: number) {
  stats.accuracy = accCount > 0 ? Math.round((accSum / accCount) * 10) / 10 : 0;
}

function buildSummary(
  opening: ReviewOpening,
  white: ReviewStats,
  black: ReviewStats,
  turningPointPly: number | null,
  moves: readonly MoveRecord[],
  reviewMoves: readonly ReviewMove[],
  result: GameResult,
): string {
  const parts: string[] = [];
  const title = opening.name ? `${opening.eco ? `${opening.eco} · ` : ""}${opening.name}` : "Sem abertura de livro";
  parts.push(`Abertura: ${title}.`);
  parts.push(
    `Precisão: Brancas ${white.accuracy.toFixed(1)}% (${white.brilliant} brilhantes, ${white.great} ótimos, ${white.blunder} erros graves) e Pretas ${black.accuracy.toFixed(1)}% (${black.brilliant} brilhantes, ${black.great} ótimos, ${black.blunder} erros graves).`,
  );
  if (turningPointPly !== null && reviewMoves[turningPointPly - 1]) {
    const moment = reviewMoves[turningPointPly - 1];
    const number = Math.ceil(moment.ply / 2);
    parts.push(`Ponto de virada: ${number}${moment.color === "w" ? "." : "…"} ${moment.san} (${VERDICT_LABEL[moment.verdict]}).`);
  } else {
    parts.push("Não houve virada brusca: a partida seguiu equilibrada até o fim.");
  }
  if (reviewMoves.length === 0) parts.push("Nenhum lance para revisar.");
  if (result !== "*") parts.push(`Resultado: ${result === "1-0" ? "vitória das brancas" : result === "0-1" ? "vitória das pretas" : "empate"}.`);
  return parts.join(" ");
}

/* ───────────── retry / training helpers ───────────── */

export interface RetryPrompt {
  ply: number;
  color: "w" | "b";
  /** Position before the played move. */
  fen: string;
  playedSan: string;
  playedUci: string;
  bestUci: string | null;
  bestSan: string | null;
  verdict: ReviewVerdict;
  /** PT-BR instruction shown above the board. */
  instruction: string;
}

/**
 * Builds the "try again" prompts for mistakes and blunders in a review: the
 * position before the move, the best move from the engine, and a hint label.
 */
export function buildRetryPrompts(review: GameReview, moves: readonly MoveRecord[], startFen: string): RetryPrompt[] {
  const prompts: RetryPrompt[] = [];
  for (const item of review.moves) {
    if (item.verdict !== "mistake" && item.verdict !== "blunder") continue;
    if (!item.bestUci || item.bestUci === item.playedUci) continue;
    const beforeMove = item.ply >= 2 ? moves[item.ply - 2] : undefined;
    const fen = item.ply === 1 ? startFen : beforeMove?.fen;
    if (!fen) continue;
    const number = Math.ceil(item.ply / 2);
    prompts.push({
      ply: item.ply,
      color: item.color,
      fen,
      playedSan: item.san,
      playedUci: item.playedUci,
      bestUci: item.bestUci,
      bestSan: item.improvementSan,
      verdict: item.verdict,
      instruction: `Lance ${number}${item.color === "w" ? "." : "…"}: você jogou ${item.san}. Encontre o lance que mantém a avaliação.`,
    });
  }
  return prompts;
}

/** Compares a retry attempt (UCI) with the reference move. */
export function judgeRetry(
  attemptUci: string,
  prompt: RetryPrompt,
  attemptScore?: Score | null,
): { ok: boolean; message: string } {
  if (!prompt.bestUci) return { ok: false, message: "Esta posição não tem um lance de referência." };
  if (attemptUci === prompt.bestUci) {
    return { ok: true, message: "Exato! Esse é o lance que o motor indicava." };
  }
  if (attemptScore && attemptScore.type === "cp" && Math.abs(attemptScore.value) < 40) {
    return { ok: true, message: "Boa! Outra opção sólida, quase equivalente ao melhor lance." };
  }
  return { ok: false, message: "Não é o melhor lance. Veja a linha sugerida e tente outra vez." };
}
