import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { attempt, band, bands, moveUci, puzzles, startPuzzle } from "@/features/training/engine";

describe("problemas Lichess", () => {
  it("distribui problemas reais nas quatro faixas", () => {
    expect(puzzles).toHaveLength(99);
    for (let i = 0; i < bands.length; i++) expect(puzzles.filter(p => band(p.rating) === i).length).toBeGreaterThan(0);
  });
  it("aplica o lance inicial e percorre todas as soluções legais", () => {
    for (const p of puzzles) {
      const line = p.moves.split(" ");
      const raw = new Chess(p.fen); moveUci(raw, line[0]);
      expect(startPuzzle(p).fen()).toBe(raw.fen());
      let fen = raw.fen(); let index = 1;
      while (index < line.length) {
        const u = line[index];
        const result = attempt(p, fen, index, { from: u.slice(0,2), to: u.slice(2,4), ...(u[4] ? { promotion: u[4] as "q" | "r" | "b" | "n" } : {}) });
        expect(["continue", "solved"], p.id).toContain(result.kind);
        if (result.kind === "wrong" || result.kind === "illegal") throw Error(p.id);
        fen = result.fen; index = result.index;
        if (result.kind === "solved") break;
      }
      expect(index, p.id).toBe(line.length);
    }
  });
  it("aceita mate imediato alternativo comprovado pelas regras", () => {
    const fen = "7k/5Q2/6K1/8/8/8/8/8 w - - 0 1";
    const fixture = { ...puzzles[0], moves: "a1a2 f7e8" };
    expect(attempt(fixture, fen, 1, {from:"f7",to:"g7"}).kind).toBe("solved");
    expect(attempt(fixture, fen, 1, {from:"f7",to:"f6"}).kind).toBe("wrong");
  });
  it("rejeita lance ilegal", () => expect(attempt(puzzles[0], startPuzzle(puzzles[0]).fen(), 1, {from:"a1",to:"a8"}).kind).toBe("illegal"));
});
