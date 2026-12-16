import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineClient } from "@/engine/client";
import { START_FEN } from "@/core/chess/position";

type Mode = "ok" | "error" | "silent" | "stuck-search";

interface ScriptedOptions {
  errorDelay?: number;
  replyDelay?: number;
  searchDelay?: number;
  bestmove?: string;
}

class ScriptedWorker {
  static instances: ScriptedWorker[] = [];
  static modes: Record<string, Mode> = {};
  static options: Record<string, ScriptedOptions> = {};

  static reset(modes: Record<string, Mode>, options: ScriptedOptions = {}) {
    ScriptedWorker.instances = [];
    ScriptedWorker.modes = modes;
    ScriptedWorker.options = Object.fromEntries(Object.keys(modes).map((file) => [file, options]));
  }

  static get urls() {
    return ScriptedWorker.instances.map((worker) => worker.url.split("/").pop() ?? worker.url);
  }

  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message?: string; preventDefault?: () => void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  posts: string[] = [];
  readonly url: string;
  readonly filename: string;
  private readonly mode: Mode;
  private readonly options: ScriptedOptions;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private searching = false;

  constructor(url: string) {
    this.url = url;
    this.filename = url.split("/").pop() ?? "";
    this.mode = ScriptedWorker.modes[this.filename] ?? "ok";
    this.options = ScriptedWorker.options[this.filename] ?? {};
    ScriptedWorker.instances.push(this);
    if (this.mode === "error") {
      this.later(() => {
        if (!this.terminated) this.onerror?.({ message: "Error: HTTP 404: Not Found", preventDefault: () => undefined });
      }, this.options.errorDelay ?? 5);
    }
  }

  private later(fn: () => void, ms: number) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      if (!this.terminated) fn();
    }, ms);
    this.timers.add(timer);
  }

  private emit(line: string) {
    if (!this.terminated) this.onmessage?.({ data: line });
  }

  postMessage(data: unknown) {
    const command = String(data);
    this.posts.push(command);
    // Um bundle que falha ao carregar (ex.: WASM 404) não responde a `uci`.
    if (this.mode === "silent" || this.mode === "error") return;
    const delay = this.options.replyDelay ?? 2;
    if (command === "uci") {
      this.later(() => this.emit("id name Stockfish 19 Lite Test\nuciok"), delay);
      return;
    }
    if (command === "isready") {
      if (this.mode === "stuck-search" && this.searching) return;
      this.later(() => this.emit("readyok"), delay);
      return;
    }
    if (command.startsWith("go")) {
      this.searching = true;
      if (this.mode === "stuck-search") return;
      const best = this.options.bestmove ?? "e2e4";
      this.later(() => {
        this.searching = false;
        this.emit(`info depth 2 seldepth 2 multipv 1 score cp 15 pv ${best}`);
        this.emit(`bestmove ${best}`);
      }, this.options.searchDelay ?? delay);
      return;
    }
    if (command === "stop") {
      if (this.searching) {
        this.searching = false;
        this.emit("bestmove e2e4");
      }
    }
  }

  /**
   * Não chama clearTimeout: os timers do worker simulado são descartados
   * apenas por `if (!this.terminated)`. O agendamento de ociosidade do
   * EngineClient (um timer real do Vitest) permanece visível ao relógio.
   */
  terminate() {
    this.terminated = true;
    this.timers.clear();
  }
}

function installWorker() {
  (globalThis as { Worker?: unknown }).Worker = ScriptedWorker;
}

const engineFiles = {
  wasm: "stockfish.js",
  asm: "stockfish-asm.js",
};

function postCount(worker: ScriptedWorker, prefix: string) {
  return worker.posts.filter((command) => command.startsWith(prefix)).length;
}

beforeEach(() => {
  (globalThis as { Worker?: unknown }).Worker = ScriptedWorker;
});

afterEach(() => {
  vi.useRealTimers();
});

describe("EngineClient lifecycle", () => {
  it("trata erro 404 do worker como falha imediata e cai para asm.js sem esperar o timeout de 30 s", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "error", [engineFiles.asm]: "ok" }, { replyDelay: 2, searchDelay: 2 });
    const engine = new EngineClient();
    const warm = engine.warmUp();
    const settled = warm.then(() => "ok", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(40);
    expect(await settled).toBe("ok");
    expect(engine.getSnapshot()).toMatchObject({
      status: "ready",
      backend: "asm",
      error: null,
      name: "Stockfish 19 Lite Test",
    });
    expect(ScriptedWorker.urls).toEqual([engineFiles.wasm, engineFiles.asm]);
    expect(ScriptedWorker.instances[0].terminated).toBe(true);
    // Apenas o timer de ociosidade pendente (os timeouts do handshake foram cancelados).
    expect(vi.getTimerCount()).toBe(1);
    const search = engine.search({ fen: START_FEN, depth: 4 });
    const result = search.promise.then((r) => r.bestMove);
    await vi.advanceTimersByTimeAsync(10);
    expect(await result).toBe("e2e4");
    expect(vi.getTimerCount()).toBeGreaterThan(0); // timer de ociosidade após a busca
    engine.terminate();
  });

  it("mantém cache negativo: depois de encerrar por ociosidade, acorda direto no asm.js sem nova tentativa de WASM", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "error", [engineFiles.asm]: "ok" }, { replyDelay: 2, searchDelay: 5 });
    const engine = new EngineClient();
    const warm = engine.warmUp().then(() => "ok");
    await vi.advanceTimersByTimeAsync(40);
    expect(await warm).toBe("ok");
    expect(engine.getSnapshot().backend).toBe("asm");
    expect(ScriptedWorker.instances).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(120_000);
    expect(engine.getSnapshot().status).toBe("idle");
    expect(ScriptedWorker.instances.every((worker) => worker.terminated)).toBe(true);

    ScriptedWorker.modes = { [engineFiles.wasm]: "ok", [engineFiles.asm]: "ok" };
    const search = engine.search({ fen: START_FEN, depth: 4 });
    const result = search.promise.then((r) => r.bestMove);
    await vi.advanceTimersByTimeAsync(40);
    expect(await result).toBe("e2e4");
    expect(ScriptedWorker.urls).toEqual([engineFiles.wasm, engineFiles.asm, engineFiles.asm]);
    engine.terminate();
  });

  it("não repete indefinidamente quando todos os binários falham; reset() permite nova tentativa explícita", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "error", [engineFiles.asm]: "error" }, { replyDelay: 2 });
    const engine = new EngineClient();
    const first = engine.warmUp().then(() => "ok", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(40);
    expect(await first).toMatch(/HTTP 404/);
    expect(engine.getSnapshot()).toMatchObject({ status: "error" });
    expect(engine.getSnapshot().error).toMatch(/HTTP 404/);
    expect(ScriptedWorker.instances).toHaveLength(2);

    const second = engine.warmUp().then(() => "ok", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(500);
    expect(await second).toMatch(/HTTP 404/);
    expect(ScriptedWorker.instances).toHaveLength(2);
    expect(engine.getSnapshot().status).toBe("error");

    ScriptedWorker.modes = { [engineFiles.wasm]: "ok", [engineFiles.asm]: "ok" };
    engine.reset();
    expect(engine.getSnapshot()).toMatchObject({ status: "idle", error: null });
    const retried = engine.warmUp().then(() => "ok");
    await vi.advanceTimersByTimeAsync(40);
    expect(await retried).toBe("ok");
    expect(engine.getSnapshot()).toMatchObject({ status: "ready", backend: "wasm" });
    expect(ScriptedWorker.instances).toHaveLength(3);
    engine.terminate();
  });

  it("detecta worker que nunca responde ao handshake e termina em estado de erro", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "silent", [engineFiles.asm]: "silent" }, { replyDelay: 2 });
    const engine = new EngineClient();
    const warm = engine.warmUp().then(() => "ok", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(engine.getSnapshot().status).toBe("loading");
    await vi.advanceTimersByTimeAsync(30_200);
    expect(await warm).toMatch(/Tempo esgotado/);
    expect(engine.getSnapshot().status).toBe("error");
    expect(ScriptedWorker.instances).toHaveLength(2);
    expect(ScriptedWorker.instances.every((worker) => worker.terminated)).toBe(true);
    engine.terminate();
  });

  it("watchdog encerra busca travada, mantém a posição e permite reiniciar com nova busca", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "stuck-search", [engineFiles.asm]: "ok" }, { replyDelay: 2, searchDelay: 2 });
    const engine = new EngineClient();
    const warm = engine.warmUp().then(() => "ok");
    await vi.advanceTimersByTimeAsync(40);
    expect(await warm).toBe("ok");
    const first = ScriptedWorker.instances[0];
    expect(first.terminated).toBe(false);

    const fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
    const handle = engine.search({ fen, movetime: 100 });
    const rejected = handle.promise.then((r) => r, (e: Error) => e);
    await vi.advanceTimersByTimeAsync(20);
    expect(engine.getSnapshot().status).toBe("searching");
    expect(postCount(first, `position fen ${fen}`)).toBe(1);
    await vi.advanceTimersByTimeAsync(20_100);
    const error = await rejected;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/parou de responder/);
    expect(engine.getSnapshot()).toMatchObject({ status: "error" });
    expect(first.terminated).toBe(true);

    ScriptedWorker.modes = { [engineFiles.wasm]: "ok", [engineFiles.asm]: "ok" };
    engine.reset();
    const retry = engine.search({ fen, movetime: 100 });
    const result = retry.promise.then((r) => r);
    await vi.advanceTimersByTimeAsync(40);
    const out = await result;
    expect(out.bestMove).toBe("e2e4");
    const restarted = ScriptedWorker.instances[ScriptedWorker.instances.length - 1];
    expect(restarted).not.toBe(first);
    expect(restarted.posts).toContain(`position fen ${fen}`);
    engine.terminate();
  });

  it("deduplica inicializações concorrentes e cancela a busca anterior sem criar workers extras", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "ok", [engineFiles.asm]: "ok" }, { replyDelay: 2, searchDelay: 40 });
    const engine = new EngineClient();
    const warms = Promise.all([engine.warmUp(), engine.warmUp(), engine.warmUp()]);
    await vi.advanceTimersByTimeAsync(30);
    await warms;
    expect(ScriptedWorker.instances).toHaveLength(1);

    const first = engine.search({ fen: START_FEN, depth: 4 });
    const firstResult = first.promise;
    await vi.advanceTimersByTimeAsync(15);
    const second = engine.search({ fen: START_FEN, depth: 4 });
    await vi.advanceTimersByTimeAsync(120);
    expect((await firstResult).cancelled).toBe(true);
    expect((await second.promise).bestMove).toBe("e2e4");
    expect(ScriptedWorker.instances).toHaveLength(1);
    expect(postCount(ScriptedWorker.instances[0], "uci")).toBe(1);
    engine.terminate();
  });

  it("encerrar durante o carregamento cancela sem erro e o próximo warmUp inicia um único worker novo", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "silent", [engineFiles.asm]: "silent" }, { replyDelay: 2 });
    const engine = new EngineClient();
    const warm = engine.warmUp().then(() => "ok", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(10);
    expect(engine.getSnapshot().status).toBe("loading");
    engine.terminate();
    expect(await warm).toBe("Motor encerrado.");
    expect(engine.getSnapshot()).toMatchObject({ status: "idle", error: null });
    expect(ScriptedWorker.instances.every((worker) => worker.terminated)).toBe(true);

    ScriptedWorker.modes = { [engineFiles.wasm]: "ok", [engineFiles.asm]: "ok" };
    const before = ScriptedWorker.instances.length;
    const next = engine.warmUp().then(() => "ok");
    await vi.advanceTimersByTimeAsync(40);
    expect(await next).toBe("ok");
    expect(ScriptedWorker.instances).toHaveLength(before + 1);
    expect(engine.getSnapshot()).toMatchObject({ status: "ready", backend: "wasm" });
    engine.terminate();
  });

  it("encerrar durante uma busca não rejeita nem deixa o estado preso em 'searching'", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "ok", [engineFiles.asm]: "ok" }, { replyDelay: 2, searchDelay: 2 });
    const engine = new EngineClient();
    const warm = engine.warmUp().then(() => "ok");
    await vi.advanceTimersByTimeAsync(30);
    expect(await warm).toBe("ok");
    engine.terminate();
    ScriptedWorker.reset({ [engineFiles.wasm]: "stuck-search", [engineFiles.asm]: "ok" }, { replyDelay: 2 });
    const ready = engine.warmUp().then(() => "ok");
    await vi.advanceTimersByTimeAsync(30);
    expect(await ready).toBe("ok");
    const handle = engine.search({ fen: START_FEN, movetime: 100 });
    const result = handle.promise.then((r) => r);
    await vi.advanceTimersByTimeAsync(20);
    expect(engine.getSnapshot().status).toBe("searching");
    engine.terminate();
    expect((await result).cancelled).toBe(true);
    expect(engine.getSnapshot()).toMatchObject({ status: "idle", error: null });
  });

  it("ao retomar a aba, sonda o worker durante a busca e encerra um worker congelado", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "stuck-search", [engineFiles.asm]: "ok" }, { replyDelay: 2 });
    const listeners: { visibility?: () => void } = {};
    const documentStub = {
      visibilityState: "hidden" as DocumentVisibilityState,
      addEventListener: (type: string, listener: () => void) => {
        if (type === "visibilitychange") listeners.visibility = listener;
      },
    };
    const originalDocument = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = documentStub;
    try {
      const engine = new EngineClient();
      const ready = engine.warmUp().then(() => "ok");
      await vi.advanceTimersByTimeAsync(20);
      expect(await ready).toBe("ok");
      const worker = ScriptedWorker.instances[0];
      worker.posts.length = 0;

      const handle = engine.search({ fen: START_FEN, movetime: 60_000 });
      const rejected = handle.promise.then((r) => r, (e: Error) => e);
      await vi.advanceTimersByTimeAsync(20);
      expect(engine.getSnapshot().status).toBe("searching");
      worker.posts.length = 0;

      // Enquanto a aba está oculta nada é sondado.
      listeners.visibility?.();
      await vi.advanceTimersByTimeAsync(10);
      expect(postCount(worker, "isready")).toBe(0);
      expect(worker.terminated).toBe(false);

      documentStub.visibilityState = "visible";
      listeners.visibility?.();
      await vi.advanceTimersByTimeAsync(5_100);
      const error = await rejected;
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/retomar a aba/);
      expect(engine.getSnapshot().status).toBe("error");
      expect(worker.terminated).toBe(true);
      engine.terminate();
    } finally {
      (globalThis as { document?: unknown }).document = originalDocument;
    }
  });

  it("erro do worker durante uma busca falha a busca e entra em estado de erro", async () => {
    vi.useFakeTimers();
    installWorker();
    ScriptedWorker.reset({ [engineFiles.wasm]: "ok", [engineFiles.asm]: "ok" }, { replyDelay: 2, searchDelay: 60_000 });
    const engine = new EngineClient();
    const ready = engine.warmUp().then(() => "ok");
    await vi.advanceTimersByTimeAsync(20);
    expect(await ready).toBe("ok");
    const worker = ScriptedWorker.instances[0];
    const search = engine.search({ fen: START_FEN, movetime: 5_000 });
    const rejected = search.promise.then((r) => r, (e: Error) => e);
    await vi.advanceTimersByTimeAsync(20);
    expect(worker.onerror).toBeTypeOf("function");
    worker.onerror?.({ message: "OOM no worker", preventDefault: () => undefined });
    const error = await rejected;
    expect((error as Error).message).toBe("OOM no worker");
    expect(engine.getSnapshot()).toMatchObject({ status: "error", error: "OOM no worker" });
    expect(worker.terminated).toBe(true);
    engine.terminate();
  });
});
