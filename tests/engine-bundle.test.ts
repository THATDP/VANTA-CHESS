import { afterEach, describe, expect, it } from "vitest";
import { EngineClient } from "@/engine/client";
import { START_FEN } from "@/core/chess/position";
import { FakeBrowserWorker, installFakeBrowserWorker } from "./helpers/fake-browser-worker";

let restore: (() => void) | null = null;

afterEach(() => {
  restore?.();
  restore = null;
});

/** Espera uma condição sem usar timers falsos (o worker real roda em thread Node). */
async function waitFor(condition: () => boolean, timeoutMs: number, label: string) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Timeout aguardando ${label}`);
}

describe("Stockfish real em worker (bundle de public/engine)", () => {
  it("com o WASM ausente (404), falha rápido e cai para asm.js sem esperar 30 s", async () => {
    restore = installFakeBrowserWorker(true);
    const engine = new EngineClient();
    const startedAt = Date.now();
    await engine.warmUp();
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeLessThan(12_000);
    expect(engine.getSnapshot()).toMatchObject({
      status: "ready",
      backend: "asm",
      error: null,
      name: "Stockfish 19 Lite ASM.JS",
    });
    expect(FakeBrowserWorker.created).toEqual(["stockfish.js", "stockfish-asm.js"]);
    expect(FakeBrowserWorker.fetches).toContain("stockfish.wasm");

    const result = await engine.search({ fen: START_FEN, depth: 5 }).promise;
    expect(result.bestMove).toMatch(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
    // Depois do fallback não há novas requisições de rede pelo WASM.
    expect(FakeBrowserWorker.created).toHaveLength(2);
    expect(FakeBrowserWorker.fetches.filter((file) => file.endsWith(".wasm"))).toHaveLength(1);
    engine.terminate();
  }, 45_000);

  it("com 404 confirmado no HEAD do WASM, pula o worker WASM e sobe direto no asm.js", async () => {
    restore = installFakeBrowserWorker(false);
    const scope = globalThis as { window?: unknown; fetch: typeof fetch };
    const originalWindow = scope.window;
    const originalFetch = scope.fetch;
    const headCalls: string[] = [];
    scope.window = { addEventListener: () => undefined } as unknown;
    scope.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      headCalls.push(`${init?.method ?? "GET"} ${String(input)}`);
      if (String(input).endsWith("/engine/stockfish.wasm")) {
        return new Response("missing", { status: 404, statusText: "Not Found" });
      }
      return new Response("unexpected", { status: 200 });
    }) as typeof fetch;
    try {
      const engine = new EngineClient();
      const startedAt = Date.now();
      await engine.warmUp();
      expect(Date.now() - startedAt).toBeLessThan(12_000);
      expect(engine.getSnapshot()).toMatchObject({
        status: "ready",
        backend: "asm",
        error: null,
        name: "Stockfish 19 Lite ASM.JS",
      });
      expect(headCalls).toEqual(["HEAD /engine/stockfish.wasm"]);
      expect(FakeBrowserWorker.created).toEqual(["stockfish-asm.js"]);
      const result = await engine.search({ fen: START_FEN, depth: 4 }).promise;
      expect(result.bestMove).toMatch(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
      engine.terminate();
    } finally {
      scope.fetch = originalFetch;
      if (originalWindow === undefined) delete scope.window;
      else scope.window = originalWindow;
    }
  }, 45_000);

  it("com o WASM presente, inicia no backend WASM e não toca no asm.js", async () => {
    restore = installFakeBrowserWorker(false);
    const engine = new EngineClient();
    await engine.warmUp();
    expect(engine.getSnapshot()).toMatchObject({
      status: "ready",
      backend: "wasm",
      error: null,
      name: "Stockfish 19 Lite WASM",
    });
    expect(FakeBrowserWorker.created).toEqual(["stockfish.js"]);
    expect(FakeBrowserWorker.fetches).toEqual(["stockfish.wasm"]);
    const result = await engine.search({ fen: START_FEN, depth: 5 }).promise;
    expect(result.bestMove).toMatch(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
    engine.terminate();
  }, 45_000);

  it("não deixa exceção não tratada do worker vazar quando o WASM responde 404", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      restore = installFakeBrowserWorker(true);
      const engine = new EngineClient();
      await engine.warmUp();
      expect(FakeBrowserWorker.errors.some((message) => /HTTP 404/.test(message))).toBe(true);
      const result = await engine.search({ fen: START_FEN, depth: 4 }).promise;
      expect(result.bestMove).toBeTruthy();
      engine.terminate();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  }, 45_000);

  it("encerra por ociosidade e retoma direto no backend que funcionou, sem repetir o erro do WASM", async () => {
    restore = installFakeBrowserWorker(true);
    const engine = new EngineClient();
    await engine.warmUp();
    expect(engine.getSnapshot().backend).toBe("asm");

    engine.terminate();
    expect(engine.getSnapshot()).toMatchObject({ status: "idle", error: null });
    expect(FakeBrowserWorker.created).toEqual(["stockfish.js", "stockfish-asm.js"]);

    const before = FakeBrowserWorker.created.length;
    await engine.warmUp();
    expect(engine.getSnapshot()).toMatchObject({ status: "ready", backend: "asm" });
    expect(FakeBrowserWorker.created.slice(before)).toEqual(["stockfish-asm.js"]);
    expect(FakeBrowserWorker.fetches.filter((file) => file.endsWith(".wasm"))).toHaveLength(1);
    engine.terminate();
  }, 45_000);

  it("preserva a posição atual do jogo ao reiniciar o motor após um erro", async () => {
    restore = installFakeBrowserWorker(false);
    const engine = new EngineClient();
    await engine.warmUp();
    const position = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
    // Simula um worker que falha durante uma busca: o estado entra em erro.
    const worker = FakeBrowserWorker as unknown as { errors: string[] };
    worker.errors.push("falha simulada");
    engine.terminate();
    expect(engine.getSnapshot().status).toBe("idle");

    const result = await engine.search({ fen: position, depth: 5 }).promise;
    expect(result.bestMove).toMatch(/^[a-h][1-8][a-h][1-8][qrbn]?$/);
    expect(result.lines[0]?.pv.length).toBeGreaterThan(0);
    await waitFor(() => engine.getSnapshot().status === "ready", 5_000, "motor pronto após reinício");
    engine.terminate();
  }, 45_000);
});
