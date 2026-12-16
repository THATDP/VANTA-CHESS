import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Worker as NodeWorker } from "node:worker_threads";

/**
 * Emula um Web Worker de navegador para os binários Stockfish de
 * `public/engine/` dentro do Node: executa o bundle real em um
 * worker_threads com `self`/`location`/`fetch` de escopo de worker,
 * registra requisições e entrega exceções não capturadas como evento
 * `error` do worker (o mesmo caminho que o browser usa quando o WASM
 * responde 404 e o Stockfish.js lança o erro).
 */
const BOOTSTRAP = `
  const { parentPort, workerData } = require("node:worker_threads");
  const { webcrypto } = require("node:crypto");
  const vm = require("node:vm");
  const fs = require("node:fs");
  const path = require("node:path");
  const queued = [];
  parentPort.on("message", (data) => {
    if (typeof globalThis.onmessage === "function") globalThis.onmessage({ data });
    else queued.push(data);
  });
  globalThis.self = globalThis;
  globalThis.WorkerGlobalScope = function WorkerGlobalScope() {};
  globalThis.importScripts = () => {};
  globalThis.location = new URL(workerData.url, "https://vanta.test/");
  globalThis.window = undefined;
  globalThis.document = undefined;
  globalThis.crypto = webcrypto;
  globalThis.postMessage = (value) => parentPort.postMessage({ kind: "uci", value: String(value) });
  globalThis.close = () => {};
  globalThis.onmessage = null;
  globalThis.console = { log() {}, warn() {}, error() {} };
  globalThis.fetch = async (input) => {
    const url = typeof input === "string" ? input : input?.url ?? String(input);
    parentPort.postMessage({ kind: "fetch", value: url });
    let file = "";
    try { file = new URL(url, "https://vanta.test/").pathname.split("/").pop() || ""; } catch {}
    if (workerData.missingWasm && file.endsWith(".wasm")) {
      return new Response("not found", { status: 404, statusText: "Not Found" });
    }
    const target = path.join(workerData.engineDir, file);
    if (!fs.existsSync(target)) {
      return new Response("not found", { status: 404, statusText: "Not Found" });
    }
    const body = fs.readFileSync(target);
    const headers = { "content-type": file.endsWith(".wasm") ? "application/wasm" : "text/javascript" };
    return new Response(body, { status: 200, headers });
  };
  globalThis.process = undefined;
  try {
    vm.runInThisContext(workerData.source, { filename: workerData.url });
    for (const data of queued) globalThis.onmessage?.({ data });
  } catch (error) {
    setTimeout(() => { throw error; }, 1);
  }
`;

type ErrorHandler = (event: { message?: string; preventDefault?: () => void }) => void;

export class FakeBrowserWorker {
  static created: string[] = [];
  static fetches: string[] = [];
  static errors: string[] = [];
  static missingWasm = true;

  static reset(missingWasm: boolean) {
    FakeBrowserWorker.created = [];
    FakeBrowserWorker.fetches = [];
    FakeBrowserWorker.errors = [];
    FakeBrowserWorker.missingWasm = missingWasm;
  }

  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ErrorHandler | null = null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  private thread: NodeWorker;
  private reportedError = false;

  constructor(url: string) {
    const engineDir = join(process.cwd(), "public/engine");
    const filename = new URL(url, "https://vanta.test/").pathname.split("/").pop() ?? "";
    FakeBrowserWorker.created.push(filename);
    const source = readFileSync(join(engineDir, filename), "utf8");
    this.thread = new NodeWorker(BOOTSTRAP, {
      eval: true,
      workerData: { url, source, engineDir, missingWasm: FakeBrowserWorker.missingWasm },
    });
    this.thread.on("message", (message: { kind?: string; value?: string }) => {
      if (message?.kind === "fetch" && typeof message.value === "string") {
        FakeBrowserWorker.fetches.push(new URL(message.value, "https://vanta.test/").pathname.split("/").pop() ?? message.value);
        return;
      }
      if (message?.kind === "uci") this.onmessage?.({ data: message.value });
    });
    this.thread.on("error", (error: Error) => {
      if (this.reportedError) return;
      this.reportedError = true;
      const message = String(error?.message ?? error);
      FakeBrowserWorker.errors.push(message);
      this.onerror?.({ message, preventDefault: () => undefined });
    });
    this.thread.on("exit", () => undefined);
  }

  postMessage(data: unknown) {
    this.thread.postMessage(data);
  }

  terminate() {
    this.terminated = true;
    void this.thread.terminate();
  }
}

export function installFakeBrowserWorker(missingWasm: boolean) {
  FakeBrowserWorker.reset(missingWasm);
  const original = (globalThis as { Worker?: unknown }).Worker;
  (globalThis as { Worker?: unknown }).Worker = FakeBrowserWorker;
  return () => {
    (globalThis as { Worker?: unknown }).Worker = original;
  };
}
