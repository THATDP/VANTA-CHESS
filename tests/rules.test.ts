import { describe, expect, it } from "vitest";
import { ChessGame } from "@/core/chess/game";
import {
  START_FEN,
  applyMove,
  hasMatingMaterial,
  legalTargets,
  outcomeOfFen,
  parseBoard,
  uciLineToSan,
} from "@/core/chess/position";
import { trackPieces } from "@/core/chess/pieceTracker";
import { formatMove } from "@/core/chess/notation";

const play = (g: ChessGame, ...ucis: string[]) => {
  for (const u of ucis) {
    const r = g.play({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: (u[4] as "q") || undefined });
    expect(r, `lance ${u} deveria ser legal`).not.toBeNull();
  }
};

describe("regras de xadrez", () => {
  it("posição inicial tem 20 lances legais", () => {
    const total = [...legalTargets(START_FEN).values()].reduce((n, l) => n + l.length, 0);
    expect(total).toBe(20);
  });

  it("rejeita lances ilegais e preserva a vez", () => {
    const g = new ChessGame();
    expect(g.play({ from: "e2", to: "e5" })).toBeNull();
    expect(g.play({ from: "e7", to: "e5" })).toBeNull(); // peça do adversário
    expect(g.turn).toBe("w");
    play(g, "e2e4");
    expect(g.turn).toBe("b");
  });

  it("roque pequeno e grande", () => {
    const g = new ChessGame("r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1");
    const short = applyMove(g.fen, { from: "e1", to: "g1" });
    expect(short?.san).toBe("O-O");
    expect(parseBoard(short!.fen).find((p) => p.type === "r" && p.color === "w" && p.square === "f1")).toBeTruthy();
    const long = applyMove(g.fen, { from: "e1", to: "c1" });
    expect(long?.san).toBe("O-O-O");
    expect(parseBoard(long!.fen).find((p) => p.type === "r" && p.color === "w" && p.square === "d1")).toBeTruthy();
  });

  it("roque é proibido através de xeque", () => {
    const fen = "4k3/8/8/8/8/5r2/8/R3K2R w KQ - 0 1"; // torre preta ataca f1
    expect(legalTargets(fen).get("e1")).not.toContain("g1");
    expect(legalTargets(fen).get("e1")).toContain("c1");
  });

  it("en passant", () => {
    const g = new ChessGame();
    play(g, "e2e4", "a7a6", "e4e5", "d7d5");
    const ep = g.play({ from: "e5", to: "d6" });
    expect(ep?.san).toBe("exd6");
    expect(ep?.captured).toBe("p");
    expect(parseBoard(g.fen).some((p) => p.square === "d5")).toBe(false);
  });

  it("promoção exige escolha e aceita dama, torre, bispo e cavalo", () => {
    const fen = "8/P6k/8/8/8/8/8/K7 w - - 0 1";
    expect(applyMove(fen, { from: "a7", to: "a8" })).toBeNull();
    for (const p of ["q", "r", "b", "n"] as const) {
      const r = applyMove(fen, { from: "a7", to: "a8", promotion: p });
      expect(r?.promotion).toBe(p);
    }
  });

  it("xeque-mate do louco", () => {
    const g = new ChessGame();
    play(g, "f2f3", "e7e5", "g2g4", "d8h4");
    const o = g.outcome();
    expect(o).toEqual({ result: "0-1", termination: "checkmate", winner: "b" });
    expect(g.play({ from: "a2", to: "a3" })).toBeNull(); // sem lances legais após o mate
  });

  it("afogamento", () => {
    const o = outcomeOfFen("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(o?.termination).toBe("stalemate");
    expect(o?.result).toBe("1/2-1/2");
  });

  it("material insuficiente", () => {
    expect(outcomeOfFen("8/8/8/8/8/8/k7/K1B5 w - - 0 1")?.termination).toBe("insufficient-material");
    expect(outcomeOfFen("8/8/8/8/8/8/k7/K1R5 w - - 0 1")).toBeNull();
    expect(hasMatingMaterial("8/8/8/8/8/8/k7/K1B5 w - - 0 1", "w")).toBe(false);
    expect(hasMatingMaterial("8/8/8/8/8/8/k7/K1R5 w - - 0 1", "w")).toBe(true);
  });

  it("repetição tripla", () => {
    const g = new ChessGame();
    play(g, "g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1");
    expect(g.outcome()).toBeNull();
    play(g, "f6g8");
    expect(g.outcome()?.termination).toBe("threefold-repetition");
  });

  it("regra dos cinquenta lances", () => {
    const g = new ChessGame("4k3/8/8/8/8/8/8/4K2R w - - 99 80");
    expect(g.outcome()).toBeNull();
    play(g, "h1h2");
    expect(g.outcome()?.termination).toBe("fifty-move");
  });

  it("desfazer restaura a posição", () => {
    const g = new ChessGame();
    play(g, "e2e4", "e7e5");
    g.undo();
    g.undo();
    expect(g.fen).toBe(START_FEN);
    expect(g.moves).toHaveLength(0);
  });

  it("linha UCI → SAN e notações", () => {
    expect(uciLineToSan(START_FEN, ["e2e4", "e7e5", "g1f3"])).toEqual(["e4", "e5", "Nf3"]);
    const r = applyMove(START_FEN, { from: "g1", to: "f3" })!;
    expect(formatMove(r, "pt")).toBe("Cf3");
    expect(formatMove(r, "lan")).toBe("Ng1-f3");
    expect(formatMove(r, "figurine")).toContain("f3");
  });

  it("rastreador de peças mantém identidade no roque (animação)", () => {
    const start = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
    const a = trackPieces([], start, 1);
    const castled = applyMove(start, { from: "e1", to: "g1" })!.fen;
    const b = trackPieces(a.pieces, castled, a.nextId);
    const rookBefore = a.pieces.find((p) => p.square === "h1")!;
    expect(b.pieces.find((p) => p.id === rookBefore.id)?.square).toBe("f1");
    expect(b.moved).toBe(2);
  });
});
