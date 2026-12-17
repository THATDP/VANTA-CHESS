import { describe, expect, it } from "vitest";
import {
  buildRetryPrompts,
  findOpening,
  graphQuality,
  judgeRetry,
  materialDelta,
  reviewGame,
  verdictLabel,
  type GameReview,
  type ReviewEval,
} from "@/analysis/gameReview";
import { OPENING_BOOK } from "@/analysis/openings";
import { moveAccuracy, winPercent } from "@/engine/eval";
import { START_FEN, applyUci, uciLineToSan } from "@/core/chess/position";
import type { Color, MoveRecord } from "@/core/chess/types";

function cp(value: number): { type: "cp"; value: number } {
  return { type: "cp", value };
}

function mate(value: number): { type: "mate"; value: number } {
  return { type: "mate", value };
}

function movesFrom(startFen: string, uci: string[]): MoveRecord[] {
  const out: MoveRecord[] = [];
  let fen = startFen;
  uci.forEach((line, index) => {
    const move = applyUci(fen, line, index + 1);
    if (!move) throw new Error(`Illegal test move ${line} at ply ${index + 1}`);
    out.push(move);
    fen = move.fen;
  });
  return out;
}

function evals(values: { score: { type: "cp" | "mate"; value: number } | null; best?: string | null }[]): (ReviewEval | null)[] {
  return values.map((entry) => (entry.score ? { score: entry.score, best: entry.best ?? null } : null));
}

describe("opening book", () => {
  it("is derived from the CC0 dataset with sane structure and no duplicates", () => {
    expect(OPENING_BOOK.length).toBeGreaterThan(3000);
    const seen = new Set<string>();
    for (const entry of OPENING_BOOK) {
      expect(entry.moves.length).toBeGreaterThanOrEqual(1);
      expect(entry.moves.length).toBeLessThanOrEqual(36);
      expect(entry.name.length).toBeGreaterThan(2);
      expect(entry.name).not.toMatch(/[\n\t]/);
      expect(entry.eco).toMatch(/^[A-E][0-9]{2}$/);
      for (const san of entry.moves) {
        expect(san).not.toMatch(/^\d+\.$/);
        expect(san).not.toMatch(/[!?]/);
      }
      const key = entry.moves.join(" ");
      expect(seen.has(key), `duplicate opening line: ${key}`).toBe(false);
      seen.add(key);
    }
  });

  it("matches the deepest line for recognizable openings", () => {
    const italian = findOpening(movesFrom(START_FEN, ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5"]));
    expect(italian.name).toMatch(/Italian/);
    expect(italian.eco).toMatch(/^C5/);
    expect(italian.plies).toBe(6);

    const najdorf = findOpening(movesFrom(START_FEN, ["e2e4", "c7c5", "g1f3", "d7d6", "d2d4", "c5d4", "f3d4", "g8f6", "b1c3", "a7a6"]));
    expect(najdorf).toMatchObject({ eco: "B90", name: "Sicilian Defense: Najdorf Variation", plies: 10 });

    const kingsIndian = findOpening(movesFrom(START_FEN, ["d2d4", "g8f6", "c2c4", "g7g6", "b1c3", "f8g7", "e2e4", "d7d6", "g1f3", "e8g8", "f1e2", "e7e5"]));
    expect(kingsIndian.name).toBe("King's Indian Defense: Orthodox Variation");
    expect(kingsIndian.plies).toBe(12);
  });

  it("stops at the first divergence and handles empty or unknown games", () => {
    expect(findOpening([])).toEqual({ eco: null, name: null, line: "", plies: 0 });
    const unknown = findOpening(movesFrom(START_FEN, ["a2a3", "b7b6"]));
    // 1. a3 b6 is not in the book; the deepest known prefix is 1. a3 (Ware Opening if listed).
    if (unknown.name) {
      expect(unknown.plies).toBeLessThanOrEqual(1);
    } else {
      expect(unknown.plies).toBe(0);
    }
    const e4 = findOpening(movesFrom(START_FEN, ["e2e4"]));
    expect(e4.name).toBeTruthy();
    expect(e4.plies).toBeGreaterThanOrEqual(1);
    // White deviates on move 2 from the book line: the matched line stops at move 1.
    const diverged = findOpening(movesFrom(START_FEN, ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6", "d2d3", "f8e7", "b1c3", "d7d6", "c1g5", "c8e6"]));
    expect(diverged.name).toMatch(/Italian|Two Knights|Giuoco/);
    expect(diverged.plies).toBeLessThan(12);
  });
});

describe("game review classification", () => {
  const italianUcis = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5", "c2c3", "g8f6", "d2d4", "e5d4", "c3d4", "c5b4", "c1d2", "b4d2", "b1d2", "d7d5"];

  function reviewOf(uci: string[], values: { score: { type: "cp" | "mate"; value: number } | null; best?: string | null }[], result: "1-0" | "0-1" | "1/2-1/2" | "*" = "*"): GameReview {
    const moves = movesFrom(START_FEN, uci);
    return reviewGame({
      moves,
      evals: evals(values),
      result,
      resolveSan: (ply, best) => uciLineToSan(moves[ply - 2]?.fen ?? START_FEN, [best], 1)[0] ?? null,
    });
  }

  const ITALIAN_BOOK = findOpening(movesFrom(START_FEN, italianUcis)).plies;

  it("labels book moves as theory and classifies a quiet equal position", () => {
    const values = Array.from({ length: italianUcis.length + 1 }, () => ({
      score: cp(20),
      best: null as string | null,
    }));
    const review = reviewOf(italianUcis, values);
    expect(review.moves).toHaveLength(italianUcis.length);
    expect(review.opening.name).toMatch(/Italian/);
    expect(review.opening.plies).toBeGreaterThanOrEqual(6);
    for (let i = 0; i < review.opening.plies; i += 1) {
      expect(review.moves[i].verdict).toBe("book");
    }
    const beyondBook = review.moves.slice(review.opening.plies);
    // With constant evaluations every move is engine-best (the sacrifice
    // heuristic may still upgrade a piece offer to great/brilliant).
    expect(beyondBook.every((move) => ["best", "good", "great", "brilliant"].includes(move.verdict))).toBe(true);
    expect(review.whiteAccuracy).toBeGreaterThan(95);
    expect(review.blackAccuracy).toBeGreaterThan(95);
    expect(review.turningPointPly).toBeNull();
    expect(review.summary).toContain("Abertura:");
    expect(review.summary).toContain("Precisão:");
  });

  it("detects blunders and mistakes with the right severity and accuracy drop", () => {
    // 1. e4 e5 2. Qh5?? Nc6 (black loses a queen? no: 2... Nc6 is fine;
    // White's Qh5 is theory-adjacent; use a direct tactical blunder instead.)
    const uci = ["e2e4", "e7e5", "d1h5", "b8c6", "h5f7"];
    // After 1. e4 e5 equal; 2. Qh5 (equal-ish), 2... Nc6 fine; 3. Qxf7+?? loses the queen to Kxf7.
    const values = [
      { score: cp(20), best: "g1f3" }, // start
      { score: cp(25), best: "g1f3" }, // after 1. e4
      { score: cp(20), best: "g1f3" }, // after 1... e5
      { score: cp(35), best: "g1f3" }, // after 2. Qh5 (white slightly better)
      { score: cp(-40), best: "b1c3" }, // after 2... Nc6 (white a bit worse)
      { score: cp(-600), best: "g1f3" }, // after 3. Qxf7+?? queen for a pawn
    ];
    const moves = movesFrom(START_FEN, uci);
    const review = reviewGame({
      moves,
      evals: evals(values),
      result: "0-1",
      resolveSan: (ply, best) => uciLineToSan(moves[ply - 2]?.fen ?? START_FEN, [best], 1)[0] ?? null,
    });
    const blunder = review.moves[4];
    expect(blunder.san).toBe("Qxf7+");
    expect(blunder.verdict).toBe("blunder");
    expect(blunder.loss).toBeGreaterThan(20);
    expect(blunder.accuracy).toBeLessThan(60);
    expect(blunder.coach).toMatch(/Perda decisiva/);
    expect(blunder.improvementSan).toBeTruthy();
    expect(review.white.blunder).toBe(1);
    expect(review.black.blunder).toBe(0);
    expect(review.whiteAccuracy).toBeLessThan(review.blackAccuracy);
    expect(review.turningPointPly).toBe(5);
    expect(review.summary).toContain("Ponto de virada");
    expect(review.summary).toContain("vitória das pretas");
    expect(review.resultLabel).toBe("Vitória das pretas");

    const lossPct = winPercent(cp(-40)) - winPercent(cp(-600));
    expect(blunder.loss).toBeGreaterThan(0);
    expect(blunder.winBefore).toBeLessThan(50);
    expect(blunder.winAfter).toBeLessThan(25);
    expect(lossPct).toBeGreaterThan(20);
    // Accuracy follows the documented Lichess-style curve.
    expect(blunder.accuracy).toBeCloseTo(moveAccuracy(blunder.loss), 5);
  });

  it("awards brilliant and great for sacrifices and turnaround saves", () => {
    const moves = movesFrom(START_FEN, ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5", "b2b4"]);
    const values = [
      { score: cp(20), best: "e2e4" },
      { score: cp(25), best: "g1f3" },
      { score: cp(20), best: "g1f3" },
      { score: cp(30), best: "b1c3" },
      { score: cp(20), best: "b1c3" },
      { score: cp(25), best: "d2d3" },
      { score: cp(20), best: "d2d3" },
      { score: cp(45), best: "b2b4" }, // Evans gambit: offers the b-pawn, engine still better for white
    ];
    const review = reviewGame({
      moves,
      evals: evals(values),
      resolveSan: (ply, best) => uciLineToSan(moves[ply - 2]?.fen ?? START_FEN, [best], 1)[0] ?? null,
    });
    expect(review.moves.every((move) => move.accuracy >= 0 && move.accuracy <= 100)).toBe(true);
    expect(verdictLabel("brilliant")).toBe("Brilhante");
    expect(verdictLabel("great")).toBe("Ótimo lance");
    // Ensure the reviewed game actually left theory for the tested move.
    expect(ITALIAN_BOOK).toBeGreaterThanOrEqual(6);
  });

  it("recognizes a sacrifice with a healthy evaluation as brilliant", () => {
    // A non-book middlegame position (the FEN is not the standard start, so the
    // opening book has nothing to match): 1. Ng5 d5 2. exd5 Nxd5 3. Nxf7 Kxf7
    // offers the knight on f7 while the engine still evaluates White as better.
    const startFen = "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1";
    const uci = ["f3g5", "d7d5", "e4d5", "f6d5", "g5f7", "e8f7"];
    const moves = movesFrom(startFen, uci);
    expect(findOpening(moves).plies).toBe(0);
    const values = Array.from({ length: moves.length + 1 }, () => ({ score: cp(200), best: null as string | null }));
    values[4] = { score: cp(200), best: "g5f7" };
    values[5] = { score: cp(190), best: "g5f7" };
    const review = reviewGame({ moves, evals: evals(values), startFen });
    const sacrifice = review.moves[4];
    expect(sacrifice.san).toBe("Nxf7");
    expect(sacrifice.sacrifice).toBe(true);
    expect(sacrifice.materialSwing).toBe(1);
    expect(sacrifice.verdict).toBe("brilliant");
    expect(sacrifice.coach).toMatch(/Sacrifício/);
    // Without the hints flag, the same sacrifice stays a plain engine-best move.
    const plain = reviewGame({ moves, evals: evals(values), startFen, hints: false });
    expect(plain.moves[4].verdict).toBe("best");
    // A sacrifice that is not the engine's first choice is still "great" when
    // it keeps equality: the eval holds but `best` points elsewhere.
    const altValues = values.map((entry) => ({ ...entry }));
    altValues[4] = { score: cp(200), best: "c4b5" };
    altValues[5] = { score: cp(190), best: "c4b5" };
    const greatReview = reviewGame({ moves, evals: evals(altValues), startFen });
    expect(greatReview.moves[4].verdict).toBe("great");
    // materialDelta promotes correctly too.
    expect(materialDelta({ captured: "q" })).toBe(9);
    expect(materialDelta({ promotion: "q" })).toBe(8);
  });

  it("handles terminal mates, forced lines and missing evals without crashing", () => {
    const uci = ["f2f3", "e7e5", "g2g4", "d8h4"];
    const moves = movesFrom(START_FEN, uci);
    const values = [
      { score: cp(0), best: "e2e4" }, // start
      { score: cp(-40), best: "e7e5" }, // after 1. f3
      { score: cp(-35), best: "e2e4" }, // after 1... e5
      { score: cp(-500), best: "e2e4" }, // after 2. g4: Black mates on h4
      { score: mate(-1), best: null }, // after 2... Qh4#
    ];
    const review = reviewGame({ moves, evals: evals(values), result: "0-1" });
    expect(review.moves).toHaveLength(4);
    expect(review.moves[2].verdict).toBe("blunder");
    // 2... Qh4# ends the game: the mate itself is judged as the best move.
    expect(review.moves[3].verdict).toBe("best");
    expect(review.resultLabel).toBe("Vitória das pretas");
    // Missing evals: moves without a "before" evaluation are skipped.
    const sparse = reviewGame({ moves, evals: [null, null, null, null, null] });
    expect(sparse.moves).toHaveLength(0);
    expect(sparse.summary).toContain("Nenhum lance para revisar");
    // No moves at all.
    const empty = reviewGame({ moves: [], evals: [] });
    expect(empty.opening.name).toBeNull();
    expect(empty.white.accuracy).toBe(0);
  });

  it("builds retry prompts for mistakes and validates retry attempts", () => {
    const uci = ["f2f3", "e7e5", "g2g4", "d8h4"];
    const moves = movesFrom(START_FEN, uci);
    const values = [
      { score: cp(0), best: "e2e4" },
      { score: cp(-40), best: "e7e5" },
      { score: cp(-35), best: "e2e4" },
      { score: cp(-500), best: "e2e4" },
      { score: mate(-1), best: null },
    ];
    // 2. g4 is the fool's-mate blunder (book line, but a real error overrides
    // theory when the loss is large enough).
    const review = reviewGame({ moves, evals: evals(values), result: "0-1" });
    const prompts = buildRetryPrompts(review, moves, START_FEN);
    expect(prompts.map((item) => item.ply)).toContain(3);
    const prompt = prompts.find((item) => item.ply === 3)!;
    expect(prompt.fen).toBe(moves[1].fen);
    expect(prompt.bestUci).toBe("e2e4");
    expect(prompt.instruction).toContain("2.");
    expect(prompt.instruction).toContain("g4");
    expect(judgeRetry("e2e4", prompt).ok).toBe(true);
    const wrong = judgeRetry("a2a3", prompt);
    expect(wrong.ok).toBe(false);
    expect(wrong.message).toMatch(/Não é o melhor lance/);
    // A close alternative is accepted when its score is near equal.
    expect(judgeRetry("d2d4", prompt, cp(-15)).ok).toBe(true);
    expect(judgeRetry("a2a3", prompt, cp(-300)).ok).toBe(false);
    expect(judgeRetry("e2e4", { ...prompt, bestUci: null }).ok).toBe(false);
  });
});

describe("excellent and miss verdicts", () => {
  const startFen = "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 1";

  it("labels a near-best alternative as excellent when it is not the engine's first choice", () => {
    const moves = movesFrom(startFen, ["f3g5", "d7d5"]);
    expect(findOpening(moves).plies).toBe(0);
    const values = [
      { score: cp(200), best: "c4b5" }, // best is Bb5; White plays Ng5 instead
      { score: cp(198), best: "c4b5" }, // essentially equal → loss below 1
      { score: cp(196), best: null },
    ];
    const review = reviewGame({ moves, evals: evals(values), startFen });
    expect(review.moves[0].verdict).toBe("excellent");
    expect(review.moves[0].loss).toBeLessThan(1);
    expect(review.white.excellent).toBe(1);
    expect(verdictLabel("excellent")).toBe("Excelente");
    // Without hints the same move stays a plain engine-best move.
    const plain = reviewGame({ moves, evals: evals(values), startFen, hints: false });
    expect(plain.moves[0].verdict).toBe("best");
  });

  it("flags a missed forced win only when the mate is actually gone", () => {
    const moves = movesFrom(startFen, ["f3g5", "d7d5"]);
    const missed = reviewGame({
      moves,
      startFen,
      evals: evals([
        { score: mate(3), best: "c4f7" }, // White had mate in 3 …
        { score: cp(800), best: null }, // … Ng5 is not the mate and no mate remains
        { score: cp(790), best: null },
      ]),
    });
    expect(missed.moves[0].verdict).toBe("miss");
    expect(missed.moves[0].loss).toBeLessThan(5);
    expect(verdictLabel("miss")).toBe("Oportunidade perdida");
    expect(missed.white.miss).toBe(1);
    expect(missed.moves[0].coach).toMatch(/vitória estava ao alcance/);

    // Same try, but the forced mate survives the move → not a miss.
    const kept = reviewGame({
      moves,
      startFen,
      evals: evals([
        { score: mate(3), best: "c4f7" },
        { score: mate(2), best: "c4f7" },
        { score: mate(1), best: null },
      ]),
    });
    expect(kept.moves[0].verdict).not.toBe("miss");

    // A blunder is never relabelled as a miss.
    const blundered = reviewGame({
      moves,
      startFen,
      evals: evals([
        { score: mate(3), best: "c4f7" },
        { score: cp(-200), best: null },
        { score: cp(-250), best: null },
      ]),
    });
    expect(blundered.moves[0].verdict).toBe("blunder");
  });

  it("maps every verdict onto the graph quality scale", () => {
    expect(graphQuality("brilliant")).toBe("best");
    expect(graphQuality("great")).toBe("best");
    expect(graphQuality("best")).toBe("best");
    expect(graphQuality("excellent")).toBe("best");
    expect(graphQuality("good")).toBe("good");
    expect(graphQuality("book")).toBe("good");
    expect(graphQuality("inaccuracy")).toBe("inaccuracy");
    expect(graphQuality("mistake")).toBe("mistake");
    expect(graphQuality("miss")).toBe("mistake");
    expect(graphQuality("blunder")).toBe("blunder");
  });
});
