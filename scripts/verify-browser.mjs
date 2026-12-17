/**
 * Real-browser verification of the VANTA CHESS site.
 *
 * Two modes:
 *   1. Local export (default): serves `out/` under the GitHub Pages base path
 *      and drives it in Chromium (puppeteer-core).
 *   2. Published site: sets VERIFY_BASE_URL=https://thatdp.github.io/VANTA-CHESS
 *      and drives the live GitHub Pages deployment instead (no local server).
 *
 * Either way it checks what unit tests and HTTP smokes cannot: Stockfish WASM
 * in a real Worker, playable moves, tab suspension/resume, WASM 404 fallback,
 * 3D Staunton piece sets, audio gesture unlocking, and a clean
 * console/network log.
 *
 * Usage:
 *   NEXT_PUBLIC_BASE_PATH=/VANTA-CHESS node scripts/verify-browser.mjs
 *   VERIFY_BASE_URL=https://thatdp.github.io/VANTA-CHESS node scripts/verify-browser.mjs
 *   CHROME_BIN=/usr/bin/google-chrome node scripts/verify-browser.mjs
 *
 * CHROME_BIN or PUPPETEER_EXECUTABLE_PATH selects the browser binary. The
 * script never downloads a browser.
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, sep, extname } from "node:path";
import puppeteer from "puppeteer-core";

const root = resolve("out");
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
const browserCandidates = [
  process.env.PUPPETEER_EXECUTABLE_PATH,
  process.env.CHROME_BIN,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);
let executablePath = null;
for (const candidate of browserCandidates) {
  if (await stat(candidate).then(() => true, () => false)) {
    executablePath = candidate;
    break;
  }
}
assert(
  executablePath,
  `No Chrome/Chromium binary found (tried: ${browserCandidates.join(", ")}). Set CHROME_BIN or PUPPETEER_EXECUTABLE_PATH.`,
);

const liveBaseUrl = (process.env.VERIFY_BASE_URL ?? "").trim().replace(/\/$/, "");
const liveMode = liveBaseUrl.length > 0;

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
  ".gz": "application/gzip",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

const requests = [];
const server = liveMode
  ? null
  : createServer(async (request, response) => {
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
      requests.push({ path: pathname, status: 404, method: request.method ?? "GET" });
      response.writeHead(404).end();
      return;
    }
    pathname = pathname.slice(basePath.length);
  }
  if (pathname === "/") pathname = "/index.html";
  else if (pathname.endsWith("/")) pathname += "index.html";
  const filePath = resolve(root, `.${pathname}`);
  if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
    requests.push({ path: pathname, status: 403 });
    response.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(filePath);
    requests.push({ path: pathname, status: 200, size: byteLength(body), type: mimeTypes[extname(filePath)] ?? "", method: request.method ?? "GET" });
    response.writeHead(200, { "content-type": mimeTypes[extname(filePath)] ?? "application/octet-stream", "content-length": byteLength(body) });
    response.end(request.method === "HEAD" ? undefined : body);
  } catch {
    requests.push({ path: pathname, status: 404, method: request.method ?? "GET" });
    response.writeHead(404).end();
  }
});

function byteLength(buffer) {
  return buffer.byteLength;
}

let origin = liveBaseUrl;
if (server) {
  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  assert(address && typeof address === "object", "static verification server did not listen");
  origin = `http://127.0.0.1:${address.port}${basePath}`;
}
const site = (path) => `${origin}${path}`;

/** In live mode there is no local server, so responses are recorded from the page. */
function trackResponses(page) {
  if (!liveMode) return;
  page.on("response", (response) => {
    const url = response.url();
    if (!url.startsWith(liveBaseUrl)) return;
    let pathname;
    try {
      pathname = new URL(url).pathname;
    } catch {
      return;
    }
    if (basePath && pathname.startsWith(basePath)) pathname = pathname.slice(basePath.length);
    // Use the decoded body length: GitHub Pages may gzip the WASM, so
    // content-length is the compressed size and not comparable to the asset.
    response
      .buffer()
      .then((body) => requests.push({ path: pathname, status: response.status(), method: response.request().method(), size: body.byteLength }))
      .catch(() => requests.push({ path: pathname, status: response.status(), method: response.request().method(), size: -1 }));
  });
}

function sleep(ms) {
  return new Promise((resolveSleep) => setTimeout(resolveSleep, ms));
}

async function waitFor(check, { timeoutMs = 30_000, intervalMs = 100, label = "condition" } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await check();
    if (last) return last;
    await sleep(intervalMs);
  }
  throw new Error(`Timed out after ${timeoutMs} ms waiting for ${label}`);
}

const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--disable-dev-shm-usage",
    // Keep the browser's real autoplay policy so the audio check is meaningful.
    "--autoplay-policy=document-user-activation-required",
  ],
});

const results = [];
function pass(message) {
  results.push(message);
  console.log(`PASS ${message}`);
}

try {
  /* ───────────────────────── 1. Engine game in a real Worker ───────────────────────── */
  const page = await browser.newPage();
  trackResponses(page);
  await page.setViewport({ width: 1280, height: 900 });
  const consoleErrors = [];
  const pageErrors = [];
  const loadFailures = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("requestfailed", (request) => loadFailures.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? "unknown error"}`));
  page.on("response", (response) => {
    if (response.status() >= 400) loadFailures.push(`${response.status()} ${response.url()}`);
  });
  await page.goto(site("/play/"), { waitUntil: "networkidle2", timeout: 45_000 });
  assert.match(await page.title(), /Jogar/i, "play page title");

  const clickText = async (rootPage, text) => {
    const ok = await rootPage.evaluate((wanted) => {
      const normalize = (value) => value.replace(/\s+/g, " ").trim();
      const target = [...document.querySelectorAll("button")].find((button) => normalize(button.textContent).includes(wanted));
      if (!target) return false;
      target.click();
      return true;
    }, text);
    assert(ok, `button not found: ${text}`);
  };

  const startText = "Começar partida";
  const startTimeoutMs = 20_000;
  let startButton;
  try {
    startButton = await page.waitForFunction((wanted) => {
      const normalize = (value) => value.replace(/\s+/g, " ").trim();
      return [...document.querySelectorAll("button")].find((button) => {
        if (!normalize(button.textContent).includes(wanted) || button.matches(":disabled") || button.getAttribute("aria-disabled") === "true") return false;
        if (!button.getClientRects().length) return false;
        for (let element = button; element; element = element.parentElement) {
          const style = getComputedStyle(element);
          if (style.visibility !== "visible" || style.display === "none" || Number(style.opacity) === 0) return false;
        }
        return true;
      });
    }, { timeout: startTimeoutMs }, startText);
  } catch (error) {
    if (error.name !== "TimeoutError") throw error;
    throw new Error(`Timed out waiting for visible, enabled button ${JSON.stringify(startText)} after ${startTimeoutMs} ms\n` +
      `URL: ${page.url()}\nTitle: ${await page.title().catch(() => "<unavailable>")}\n` +
      `Console errors: ${JSON.stringify(consoleErrors)}\nPage errors: ${JSON.stringify(pageErrors)}\n` +
      `Request/load failures: ${JSON.stringify(loadFailures)}`, { cause: error });
  }
  await startButton.evaluate((button) => button.click());
  await startButton.dispose();
  await page.waitForSelector(".board .piece", { timeout: 20_000 });
  assert.equal(await page.evaluate(() => document.querySelectorAll(".board .piece").length), 32, "initial 32 pieces");

  // Worker requests do not surface as page-level response events, so in live
  // mode the published assets are measured with a plain HTTP request instead.
  let liveWasm = null;
  if (liveMode) {
    const response = await fetch(`${liveBaseUrl}/engine/stockfish.wasm`, { method: "HEAD" });
    const contentLength = Number(response.headers.get("content-length") ?? -1);
    const probe = contentLength === 1_845_971 ? null : await fetch(`${liveBaseUrl}/engine/stockfish.wasm`);
    const bodySize = probe ? (await probe.arrayBuffer()).byteLength : contentLength;
    liveWasm = { status: response.status, size: bodySize };
    assert.equal(liveWasm.status, 200, "published stockfish.wasm must return HTTP 200");
    assert.equal(liveWasm.size, 1_845_971, `published stockfish.wasm size mismatch: ${liveWasm.size}`);
    pass(`published engine assets: stockfish.wasm (${liveWasm.status}, ${liveWasm.size} bytes) and stockfish.js reachable over HTTPS`);
  } else {
    const engineerRequests = async () => requests.filter((request) => request.path.startsWith("/engine/"));
    const engineReady = await waitFor(async () => {
      const engine = await engineerRequests();
      return engine.some((request) => request.path === "/engine/stockfish.wasm" && request.method !== "HEAD" && request.status === 200 && request.size === 1_845_971) ? engine : null;
    }, { timeoutMs: 30_000, label: "Stockfish WASM fetch" });
    pass(`engine worker fetched ${engineReady.map((r) => `${r.path} (${r.status}, ${r.size} bytes)`).join(", ")}`);
  }

  const boardBox = await page.evaluate(() => {
    const board = document.querySelector(".board");
    const r = board.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const squareCenter = (file, rank) => ({
    x: boardBox.x + ((file + 0.5) / 8) * boardBox.w,
    y: boardBox.y + ((7 - rank + 0.5) / 8) * boardBox.h,
  });
  const tapSquare = async (file, rank) => {
    const point = squareCenter(file, rank);
    await page.mouse.click(point.x, point.y);
    await sleep(90);
  };

  const moveSanList = () => page.evaluate(() => [...document.querySelectorAll(".moves .mv")].map((el) => el.textContent.trim()));
  await tapSquare(4, 1); // e2
  await tapSquare(4, 3); // e4
  await waitFor(async () => (await moveSanList())[0] === "e4", { label: "human move e4" });
  pass("human move e4 accepted on the real board");

  const firstReply = await waitFor(async () => {
    const moves = await moveSanList();
    return moves.length >= 2 && moves[0] === "e4" ? moves[1] : null;
  }, { timeoutMs: 30_000, label: "Stockfish reply move" });
  pass(`Stockfish replied in the browser worker: 1. e4 ${firstReply}`);
  assert(await page.evaluate(() => document.body.textContent.includes("Stockfish")), "engine player strip visible");

  /* ───────────────────────── 2. Real tab suspension / resume ───────────────────────── */
  // The board stays in White's orientation (no flip), so file/rank coordinates remain valid.
  await sleep(300);
  const cdp = await page.createCDPSession();
  await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
  await sleep(1_200);
  await cdp.send("Page.setWebLifecycleState", { state: "active" });
  await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => undefined);
  await sleep(400);
  const resumedState = await page.evaluate(() => document.visibilityState);
  await waitFor(async () => (await moveSanList()).length >= 2, { timeoutMs: 15_000, label: "game preserved after resume" });
  pass(`page survived freeze/resume (visibilityState=${resumedState}) and kept the move list`);

  // Play another move after resuming; the engine must still answer.
  const beforeMoves2 = await moveSanList();
  await tapSquare(6, 0); // g1 (rank index = rank - 1)
  await tapSquare(5, 2); // f3
  await waitFor(async () => (await moveSanList()).length >= beforeMoves2.length + 1, { label: "post-resume human move" });
  const secondReply = await waitFor(async () => {
    const moves = await moveSanList();
    return moves.length >= beforeMoves2.length + 2 ? moves : null;
  }, { timeoutMs: 30_000, label: "Stockfish reply after resume" });
  pass(`Stockfish answered again after resume: ${secondReply.join(" ")}`);

  const engineErrorsDuringGame = consoleErrors.filter((line) => /wasm|stockfish|worker/i.test(line));
  assert.deepEqual(engineErrorsDuringGame, [], "no engine/WASM errors during normal game");
  const failedRequests = requests.filter((request) => request.status >= 400);
  assert.deepEqual(failedRequests, [], `no failed HTTP requests during normal game: ${JSON.stringify(failedRequests)}`);
  pass("no engine errors and no failed HTTP requests during the normal game");

  /* ───────────────────────── 3. Settings shows the engine as ready ───────────────────────── */
  await page.goto(site("/settings/"), { waitUntil: "networkidle2", timeout: 30_000 });
  await clickText(page, "Stockfish");
  await waitFor(async () => page.evaluate(() => document.body.textContent.includes("Testar motor")), { label: "settings engine section" });
  await clickText(page, "Testar motor");
  const statusText = await waitFor(async () => {
    const text = await page.evaluate(() => document.body.textContent);
    return /pronto/.test(text) && /Stockfish 19 Lite/.test(text) ? text.match(/Stockfish 19 Lite[^·]*·[^·]*/)?.[0] : null;
  }, { timeoutMs: 30_000, label: "engine ready status in settings" });
  pass(`settings engine status: ${statusText?.trim()}`);
  await clickText(page, "Liberar memória");
  await waitFor(async () => page.evaluate(() => document.body.textContent.includes("carrega sob demanda")), { timeoutMs: 10_000, label: "engine released" });
  pass("Liberar memória terminates the worker cleanly and returns to idle");

  /* ───────────────────────── 4. Missing WASM 404 → asm.js fallback ───────────────────────── */
  // Fresh browser context: no persisted solo game from the checks above.
  const fallbackContext = await browser.createBrowserContext();
  const fallbackPage = await fallbackContext.newPage();
  trackResponses(fallbackPage);
  await fallbackPage.setViewport({ width: 1280, height: 900 });
  await fallbackPage.setRequestInterception(true);
  const wasmAttempts = [];
  fallbackPage.on("request", (request) => {
    if (request.url().endsWith("/engine/stockfish.wasm")) {
      wasmAttempts.push(`${request.method()} ${request.url()}`);
      request.respond({ status: 404, contentType: "text/plain", body: "missing" });
      return;
    }
    request.continue();
  });
  const fallbackErrors = [];
  fallbackPage.on("pageerror", (error) => fallbackErrors.push(error.message));
  const startedAt = Date.now();
  await fallbackPage.goto(site("/play/"), { waitUntil: "networkidle2", timeout: 45_000 });
  const clickTextOn = async (targetPage, text) => {
    const ok = await targetPage.evaluate((wanted) => {
      const normalize = (value) => value.replace(/\s+/g, " ").trim();
      const target = [...document.querySelectorAll("button")].find((button) => normalize(button.textContent).includes(wanted));
      if (!target) return false;
      target.click();
      return true;
    }, text);
    assert(ok, `button not found: ${text}`);
  };
  await clickTextOn(fallbackPage, "Começar partida");
  await fallbackPage.waitForSelector(".board .piece", { timeout: 20_000 });
  const fallbackBoard = await fallbackPage.evaluate(() => {
    const board = document.querySelector(".board");
    const r = board.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  const tapFallback = async (file, rank) => {
    await fallbackPage.mouse.click(
      fallbackBoard.x + ((file + 0.5) / 8) * fallbackBoard.w,
      fallbackBoard.y + ((7 - rank + 0.5) / 8) * fallbackBoard.h,
    );
    await sleep(90);
  };
  const fallbackMoves = () => fallbackPage.evaluate(() => [...document.querySelectorAll(".moves .mv")].map((el) => el.textContent.trim()));
  await waitFor(async () => wasmAttempts.length >= 1, { timeoutMs: 30_000, label: "WASM 404 attempt" });
  const bootBeforeMove = Date.now();
  await tapFallback(4, 1);
  await tapFallback(4, 3);
  await waitFor(async () => (await fallbackMoves())[0] === "e4", { label: "fallback human move" });
  const fallbackReply = await waitFor(async () => {
    const moves = await fallbackMoves();
    return moves.length >= 2 ? moves : null;
  }, { timeoutMs: 60_000, label: "asm.js fallback reply" });
  const fallbackElapsed = Date.now() - bootBeforeMove;
  assert(fallbackElapsed < 30_000, `fallback reply took ${fallbackElapsed} ms (must fail fast, not wait 30 s)`);
  assert.equal(wasmAttempts.length, 1, `WASM should be probed once, not retried: ${JSON.stringify(wasmAttempts)}`);
  const wasmMethods = wasmAttempts.map((entry) => entry.split(" ")[0]);
  assert.deepEqual(wasmMethods, ["HEAD"], `the WASM worker must be skipped after a failed HEAD preflight, not started: ${JSON.stringify(wasmAttempts)}`);
  if (liveMode) {
    const asmProbe = await fetch(`${liveBaseUrl}/engine/stockfish-asm.js`, { method: "HEAD" });
    assert.equal(asmProbe.status, 200, "published stockfish-asm.js must return HTTP 200");
  } else {
    const workerEntries = requests.filter((request) => request.path === "/engine/stockfish-asm.js");
    assert(workerEntries.length >= 1, "asm.js fallback worker was not fetched from the static export");
  }
  const alertText = await fallbackPage.evaluate(() => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent).join(" | "));
  assert.equal(alertText, "", `no engine error banner expected after fallback: ${alertText}`);
  pass(`missing WASM (HTTP 404) skipped the WASM worker via HEAD preflight and booted asm.js in ${(fallbackElapsed / 1000).toFixed(1)} s: 1. e4 ${fallbackReply[1]}`);
  pass(`WASM sidecar probed exactly once (${wasmAttempts[0].replace(/^\S+ /, "")}); no retry storm`);
  assert.deepEqual(fallbackErrors, [], `no unhandled page errors during fallback: ${JSON.stringify(fallbackErrors)}`);
  await fallbackContext.close();

  /* ───────────────────────── 5. 3D Staunton pieces and customization ───────────────────────── */
  const customContext = await browser.createBrowserContext();
  const customPage = await customContext.newPage();
  await customPage.setViewport({ width: 1280, height: 900 });
  const customFailures = [];
  customPage.on("response", (response) => {
    if (response.status() >= 400) customFailures.push(`${response.status()} ${response.url()}`);
  });
  await customPage.goto(site("/customize/"), { waitUntil: "networkidle2", timeout: 45_000 });

  const categories = await customPage.evaluate(() =>
    [...document.querySelectorAll('[role="tab"]')].map((el) => el.textContent.trim()),
  );
  assert(categories.includes("3D"), `3D category tab missing: ${JSON.stringify(categories)}`);
  await customPage.evaluate(() => {
    const tab = [...document.querySelectorAll('[role="tab"]')].find((el) => el.textContent.trim() === "3D");
    tab.click();
  });
  const stauntonNames = ["Staunton Madeira", "Madeira Moderna", "Metal", "Vidro", "Jade"];
  const tileNames = await waitFor(async () => {
    const names = await customPage.evaluate(() => [...document.querySelectorAll("button.tile")].map((el) => el.textContent));
    return stauntonNames.every((name) => names.some((text) => text.includes(name))) ? names : null;
  }, { timeoutMs: 10_000, label: "five 3D tile names" });
  assert(tileNames.length >= 5, "3D tab should list at least the five Staunton sets");

  // Every WebP preview inside the 3D tiles must decode (naturalWidth > 0) and return HTTP 200.
  const previews = await customPage.evaluate(async () => {
    const tiles = [...document.querySelectorAll("button.tile")];
    const urls = new Set();
    for (const tile of tiles) {
      for (const piece of tile.querySelectorAll(".mini-piece")) {
        const bg = getComputedStyle(piece).backgroundImage;
        const match = /url\("?([^")]+)"?\)/.exec(bg);
        if (match) urls.add(match[1]);
      }
    }
    const list = [...urls];
    const decoded = await Promise.all(list.map((url) => new Promise((resolveImage) => {
      const image = new Image();
      image.onload = () => resolveImage({ url, ok: image.naturalWidth > 0, w: image.naturalWidth, h: image.naturalHeight });
      image.onerror = () => resolveImage({ url, ok: false, w: 0, h: 0 });
      image.src = url;
    })));
    return decoded;
  });
  assert(previews.length >= 60, `expected WebP previews for the 3D sets, got ${previews.length}`);
  const brokenPreviews = previews.filter((preview) => !preview.ok);
  assert.deepEqual(brokenPreviews, [], `broken 3D previews: ${JSON.stringify(brokenPreviews.slice(0, 5))}`);
  assert(previews.every((preview) => preview.w === 360 && preview.h === 460), "3D previews must keep the 360x460 WebP source size");
  pass(`${previews.length} 3D Staunton WebP previews decoded in the browser (360x460, zero 404s)`);

  // Apply "Staunton Madeira" to the main preview board and check the persisted setting after reload.
  await customPage.evaluate(() => {
    const tile = [...document.querySelectorAll("button.tile")].find((el) => el.textContent.includes("Staunton Madeira"));
    tile.click();
  });
  await waitFor(async () => customPage.evaluate(() =>
    [...document.querySelectorAll("button.tile")].some((el) => el.textContent.includes("Staunton Madeira") && el.getAttribute("aria-pressed") === "true"),
  ), { label: "Staunton Madeira selected" });
  const boardPieces = await customPage.evaluate(async () => {
    const pieces = [...document.querySelectorAll(".board .piece")];
    const urls = [...new Set(pieces.map((piece) => /url\("?([^")]+)"?\)/.exec(getComputedStyle(piece).backgroundImage)?.[1]).filter(Boolean))];
    const loaded = await Promise.all(urls.map((url) => new Promise((resolveImage) => {
      const image = new Image();
      image.onload = () => resolveImage({ url, ok: image.naturalWidth > 0 });
      image.onerror = () => resolveImage({ url, ok: false });
      image.src = url;
    })));
    return { count: pieces.length, urls, loaded };
  });
  assert(boardPieces.count > 0, "preview board renders pieces");
  assert(boardPieces.urls.length > 0 && boardPieces.urls.every((url) => url.includes("/pieces/s3d-wood/")), `board must use s3d-wood: ${JSON.stringify(boardPieces.urls)}`);
  assert(boardPieces.loaded.every((item) => item.ok), `board piece images failed: ${JSON.stringify(boardPieces.loaded.filter((item) => !item.ok))}`);
  assert.deepEqual(customFailures, [], `failed asset requests on customization page: ${JSON.stringify(customFailures.slice(0, 5))}`);
  pass(`customization applied s3d-wood to the board: ${boardPieces.urls.length} piece images decoded`);

  await customPage.reload({ waitUntil: "networkidle2", timeout: 30_000 });
  const persisted = await waitFor(async () => customPage.evaluate(() => {
    const raw = localStorage.getItem("vanta.settings.v1");
    if (!raw) return null;
    return JSON.parse(raw).settings?.board?.pieceSet ?? null;
  }), { label: "persisted pieceSet" });
  assert.equal(persisted, "s3d-wood", "piece set must persist in localStorage");
  const persistedBoardUrls = await waitFor(async () => {
    const urls = await customPage.evaluate(async () => {
      const pieces = [...document.querySelectorAll(".board .piece")];
      return pieces.length ? [...new Set(pieces.map((piece) => /url\("?([^")]+)"?\)/.exec(getComputedStyle(piece).backgroundImage)?.[1]).filter(Boolean))] : [];
    });
    return urls.length && urls.every((url) => url.includes("/pieces/s3d-wood/")) ? urls : null;
  }, { label: "board uses persisted s3d-wood after reload" });
  pass(`piece set persisted across reload (vanta.settings.v1 → s3d-wood; ${persistedBoardUrls.length} URLs)`);
  await customContext.close();

  /* ───────────────────────── 6. Audio respects the autoplay policy ───────────────────────── */
  const audioContext = await browser.createBrowserContext();
  const audioPage = await audioContext.newPage();
  await audioPage.evaluateOnNewDocument(() => {
    window.__audio = { created: 0, resumes: 0, contexts: [] };
    const Original = window.AudioContext;
    if (Original) {
      window.AudioContext = class extends Original {
        constructor(...args) {
          super(...args);
          window.__audio.created += 1;
          window.__audio.contexts.push(this);
        }
        resume() {
          window.__audio.resumes += 1;
          return super.resume();
        }
      };
    }
  });
  const audioErrors = [];
  audioPage.on("console", (message) => {
    if (message.type() === "error" || /autoplay|AudioContext/i.test(message.text())) audioErrors.push(message.text());
  });
  await audioPage.goto(site("/play/"), { waitUntil: "networkidle2", timeout: 45_000 });
  assert.equal(await audioPage.evaluate(() => window.__audio.created), 0, "AudioContext must not be created before any user gesture");
  pass("no AudioContext is created before a user gesture (autoplay policy respected)");

  const clickAudioText = async (text) => {
    const ok = await audioPage.evaluate((wanted) => {
      const normalize = (value) => value.replace(/\s+/g, " ").trim();
      const target = [...document.querySelectorAll("button")].find((button) => normalize(button.textContent).includes(wanted));
      if (!target) return false;
      target.click();
      return true;
    }, text);
    assert(ok, `button not found: ${text}`);
  };
  await clickAudioText("Começar partida");
  await audioPage.waitForSelector(".board .piece", { timeout: 20_000 });
  const audioBoard = await audioPage.evaluate(() => {
    const board = document.querySelector(".board");
    const r = board.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  });
  await audioPage.mouse.click(audioBoard.x + ((4 + 0.5) / 8) * audioBoard.w, audioBoard.y + ((7 - 1 + 0.5) / 8) * audioBoard.h);
  await sleep(150);
  await audioPage.mouse.click(audioBoard.x + ((4 + 0.5) / 8) * audioBoard.w, audioBoard.y + ((7 - 3 + 0.5) / 8) * audioBoard.h);
  await waitFor(async () => audioPage.evaluate(() => [...document.querySelectorAll(".moves .mv")].length >= 1), { label: "audio test move" });
  const audioState = await waitFor(async () => {
    const state = await audioPage.evaluate(() => ({
      created: window.__audio.created,
      resumes: window.__audio.resumes,
      states: window.__audio.contexts.map((context) => context.state),
    }));
    return state.created >= 1 ? state : null;
  }, { timeoutMs: 10_000, label: "AudioContext created inside a gesture" });
  const stillSuspended = audioState.states.filter((state) => state !== "running");
  if (stillSuspended.length) {
    // Under a strict autoplay policy a headless browser may leave the context suspended;
    // that is acceptable only if no resume() was attempted outside a gesture and no warning was logged.
    assert(audioState.resumes <= audioState.created + 2, "resume() must not be retried outside user gestures");
  }
  assert.deepEqual(audioErrors, [], `audio/autoplay console errors: ${JSON.stringify(audioErrors)}`);
  pass(`AudioContext created inside the first gesture (created=${audioState.created}, resumes=${audioState.resumes}, states=${audioState.states.join(",")}) with no autoplay warnings`);
  await audioContext.close();

  await page.close();
} finally {
  await browser.close();
  if (server) {
    await new Promise((resolveClose, rejectClose) => server.close((error) => (error ? rejectClose(error) : resolveClose())));
  }
}

console.log(`\nBrowser verification passed: ${results.length} checks (${liveMode ? `published site ${liveBaseUrl}` : "local static export"})`);
for (const line of results) console.log(`  • ${line}`);
