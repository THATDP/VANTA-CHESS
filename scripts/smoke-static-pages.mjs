import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, readdir } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { createRequire } from "node:module";
import { Worker } from "node:worker_threads";
import { Chess } from "chess.js";

const require = createRequire(import.meta.url);
const stockfish = require("stockfish");
const expectedWorker = await readFile(stockfish.findEngine("lite-single"));
const expectedWasm = await readFile(stockfish.findEngine("lite-single").replace(/\.js$/, ".wasm"));
const root = resolve("out");
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
const requests = [];
const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".gz": "application/gzip",
};

const server = createServer(async (request, response) => {
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url ?? "/", "http://localhost").pathname);
  } catch {
    response.writeHead(400).end();
    return;
  }

  if (basePath) {
    if (pathname === basePath) pathname += "/";
    if (!pathname.startsWith(`${basePath}/`)) {
      requests.push({ method: request.method, path: pathname, status: 404 });
      response.writeHead(404).end();
      return;
    }
    pathname = pathname.slice(basePath.length);
  }

  if (pathname === "/") pathname = "/index.html";
  else if (pathname.endsWith("/")) pathname += "index.html";
  const filePath = resolve(root, `.${pathname}`);
  if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
    requests.push({ method: request.method, path: pathname, status: 403 });
    response.writeHead(403).end();
    return;
  }

  try {
    const body = await readFile(filePath);
    const contentType = mimeTypes[extname(filePath)] ?? "application/octet-stream";
    requests.push({ method: request.method, path: pathname, status: 200, size: body.byteLength, contentType });
    response.writeHead(200, { "content-type": contentType, "content-length": body.byteLength });
    response.end(body);
  } catch {
    requests.push({ method: request.method, path: pathname, status: 404 });
    response.writeHead(404).end();
  }
});

await new Promise((resolveListen, rejectListen) => {
  server.once("error", rejectListen);
  server.listen(0, "127.0.0.1", resolveListen);
});
const address = server.address();
assert(address && typeof address === "object", "static export smoke server did not listen");
const origin = `http://127.0.0.1:${address.port}`;
const sitePath = (path) => `${basePath}/${path.replace(/^\/+/, "")}`;

async function fetchAsset(path, expectedType) {
  const response = await fetch(`${origin}${sitePath(path)}`);
  assert.equal(response.status, 200, `GET ${sitePath(path)} returned HTTP ${response.status}`);
  const contentType = response.headers.get("content-type") ?? "";
  if (expectedType) assert(contentType.startsWith(expectedType), `${sitePath(path)} returned Content-Type ${contentType}`);
  return { response, body: new Uint8Array(await response.arrayBuffer()) };
}

const workerBootstrap = `
  const { parentPort, workerData } = require("node:worker_threads");
  const { webcrypto } = require("node:crypto");
  const vm = require("node:vm");
  const relay = (kind, value) => parentPort.postMessage({ kind, value: String(value) });

  globalThis.self = globalThis;
  globalThis.WorkerGlobalScope = function WorkerGlobalScope() {};
  globalThis.importScripts = () => {};
  globalThis.location = new URL(workerData.url);
  globalThis.window = undefined;
  globalThis.document = undefined;
  globalThis.crypto = webcrypto;
  globalThis.postMessage = (value) => parentPort.postMessage({ kind: "uci", value });
  globalThis.close = () => {};
  globalThis.onmessage = null;
  globalThis.console = {
    log: (...values) => relay("console", values.join(" ")),
    warn: (...values) => relay("console-warning", values.join(" ")),
    error: (...values) => relay("console-error", values.join(" ")),
  };

  const queued = [];
  parentPort.on("message", (data) => {
    if (typeof globalThis.onmessage === "function") globalThis.onmessage({ data });
    else queued.push(data);
  });

  // Run the shipped bundle as a browser WorkerGlobalScope, not Stockfish's Node CLI.
  globalThis.process = undefined;
  try {
    vm.runInThisContext(workerData.source, { filename: workerData.url });
    for (const data of queued) globalThis.onmessage?.({ data });
  } catch (error) {
    relay("startup-error", error?.stack ?? error);
  }
`;

const worker = async (workerUrl, source) => new Worker(workerBootstrap, {
  eval: true,
  execArgv: [],
  workerData: { url: workerUrl, source },
});

const workerLines = [];
const workerErrors = [];
const waitForLine = (instance, predicate, timeoutMs = 30_000) => new Promise((resolveWait, rejectWait) => {
  const startIndex = workerLines.length;
  const previous = workerLines.slice(startIndex).find(predicate);
  if (previous) {
    resolveWait(previous);
    return;
  }

  const timer = setTimeout(() => finish(new Error(`Timed out waiting for Stockfish; last output: ${workerLines.slice(-15).join(" | ")}`)), timeoutMs);
  const onMessage = (message) => {
    if (!message || typeof message !== "object") return;
    if (["console-error", "startup-error"].includes(message.kind)) {
      workerErrors.push(message.value);
      finish(new Error(`Stockfish Worker ${message.kind}: ${message.value}`));
      return;
    }
    if (message.kind === "uci" && typeof message.value === "string") {
      workerLines.push(message.value);
      if (predicate(message.value)) finish(null, message.value);
    }
  };
  const onError = (error) => finish(error);
  const onExit = (code) => {
    if (code !== 0) finish(new Error(`Stockfish Worker exited with code ${code}`));
  };
  const cleanup = () => {
    clearTimeout(timer);
    instance.off("message", onMessage);
    instance.off("error", onError);
    instance.off("exit", onExit);
  };
  function finish(error, value) {
    cleanup();
    error ? rejectWait(error) : resolveWait(value);
  }
  instance.on("message", onMessage);
  instance.on("error", onError);
  instance.on("exit", onExit);
});

try {
  const home = await fetchAsset("/", "text/html");
  const homeHtml = new TextDecoder().decode(home.body);
  assert.match(homeHtml, /<title>VANTA CHESS/i, "home page title missing from export");
  console.log("PASS static home page: HTTP 200");

  const routes = [
    ["/play/", /<title>Jogar/i],
    ["/analysis/", /<title>Análise/i],
    ["/history/", /<title>Histórico/i],
    ["/customize/", /<title>Personalização/i],
    ["/settings/", /<title>Configurações/i],
    ["/online/", /<title>Online/i],
    ["/training/", /<title>Treino/i],
  ];
  for (const [route, title] of routes) {
    const page = await fetchAsset(route, "text/html");
    assert.match(new TextDecoder().decode(page.body), title, `${route} page is missing or has the wrong title`);
    console.log(`PASS static route ${route}: HTTP 200`);
  }
  const health = await fetchAsset("/api/health", "application/octet-stream");
  assert.deepEqual(JSON.parse(new TextDecoder().decode(health.body)), { ok: true, runtime: "static" }, "static health route returned unexpected JSON");
  console.log("PASS static API health route: HTTP 200, valid JSON");

  let pieceCount = 0;
  const pieceRoot = resolve(root, "pieces");
  for (const set of await readdir(pieceRoot, { withFileTypes: true })) {
    if (!set.isDirectory()) continue;
    for (const piece of await readdir(resolve(pieceRoot, set.name), { withFileTypes: true })) {
      if (!piece.isFile() || !/\.(svg|webp)$/i.test(piece.name)) continue;
      const imagePath = `/pieces/${set.name}/${piece.name}`;
      const { body } = await fetchAsset(imagePath, piece.name.endsWith(".webp") ? "image/webp" : "image/svg+xml");
      if (piece.name.endsWith(".webp")) {
        assert.equal(new TextDecoder().decode(body.subarray(0, 4)), "RIFF", `${imagePath} is not a WebP`);
        assert.equal(new TextDecoder().decode(body.subarray(8, 12)), "WEBP", `${imagePath} is not a WebP`);
      } else {
        assert.match(new TextDecoder().decode(body.subarray(0, 512)), /<svg[\s>]/i, `${imagePath} is not SVG`);
      }
      pieceCount += 1;
    }
  }
  assert(pieceCount > 0, "no piece assets found in static export");
  console.log(`PASS exported chess-piece images: ${pieceCount} HTTP 200 responses`);

  const workerPath = sitePath("/engine/stockfish.js");
  const workerAsset = await fetchAsset("/engine/stockfish.js", "text/javascript");
  const workerSource = new TextDecoder().decode(workerAsset.body);
  assert.match(workerSource, /Stockfish\.js 19/i, "unexpected Stockfish worker build");
  assert.equal(Buffer.compare(Buffer.from(workerAsset.body), expectedWorker), 0, "exported worker does not match the installed Stockfish package");
  const wasm = await fetchAsset("/engine/stockfish.wasm", "application/wasm");
  assert.deepEqual([...wasm.body.subarray(0, 4)], [0x00, 0x61, 0x73, 0x6d], "invalid WASM signature");
  assert.equal(Buffer.compare(Buffer.from(wasm.body), expectedWasm), 0, "exported WASM sidecar does not match the installed Stockfish worker");
  const fallback = await fetchAsset("/engine/stockfish-asm.js", "text/javascript");
  assert.match(new TextDecoder().decode(fallback.body), /Stockfish/i, "Stockfish asm fallback is missing");
  const engineLicense = await fetchAsset("/engine/COPYING.txt", "text/plain");
  assert.match(new TextDecoder().decode(engineLicense.body), /GNU GENERAL PUBLIC LICENSE[\s\S]*Version 3/i, "Stockfish GPL-3.0 text is missing");
  const engineNotice = await fetchAsset("/engine/STOCKFISH-19.0.2-NOTICE.txt", "text/plain");
  assert.match(new TextDecoder().decode(engineNotice.body), /6ab3d63f7fe06d609b113f1caff2eac039542843/, "Stockfish source pin is missing");
  const sourceArchive = await fetchAsset("/engine/stockfish.js-v19.0.2-source.tar.gz", "application/gzip");
  assert.deepEqual([...sourceArchive.body.subarray(0, 2)], [0x1f, 0x8b], "Stockfish corresponding source archive is not gzip");
  console.log("PASS Stockfish public license, source notice, and corresponding source archive");

  const pieceLicense = await fetchAsset("/pieces/STAUNTON-PIECES-LICENSE.txt", "text/plain");
  assert.match(new TextDecoder().decode(pieceLicense.body), /The MIT License[\s\S]*Copyright \(c\) 2014 clarkerubber/i, "Staunton MIT attribution is missing");
  const pieceNotice = await fetchAsset("/pieces/STAUNTON-PIECES-NOTICE.txt", "text/plain");
  assert.match(new TextDecoder().decode(pieceNotice.body), /cef2c79445380c5bffec461a80c7c91caf89b3b2/, "Staunton source pin is missing");

  const instance = await worker(`${origin}${workerPath}`, workerSource);
  try {
    const uciReady = waitForLine(instance, (line) => line === "uciok");
    instance.postMessage("uci");
    await uciReady;
    const engineReady = waitForLine(instance, (line) => line === "readyok");
    instance.postMessage("isready");
    await engineReady;

    const game = new Chess();
    game.move("e4");
    for (const humanMove of ["e4", "Nf3"]) {
      if (humanMove === "Nf3") game.move(humanMove);
      const moves = game.history({ verbose: true }).map((move) => `${move.from}${move.to}${move.promotion ?? ""}`);
      const response = waitForLine(instance, (line) => /^bestmove [a-h][1-8][a-h][1-8][qrbn]?\b/.test(line), 60_000);
      instance.postMessage(`position startpos moves ${moves.join(" ")}`);
      instance.postMessage("go depth 8");
      const bestmove = await response;
      const [, from, to, promotion = ""] = bestmove.match(/^bestmove ([a-h][1-8])([a-h][1-8])([qrbn]?)/);
      const applied = game.move({ from, to, promotion: promotion || undefined });
      assert(applied, `Stockfish returned illegal move ${from}${to}${promotion} from ${game.fen()}`);
      console.log(`PASS Stockfish move ${applied.san} at depth 8 (${bestmove})`);
    }
  } finally {
    await instance.terminate();
  }

  assert.equal(workerErrors.length, 0, `Stockfish Worker errors: ${workerErrors.join(" | ")}`);
  assert(requests.every((request) => request.status === 200), `HTTP failures in static export: ${JSON.stringify(requests.filter((request) => request.status !== 200))}`);
  const wasmRequest = requests.find((request) => request.path === "/engine/stockfish.wasm");
  assert(wasmRequest?.size === expectedWasm.byteLength, "the browser Worker did not fetch the expected WASM sidecar");
  console.log(`PASS Stockfish worker loaded sibling WASM over HTTP (${wasmRequest.size} bytes); all requests returned HTTP 200`);
} finally {
  await new Promise((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
}
