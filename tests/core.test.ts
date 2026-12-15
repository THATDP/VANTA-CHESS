import { afterEach, describe, expect, it, vi } from "vitest";
import { addMove, createTree, mainline, treeFromMoves, treeToPgn, ROOT } from "@/analysis/tree";
import { buildPgn, parsePgn } from "@/core/chess/pgn";
import { START_FEN } from "@/core/chess/position";
import { LocalGameController } from "@/core/controller/localController";
import type { GameConfig } from "@/core/controller/types";
import { judgeMove, winPercent, formatScore } from "@/engine/eval";
import { parseBestMove, parseInfo } from "@/engine/uci";
import { mergeSettings } from "@/settings/store";
import { DEFAULT_SETTINGS } from "@/settings/defaults";

const config = (over: Partial<GameConfig> = {}): GameConfig => ({
  mode: "local",
  playerColor: "w",
  engineLevel: 4,
  timeControl: { initialSec: 0, incrementSec: 0 },
  allowUndo: true,
  startFen: START_FEN,
  whiteName: "A",
  blackName: "B",
  ...over,
});

describe("controlador local", () => {
  afterEach(() => vi.useRealTimers());

  it("alterna os jogadores e bloqueia lance fora de vez", () => {
    const c = new LocalGameController(config());
    expect(c.submitMove({ from: "e2", to: "e4" }, "w").ok).toBe(true);
    const r = c.submitMove({ from: "d2", to: "d4" }, "w");
    expect(r).toEqual({ ok: false, reason: "not-your-turn" });
    expect(c.submitMove({ from: "e7", to: "e5" }, "b").ok).toBe(true);
    expect(c.getState().turn).toBe("w");
  });

  it("encerra por mate e impede novos lances", () => {
    const c = new LocalGameController(config());
    for (const [f, t] of [["f2", "f3"], ["e7", "e5"], ["g2", "g4"], ["d8", "h4"]]) c.submitMove({ from: f, to: t });
    const s = c.getState();
    expect(s.status).toBe("over");
    expect(s.outcome?.termination).toBe("checkmate");
    expect(c.submitMove({ from: "a2", to: "a3" })).toEqual({ ok: false, reason: "game-over" });
  });

  it("abandono e desfazer", () => {
    const c = new LocalGameController(config());
    c.submitMove({ from: "e2", to: "e4" });
    c.submitMove({ from: "e7", to: "e5" });
    expect(c.undo(2)).toBe(true);
    expect(c.getState().fen).toBe(START_FEN);
    c.resign("w");
    expect(c.getState().outcome).toEqual({ result: "0-1", termination: "resignation", winner: "b" });
    expect(c.undo(1)).toBe(false);
  });

  it("relógio: tempo esgotado e incremento", () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const c = new LocalGameController(config({ timeControl: { initialSec: 10, incrementSec: 2 } }));
    c.submitMove({ from: "e2", to: "e4" });
    c.submitMove({ from: "e7", to: "e5" }); // relógio das brancas começa
    expect(c.getState().clock?.running).toBe("w");
    vi.advanceTimersByTime(4000);
    c.submitMove({ from: "g1", to: "f3" });
    expect(c.getState().clock?.w).toBe(10_000 - 4000 + 2000);
    vi.advanceTimersByTime(20_000); // pretas estouram
    const s = c.getState();
    expect(s.outcome).toEqual({ result: "1-0", termination: "timeout", winner: "w" });
    c.dispose();
  });

  it("serializa e restaura a partida", () => {
    const c = new LocalGameController(config());
    c.submitMove({ from: "e2", to: "e4" });
    const copy = new LocalGameController(c.config, c.serialize());
    expect(copy.getState().fen).toBe(c.getState().fen);
    expect(copy.id).toBe(c.id);
  });
});

describe("PGN e árvore de variantes", () => {
  it("gera e lê PGN (ida e volta)", () => {
    const pgn = buildPgn({ headers: { Event: "T", White: "A", Black: "B" }, startFen: START_FEN, sans: ["e4", "e5", "Nf3"], result: "*" });
    expect(pgn).toContain("1. e4 e5 2. Nf3 *");
    const [g] = parsePgn(pgn);
    expect(g.moves.map((m) => m.san)).toEqual(["e4", "e5", "Nf3"]);
    expect(g.headers.White).toBe("A");
  });

  it("lê vários jogos e ignora comentários", () => {
    const text = `[Event "A"]\n\n1. e4 {bom} e5 1-0\n\n[Event "B"]\n\n1. d4 d5 1/2-1/2\n`;
    const games = parsePgn(text);
    expect(games).toHaveLength(2);
    expect(games[0].result).toBe("1-0");
    expect(games[1].moves).toHaveLength(2);
  });

  it("PGN inválido não quebra", () => {
    expect(parsePgn("isto não é pgn")).toEqual([]);
  });

  it("posição inicial personalizada via FEN", () => {
    const fen = "4k3/8/8/8/8/8/4P3/4K3 b - - 0 7";
    const pgn = buildPgn({ headers: {}, startFen: fen, sans: ["Kd7", "e4"], result: "*" });
    expect(pgn).toContain('[FEN "' + fen + '"]');
    expect(pgn).toContain("7... Kd7 8. e4");
  });

  it("árvore com variantes exporta RAV e preserva a linha principal", () => {
    let t = createTree();
    let r = addMove(t, ROOT, { from: "e2", to: "e4" })!;
    t = r.tree;
    const e4 = r.id;
    r = addMove(t, e4, { from: "e7", to: "e5" })!;
    t = r.tree;
    // variante: 1... c5
    const v = addMove(t, e4, { from: "c7", to: "c5" })!;
    t = v.tree;
    expect(mainline(t).length).toBe(3);
    const pgn = treeToPgn(t, { Event: "x" }, "*");
    expect(pgn).toContain("1. e4 e5 (1... c5) *");
    expect(treeFromMoves(START_FEN, parsePgn(pgn)[0]?.moves ?? []).nextId).toBe(3);
  });
});

describe("motor: parser UCI e classificação", () => {
  it("converte a pontuação para o ponto de vista das brancas", () => {
    const line = "info depth 12 seldepth 18 multipv 1 score cp 45 nodes 1000 nps 500000 time 2 pv e7e5 g1f3";
    expect(parseInfo(line, "w")?.score).toEqual({ type: "cp", value: 45 });
    expect(parseInfo(line, "b")?.score).toEqual({ type: "cp", value: -45 });
    const mate = parseInfo("info depth 5 multipv 2 score mate 3 pv d8h4", "b");
    expect(mate?.score).toEqual({ type: "mate", value: -3 });
    expect(mate?.multipv).toBe(2);
    expect(parseInfo("info string NNUE enabled", "w")).toBeNull();
    expect(parseBestMove("bestmove e2e4 ponder e7e5")?.best).toBe("e2e4");
    expect(parseBestMove("bestmove (none)")?.best).toBeNull();
  });

  it("formata avaliação e classifica lances", () => {
    expect(formatScore({ type: "cp", value: 35 })).toBe("+0.35");
    expect(formatScore({ type: "cp", value: -120 }, "centipawns")).toBe("−120");
    expect(formatScore({ type: "mate", value: -2 })).toBe("-M2");
    expect(winPercent({ type: "cp", value: 0 })).toBeCloseTo(50);
    expect(winPercent({ type: "mate", value: 1 })).toBe(100);
    const blunder = judgeMove({ type: "cp", value: 300 }, { type: "cp", value: -300 }, "w", "a2a3", "d1h5");
    expect(blunder.quality).toBe("blunder");
    expect(judgeMove({ type: "cp", value: 20 }, { type: "cp", value: 15 }, "w", "e2e4", "e2e4").quality).toBe("best");
    // perspectiva das pretas
    expect(judgeMove({ type: "cp", value: -50 }, { type: "cp", value: 250 }, "b", "x", "y").quality).toBe("blunder");
  });
});

describe("configurações", () => {
  it("mescla ignorando chaves desconhecidas e tipos errados", () => {
    const merged = mergeSettings(DEFAULT_SETTINGS, {
      appearance: { theme: "light", uiScale: "grande", accent: "#fff", hack: 1 },
      audio: { volume: 10 },
      nope: {},
    });
    expect(merged.appearance.theme).toBe("light");
    expect(merged.appearance.uiScale).toBe(100);
    expect(merged.appearance.accent).toBe("#fff");
    expect(merged.audio.volume).toBe(10);
    expect(merged.audio.enabled).toBe(true);
    expect("hack" in merged.appearance).toBe(false);
  });
});
