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

interface EngineSource {
  readonly url: string;
  readonly backend: "wasm" | "asm";
  /** Arquivo que o bundle busca por conta própria dentro do Worker (WASM). */
  readonly sidecar?: string;
}

/**
 * Binários servidos de /public/engine (Stockfish 19 lite, single-thread, GPL-3.0).
 * O WASM é preferido; o asm.js é o último recurso quando WebAssembly não existe
 * ou o carregamento do WASM falha.
 */
const SOURCES: readonly EngineSource[] = [
  { url: publicAssetPath("/engine/stockfish.js"), backend: "wasm", sidecar: publicAssetPath("/engine/stockfish.wasm") },
  { url: publicAssetPath("/engine/stockfish-asm.js"), backend: "asm" },
];

const IDLE_TERMINATE_MS = 120_000;
const UCI_READY_TIMEOUT_MS = 30_000;
const READYOK_TIMEOUT_MS = 20_000;
const SEARCH_READY_TIMEOUT_MS = 8_000;
const STOP_GRACE_MS = 5_000;
const RESUME_PROBE_TIMEOUT_MS = 5_000;
const SEARCH_STALL_GRACE_MS = 20_000;
const DEFAULT_SEARCH_MOVETIME_MS = 90_000;
const CANCELLED_MESSAGE = "Motor encerrado.";

function isCancelled(e: unknown): boolean {
  return e instanceof Error && e.message === CANCELLED_MESSAGE;
}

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
  private bootGeneration = 0;
  /** Fontes que já falharam nesta sessão; `reset()` limpa para permitir nova tentativa explícita. */
  private unavailable = new Map<EngineSource["backend"], string>();
  private waiters: Record<Token, Waiter[]> = { uciok: [], readyok: [] };
  private applied = new Map<string, string | number | boolean>();
  private job: Job | null = null;
  private jobStartedAt: number | null = null;
  private latest: Promise<SearchResult> | null = null;
  private latestJob: Job | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private watchdog: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.onResume);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pageshow", this.onResume);
    }
  }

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

  /**
   * Ao retomar uma aba suspensa, o timer de watchdog pode ter sido adiado
   * pelo navegador. Verifica se a busca ainda está dentro do prazo e se o
   * worker responde a um `isready`; um worker congelado é encerrado em vez
   * de deixar o jogo preso em "pensando".
   */
  private onResume = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (!this.worker || this.snapshot.status !== "searching" || !this.job) return;
    const job = this.job;
    const cap = (job.req.movetime ?? DEFAULT_SEARCH_MOVETIME_MS) + SEARCH_STALL_GRACE_MS;
    if (this.jobStartedAt !== null && Date.now() - this.jobStartedAt > cap) {
      this.crash("O Stockfish parou de responder.", this.worker);
      return;
    }
    this.post("isready");
    this.waitFor("readyok", RESUME_PROBE_TIMEOUT_MS).catch(() => {
      if (this.job === job && this.worker) {
        this.crash("O Stockfish não respondeu após retomar a aba.", this.worker);
      }
    });
  };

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
    if (job.goSent && this.job === job) {
      this.post("stop");
      if (this.watchdog) clearTimeout(this.watchdog);
      this.watchdog = setTimeout(() => {
        if (this.job === job) this.crash("O Stockfish parou de responder.");
      }, STOP_GRACE_MS);
    }
  }

  private async run(job: Job, previous: Promise<SearchResult> | null): Promise<SearchResult> {
    if (previous) await previous.catch(() => undefined);
    if (job.cancelled) return EMPTY;
    this.clearIdle();
    try {
      await this.ensureReady();
    } catch (e) {
      // Encerrado explicitamente (ou reiniciado) durante o carregamento:
      // não é uma falha do motor, então a busca apenas termina cancelada.
      if (isCancelled(e)) return EMPTY;
      throw e;
    }
    if (job.cancelled) {
      if (this.worker) this.scheduleIdle();
      return EMPTY;
    }

    this.setSnapshot({ status: "searching" });
    try {
      await this.applyOptions(job.req.options);
    } catch (e) {
      if (isCancelled(e)) {
        if (!this.worker) return EMPTY;
        const message = e instanceof Error ? e.message : "Falha ao configurar o Stockfish.";
        this.crash(message);
        throw new Error(message);
      }
      const message = e instanceof Error ? e.message : "Falha ao configurar o Stockfish.";
      this.crash(message);
      throw new Error(message);
    }
    if (job.cancelled) {
      this.setSnapshot({ status: "ready" });
      this.scheduleIdle();
      return EMPTY;
    }

    return new Promise<SearchResult>((resolve, reject) => {
      const done = (best: string | null) => {
        if (this.watchdog) clearTimeout(this.watchdog);
        this.watchdog = null;
        this.job = null;
        this.jobStartedAt = null;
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
        this.watchdog = null;
        this.job = null;
        this.jobStartedAt = null;
        reject(err);
      };
      this.job = job;
      this.jobStartedAt = Date.now();
      job.goSent = true;
      const parts = ["go"];
      if (job.req.depth) parts.push("depth", String(job.req.depth));
      if (job.req.movetime) parts.push("movetime", String(job.req.movetime));
      if (parts.length === 1) parts.push("depth", "12");
      this.post(`position fen ${job.req.fen}`);
      this.post(parts.join(" "));
      const cap = (job.req.movetime ?? DEFAULT_SEARCH_MOVETIME_MS) + SEARCH_STALL_GRACE_MS;
      this.watchdog = setTimeout(() => {
        if (this.job === job) this.crash("O Stockfish parou de responder.");
      }, cap);
    });
  }

  private candidates(): EngineSource[] {
    const supported =
      typeof WebAssembly === "object" ? SOURCES : SOURCES.filter((source) => source.backend === "asm");
    return supported.filter((source) => !this.unavailable.has(source.backend));
  }

  private cachedFailure(): string {
    const messages = [...this.unavailable.values()];
    return messages[messages.length - 1] ?? "Não foi possível carregar o Stockfish.";
  }

  private rememberFailure(source: EngineSource, message: string) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    this.unavailable.set(source.backend, message);
  }

  private ensureReady(): Promise<void> {
    if (this.worker && (this.snapshot.status === "ready" || this.snapshot.status === "searching"))
      return Promise.resolve();
    if (this.bootPromise) return this.bootPromise;
    const generation = this.bootGeneration;
    this.setSnapshot({ status: "loading", error: null });
    const boot = this.boot(generation).finally(() => {
      if (this.bootPromise === boot) this.bootPromise = null;
    });
    this.bootPromise = boot;
    return boot;
  }

  private async boot(generation: number): Promise<void> {
    let lastError = this.cachedFailure();
    for (const source of this.candidates()) {
      if (generation !== this.bootGeneration) throw new Error(CANCELLED_MESSAGE);
      try {
        await this.preflight(source);
        if (generation !== this.bootGeneration) throw new Error(CANCELLED_MESSAGE);
        await this.startWorker(source, generation);
        if (generation !== this.bootGeneration) {
          this.killWorker();
          throw new Error(CANCELLED_MESSAGE);
        }
        this.setSnapshot({ status: "ready", backend: source.backend, error: null });
        this.scheduleIdle();
        return;
      } catch (e) {
        const message = e instanceof Error ? e.message : "Não foi possível carregar o Stockfish.";
        lastError = message;
        if (this.worker) this.killWorker();
        if (generation === this.bootGeneration) this.rememberFailure(source, message);
      }
    }
    if (generation !== this.bootGeneration) throw new Error(CANCELLED_MESSAGE);
    this.setSnapshot({ status: "error", error: lastError });
    throw new Error(lastError);
  }

  /**
   * O bundle stockfish.js busca o WASM por conta própria dentro do Worker, e um
   * 404 vira uma promise rejeitada lá dentro — o Chromium não entrega isso ao
   * `worker.onerror` da página, então o fallback para asm.js só começaria
   * depois do timeout de 30 s do `uciok`. Um HEAD barato no sidecar evita
   * subir o worker WASM quando o arquivo comprovadamente não existe (404/410).
   */
  private async preflight(source: EngineSource): Promise<void> {
    if (!source.sidecar) return;
    if (typeof window === "undefined" || typeof fetch !== "function") return;
    let response: Response;
    try {
      response = await fetch(source.sidecar, { method: "HEAD", cache: "no-store" });
    } catch {
      // Rede instável/offline: deixa o próprio worker decidir.
      return;
    }
    if (response.status === 404 || response.status === 410) {
      throw new Error(`HTTP ${response.status}: ${response.statusText || "Not Found"}`);
    }
  }

  private startWorker(source: EngineSource, generation: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(source.url);
      } catch (e) {
        reject(e instanceof Error ? e : new Error("Worker indisponível."));
        return;
      }
      if (generation !== this.bootGeneration) {
        worker.terminate();
        reject(new Error(CANCELLED_MESSAGE));
        return;
      }
      this.worker = worker;
      let settled = false;

      const fail = (message: string) => {
        if (!settled) {
          settled = true;
          if (this.worker === worker) this.killWorker();
          else worker.terminate();
          reject(new Error(message));
          return;
        }
        if (this.worker === worker) this.crash(message, worker);
      };

      worker.onmessage = (ev: MessageEvent<unknown>) => {
        if (this.worker !== worker) return;
        const text = typeof ev.data === "string" ? ev.data : String(ev.data);
        for (const line of text.split("\n")) {
          const l = line.trim();
          if (l) this.handleLine(l);
        }
      };
      worker.onerror = (ev: ErrorEvent) => {
        ev.preventDefault?.();
        fail(ev.message || "Falha ao carregar o worker do Stockfish.");
      };
      worker.onmessageerror = () => {
        fail("Mensagem inválida recebida do Stockfish.");
      };

      worker.postMessage("uci");
      this.waitFor("uciok", UCI_READY_TIMEOUT_MS)
        .then(() => {
          if (this.worker !== worker) throw new Error(CANCELLED_MESSAGE);
          worker.postMessage("isready");
          return this.waitFor("readyok", READYOK_TIMEOUT_MS);
        })
        .then(() => {
          if (this.worker !== worker || generation !== this.bootGeneration) throw new Error(CANCELLED_MESSAGE);
          settled = true;
          resolve();
        })
        .catch((e: unknown) => {
          fail(e instanceof Error ? e.message : "Falha ao iniciar o Stockfish.");
        });
    });
  }

  private waitFor(token: Token, ms: number): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const waiter: Waiter = {
        resolve: () => {
          if (timer) clearTimeout(timer);
          resolve();
        },
        reject: (e) => {
          if (timer) clearTimeout(timer);
          reject(e);
        },
      };
      timer = setTimeout(() => {
        const list = this.waiters[token];
        const index = list.indexOf(waiter);
        if (index >= 0) list.splice(index, 1);
        reject(new Error(`Tempo esgotado aguardando o Stockfish (${token}).`));
      }, ms);
      this.waiters[token].push(waiter);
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
    if (options) {
      for (const [name, value] of Object.entries(options)) {
        if (this.applied.get(name) === value) continue;
        this.post(`setoption name ${name} value ${value}`);
        this.applied.set(name, value);
      }
    }
    // Sempre confirma a saúde do worker antes de iniciar a busca: um worker
    // congelado ou morto falha em 8 s em vez de ficar preso até o watchdog.
    this.post("isready");
    await this.waitFor("readyok", SEARCH_READY_TIMEOUT_MS);
  }

  private post(cmd: string) {
    this.worker?.postMessage(cmd);
  }

  private crash(message: string, source?: Worker) {
    if (source && this.worker && source !== this.worker) return;
    const job = this.job;
    this.job = null;
    this.jobStartedAt = null;
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
    this.killWorker();
    this.setSnapshot({ status: "error", error: message });
    job?.fail?.(new Error(message));
  }

  private killWorker() {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.onmessageerror = null;
      this.worker.terminate();
      this.worker = null;
    }
    this.applied.clear();
    const err = new Error(CANCELLED_MESSAGE);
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
    this.bootGeneration += 1;
    this.clearIdle();
    if (this.watchdog) clearTimeout(this.watchdog);
    this.watchdog = null;
    this.bootPromise = null;
    const job = this.job;
    this.job = null;
    this.jobStartedAt = null;
    if (job) {
      job.cancelled = true;
      job.finish?.(null);
    }
    this.killWorker();
    this.clearIdle();
    this.setSnapshot({ status: "idle", error: null });
  }

  /** Limpa o estado de erro e o cache de falhas para permitir nova tentativa. */
  reset() {
    this.unavailable.clear();
    this.terminate();
  }
}

export const engine = new EngineClient();
