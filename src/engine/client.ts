import { turnOf } from "@/core/chess/position";
import { publicAssetPath } from "@/utils/publicPath";
import type { UciOptions } from "./levels";
import { parseBestMove, parseInfo, type InfoLine } from "./uci";

export type EngineStatus = "idle" | "loading" | "ready" | "searching" | "error";

export interface EngineSnapshot {
  status: EngineStatus;
  error: string | null;
  name: string | null;
  backend: "wasm" | "asm" | null;
}

export interface SearchRequest {
  fen: string;
  depth?: number;
  movetime?: number;
  options?: UciOptions;
}

export interface SearchResult {
  bestMove: string | null;
  lines: InfoLine[];
  depth: number;
  cancelled: boolean;
}

export interface SearchHandle {
  promise: Promise<SearchResult>;
  cancel: () => void;
}

interface Job {
  req: SearchRequest;
  onInfo?: (lines: InfoLine[]) => void;
  cancelled: boolean;
  goSent: boolean;
  lines: Map<number, InfoLine>;
  finish: ((best: string | null) => void) | null;
  fail: ((err: Error) => void) | null;
}

type Token = "uciok" | "readyok";
interface Waiter {
  resolve: () => void;
  reject: (e: Error) => void;
}

/**
 * Binários servidos de /public/engine (Stockfish 19 lite, single-thread, GPL-3.0).
 * O WASM é preferido; o asm.js é o último recurso quando WebAssembly não existe
 * ou o carregamento do WASM falha.
 */
const SOURCES = [
  { url: publicAssetPath("/engine/stockfish.js"), backend: "wasm" as const },
  { url: publicAssetPath("/engine/stockfish-asm.js"), backend: "asm" as const },
];

const IDLE_TERMINATE_MS = 120_000;

const EMPTY: SearchResult = { bestMove: null, lines: [], depth: 0, cancelled: true };

/**
 * Gerencia UMA instância do Stockfish em Web Worker. Apenas uma busca roda
 * por vez: iniciar outra cancela a anterior e aguarda o `bestmove` dela.
 */
export class EngineClient {
  private worker: Worker | null = null;
  private snapshot: EngineSnapshot = {
    status: "idle",
    error: null,
    name: null,
    backend: null,
  };
  private listeners = new Set<() => void>();
  private bootPromise: Promise<void> | null = null;
  private waiters: Record<Token, Waiter[]> = { uciok: [], readyok: [] };
  private applied = new Map<string, string | number | boolean>();
  private job: Job | null = null;
  private latest: Promise<SearchResult> | null = null;
  private latestJob: Job | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;

  getSnapshot = (): EngineSnapshot => this.snapshot;

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => {
      this.listeners.delete(l);
    };
  };

  private setSnapshot(patch: Partial<EngineSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((l) => l());
  }

  /** Pré-carrega o motor sem iniciar uma busca. */
  warmUp(): Promise<void> {
    return this.ensureReady();
  }

  search(req: SearchRequest, onInfo?: (lines: InfoLine[]) => void): SearchHandle {
    const job: Job = {
      req,
      onInfo,
      cancelled: false,
      goSent: false,
      lines: new Map(),
      finish: null,
      fail: null,
    };
    const previous = this.latest;
    // Cancela a busca anterior (em andamento ou ainda aguardando).
    if (this.latestJob) this.cancelJob(this.latestJob);
    this.latestJob = job;
    const promise = this.run(job, previous);
    this.latest = promise;
    return { promise, cancel: () => this.cancelJob(job) };
  }

  /** Interrompe a busca atual. */
  stop() {
    if (this.job) this.cancelJob(this.job);
  }

  private cancelJob(job: Job) {
    job.cancelled = true;
    if (job.goSent && this.job === job) this.post("stop");
  }

  private async run(job: Job, previous: Promise<SearchResult> | null): Promise<SearchResult> {
    if (previous) await previous.catch(() => undefined);
    if (job.cancelled) return EMPTY;
    this.clearIdle();
    await this.ensureReady();
    if (job.cancelled) return EMPTY;

    this.setSnapshot({ status: "searching" });
    try {
      await this.applyOptions(job.req.options);
    } catch (e) {
      this.setSnapshot({ status: this.worker ? "ready" : "error" });
      throw e;
    }
    if (job.cancelled) {
      this.setSnapshot({ status: "ready" });
      this.scheduleIdle();
      return EMPTY;
    }

    return new Promise<SearchResult>((resolve, reject) => {
      const done = (best: string | null) => {
        if (this.watchdog) clearTimeout(this.watchdog);
        this.job = null;
        const lines = [...job.lines.values()].sort((a, b) => a.multipv - b.multipv);
        if (this.worker) this.setSnapshot({ status: "ready" });
        this.scheduleIdle();
        resolve({
          bestMove: best,
          lines,
          depth: lines[0]?.depth ?? 0,
          cancelled: job.cancelled,
        });
      };
      job.finish = done;
      job.fail = (err) => {
        if (this.watchdog) clearTimeout(this.watchdog);
        this.job = null;
        reject(err);
      };
      this.job = job;
      job.goSent = true;
      const parts = ["go"];
      if (job.req.depth) parts.push("depth", String(job.req.depth));
      if (job.req.movetime) parts.push("movetime", String(job.req.movetime));
      if (parts.length === 1) parts.push("depth", "12");
      this.post(`position fen ${job.req.fen}`);
      this.post(parts.join(" "));
      const cap = (job.req.movetime ?? 90_000) + 20_000;
      this.watchdog = setTimeout(
        () => this.crash("O Stockfish parou de responder."),
        cap,
      );
    });
  }

  private ensureReady(): Promise<void> {
    if (this.worker && (this.snapshot.status === "ready" || this.snapshot.status === "searching"))
      return Promise.resolve();
    if (this.bootPromise) return this.bootPromise;
    this.setSnapshot({ status: "loading", error: null });
    const sources = typeof WebAssembly === "object" ? SOURCES : [SOURCES[1]];
    this.bootPromise = (async () => {
      let lastError = "Não foi possível carregar o Stockfish.";
      for (const src of sources) {
        try {
          await this.startWorker(src.url);
          this.setSnapshot({ status: "ready", backend: src.backend, error: null });
          return;
        } catch (e) {
          lastError = e instanceof Error ? e.message : lastError;
          this.killWorker();
        }
      }
      this.setSnapshot({ status: "error", error: lastError });
      throw new Error(lastError);
    })().finally(() => {
      this.bootPromise = null;
    });
    return this.bootPromise;
  }

  private startWorker(url: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let booted = false;
      let worker: Worker;
      try {
        worker = new Worker(url);
      } catch (e) {
        reject(e instanceof Error ? e : new Error("Worker indisponível"));
        return;
      }
      this.worker = worker;
      worker.onmessage = (ev: MessageEvent<unknown>) => {
        const text = typeof ev.data === "string" ? ev.data : String(ev.data);
        for (const line of text.split("\n")) {
          const l = line.trim();
          if (l) this.handleLine(l);
        }
      };
      worker.onerror = (ev: ErrorEvent) => {
        const err = new Error(ev.message || "Falha ao carregar o worker do Stockfish.");
        if (!booted) reject(err);
        else this.crash(err.message);
      };
      this.post("uci");
      this.waitFor("uciok", 30_000)
        .then(() => {
          this.post("isready");
          return this.waitFor("readyok", 20_000);
        })
        .then(() => {
          booted = true;
          resolve();
        })
        .catch(reject);
    });
  }

  private waitFor(token: Token, ms: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Tempo esgotado aguardando o Stockfish (${token}).`));
      }, ms);
      this.waiters[token].push({
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
    });
  }

  private flush(token: Token) {
    const list = this.waiters[token];
    this.waiters[token] = [];
    list.forEach((w) => w.resolve());
  }

  private handleLine(line: string) {
    if (line === "uciok") return this.flush("uciok");
    if (line === "readyok") return this.flush("readyok");
    if (line.startsWith("id name ")) {
      this.setSnapshot({ name: line.slice(8) });
      return;
    }
    const job = this.job;
    if (!job) return;
    if (line.startsWith("info ")) {
      const info = parseInfo(line, turnOf(job.req.fen));
      if (info && info.pv.length > 0) {
        job.lines.set(info.multipv, info);
        job.onInfo?.([...job.lines.values()].sort((a, b) => a.multipv - b.multipv));
      }
      return;
    }
    const best = parseBestMove(line);
    if (best) job.finish?.(best.best);
  }

  private async applyOptions(options?: UciOptions) {
    if (!options) return;
    let changed = false;
    for (const [name, value] of Object.entries(options)) {
      if (this.applied.get(name) === value) continue;
      this.post(`setoption name ${name} value ${value}`);
      this.applied.set(name, value);
      changed = true;
    }
    if (changed) {
      this.post("isready");
      await this.waitFor("readyok", 15_000);
    }
  }

  private post(cmd: string) {
    this.worker?.postMessage(cmd);
  }

  private crash(message: string) {
    const job = this.job;
    this.killWorker();
    this.setSnapshot({ status: "error", error: message });
    job?.fail?.(new Error(message));
  }

  private killWorker() {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    this.applied.clear();
    const err = new Error("Motor encerrado.");
    (["uciok", "readyok"] as Token[]).forEach((t) => {
      const list = this.waiters[t];
      this.waiters[t] = [];
      list.forEach((w) => w.reject(err));
    });
  }

  private scheduleIdle() {
    this.clearIdle();
    this.idleTimer = setTimeout(() => {
      if (!this.job && this.snapshot.status === "ready") this.terminate();
    }, IDLE_TERMINATE_MS);
  }

  private clearIdle() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  /** Encerra o worker e libera a memória. Uma nova busca o recria. */
  terminate() {
    this.clearIdle();
    if (this.watchdog) clearTimeout(this.watchdog);
    const job = this.job;
    this.job = null;
    if (job) {
      job.cancelled = true;
      job.finish?.(null);
    }
    this.killWorker();
    this.setSnapshot({ status: "idle", error: null });
  }

  /** Limpa o estado de erro para permitir nova tentativa. */
  reset() {
    this.terminate();
  }
}

export const engine = new EngineClient();
