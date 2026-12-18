/** Real Chromium checks: serves out/ by default; VANTA_TEST_URL opts into a published site.
 * NEXT_PUBLIC_BASE_PATH=/VANTA-CHESS CHROME_BIN=/usr/bin/google-chrome node scripts/verify-training-browser.mjs
 * VANTA_TEST_URL=https://thatdp.github.io/VANTA-CHESS CHROME_BIN=/usr/bin/google-chrome node scripts/verify-training-browser.mjs
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep, extname } from "node:path";
import puppeteer from "puppeteer-core";
import { Chess } from "chess.js";
import puzzles from "../src/features/training/puzzles.json" with { type: "json" };
// With no URL, serve the production export. A URL explicitly opts into live verification.
const basePath = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").replace(/\/$/, "");
const root = resolve("out");
const mime = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".png": "image/png",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".json": "application/json",
};
const server = process.env.VANTA_TEST_URL
  ? null
  : createServer(async (req, res) => {
      try {
        let pathname = decodeURIComponent(
          new URL(req.url, "http://localhost").pathname,
        );
        if (basePath && !pathname.startsWith(basePath + "/")) {
          res.writeHead(404).end();
          return;
        }
        pathname = pathname.slice(basePath.length);
        if (pathname.endsWith("/")) pathname += "index.html";
        const file = resolve(root, "." + pathname);
        if (!file.startsWith(root + sep)) {
          res.writeHead(403).end();
          return;
        }
        const body = await readFile(file);
        res.writeHead(200, {
          "content-type": mime[extname(file)] ?? "application/octet-stream",
        });
        res.end(req.method === "HEAD" ? undefined : body);
      } catch {
        res.writeHead(404).end();
      }
    });
if (server)
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
const base =
  process.env.VANTA_TEST_URL?.replace(/\/$/, "") ??
  `http://127.0.0.1:${server.address().port}${basePath}`;
const evidence =
  process.env.VANTA_EVIDENCE_DIR ?? ".arena/evidencias/treino-visual";
const executablePath = process.env.CHROME_BIN ?? "/tmp/chromium";
const userDataDir = await mkdtemp(join(tmpdir(), "vanta-training-chrome-"));
const launchBrowser = () =>
  puppeteer.launch({
    executablePath,
    userDataDir,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
    env: {
      ...process.env,
      LD_LIBRARY_PATH:
        process.env.LD_LIBRARY_PATH ?? "/tmp/vanta-chromium-libs/lib",
    },
  });
let browser = await launchBrowser();
const faults = [];
async function newTrackedPage() {
  const nextPage = await browser.newPage();
  nextPage.on("pageerror", (e) => faults.push(e.message));
  return nextPage;
}
let page = await newTrackedPage();
async function text() {
  return page.$eval("body", (e) => e.innerText);
}
async function clickButton(name) {
  const ok = await page.evaluate((s) => {
    const b = [...document.querySelectorAll("button")].find(
      (e) => e.textContent.trim() === s && !e.disabled,
    );
    if (!b) return false;
    b.click();
    return true;
  }, name);
  assert.ok(ok, `button ${name}`);
}
async function labelClick(name) {
  const ok = await page.evaluate((s) => {
    const label = [...document.querySelectorAll("label")].find((e) =>
      e.textContent.trim().startsWith(s),
    );
    const input = label?.querySelector("input");
    if (!input) return false;
    input.click();
    return true;
  }, name);
  assert.ok(ok, `checkbox ${name}`);
}
async function byText(value) {
  await page.waitForFunction(
    (s) => document.body.innerText.includes(s),
    {},
    value,
  );
}
async function init() {
  await page.goto(base + "/training/", { waitUntil: "networkidle0" });
  await page.waitForFunction(
    () =>
      document.body.innerText.includes("Configurações avançadas") ||
      !!document.querySelector('[aria-label="Tabuleiro de treino"]'),
  );
  if (await page.$('[aria-label="Tabuleiro de treino"]')) {
    await clickButton("Encerrar sessão");
  }
  await byText("Configurações avançadas");
}
async function point(square, color) {
  const r = await page.$eval('[aria-label="Tabuleiro de treino"]', (e) => {
    const b = e.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  });
  const f = "abcdefgh".indexOf(square[0]),
    rank = Number(square[1]) - 1;
  return {
    x: r.x + (r.w * ((color === "w" ? f : 7 - f) + 0.5)) / 8,
    y: r.y + (r.h * ((color === "w" ? 7 - rank : rank) + 0.5)) / 8,
  };
}
async function play(move, color, drag = false) {
  const a = await point(move.from, color),
    b = await point(move.to, color);
  if (drag) {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
  } else {
    await page.mouse.click(a.x, a.y);
    await page.mouse.click(b.x, b.y);
  }
  if (move.promotion)
    await clickButton(
      { q: "Dama", r: "Torre", b: "Bispo", n: "Cavalo" }[move.promotion],
    );
}
try {
  await mkdir(evidence, { recursive: true });
  const widths = [1920, 1440, 1366, 1024, 768, 390, 360];
  for (const width of widths) {
    await page.setViewport({
      width,
      height: width <= 390 ? 844 : 900,
      deviceScaleFactor: 1,
    });
    await init();
    const dims = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      inner: innerWidth,
      main: document.querySelector(".app-main").scrollWidth,
      mainClient: document.querySelector(".app-main").clientWidth,
    }));
    assert.ok(
      dims.document <= dims.inner && dims.main <= dims.mainClient + 1,
      `overflow ${width}: ${JSON.stringify(dims)}`,
    );
    if (width >= 1024) {
      const toggle = await page.$('[aria-label="Recolher navegação"]');
      assert.ok(toggle);
      await toggle.click();
      await page.waitForSelector('[aria-label="Expandir navegação"]');
      assert.ok(
        await page.$('.rail a[aria-label="Treino"][aria-current="page"]'),
      );
      await page.click('[aria-label="Expandir navegação"]');
    }
    const navSelector = width >= 1024 ? ".rail" : ".bottom-nav";
    const trainingLink = await page.$(`${navSelector} a[href$="/training/"]`);
    assert.ok(trainingLink, `Treino link ${width}`);
    assert.equal(
      await trainingLink.evaluate((e) => e.getAttribute("aria-current")),
      "page",
    );
    for (const label of ["Fácil", "Intermediário", "Difícil", "Especialista"])
      assert.ok(await page.$(`button[aria-label="Iniciar treino ${label}"]`));
    await page.screenshot({ path: `${evidence}/config-${width}.png` });
    await page.click(".training-advanced summary");
    const outside = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          ".training-page input, .training-page select, .training-page button, .training-page h2, .training-page label",
        ),
      ]
        .filter((e) => {
          const r = e.getBoundingClientRect();
          return r.width && (r.left < 0 || r.right > innerWidth + 1);
        })
        .map((e) => e.textContent),
    );
    assert.deepEqual(outside, [], `controls overflow ${width}`);
    await page.$eval("#training-custom", (e) =>
      e.scrollIntoView({ block: "start" }),
    );
    await page.screenshot({ path: `${evidence}/personalizado-${width}.png` });
    await page.click(".training-advanced summary");
    await clickButton("Começar");
    await page.waitForSelector('[aria-label="Tabuleiro de treino"]');
    const box = await page.$eval('[aria-label="Tabuleiro de treino"]', (e) => {
      const r = e.getBoundingClientRect();
      return { x: r.x, y: r.y, right: r.right, bottom: r.bottom, w: r.width };
    });
    assert.ok(
      box.x >= 0 && box.y >= 0 && box.right <= width + 1 && box.w > 0,
      `board ${width}: ${JSON.stringify(box)}`,
    );
    await page.screenshot({ path: `${evidence}/exercicio-${width}.png` });
    if (width <= 390) {
      const reachable = await page.evaluate(() => {
        const nav = document.querySelector(".bottom-nav");
        return [...nav.querySelectorAll("a")].every((link) => {
          link.scrollIntoView({ block: "nearest", inline: "nearest" });
          const r = link.getBoundingClientRect(),
            n = nav.getBoundingClientRect();
          return r.left >= n.left - 1 && r.right <= n.right + 1;
        });
      });
      assert.ok(reachable, `mobile nav ${width}`);
    }
    console.log("layout", width, "ok", JSON.stringify(box));
  }
  await page.setViewport({ width: 1440, height: 900 });
  await init();
  for (const name of ["Intermediário", "Difícil", "Especialista"]) {
    await labelClick("Fácil");
    await labelClick(name);
    const body = await text();
    assert.match(body, /\d+ problemas correspondem/);
    await clickButton("Começar");
    await byText(`${name} · rating`);
    await clickButton("Encerrar sessão");
    await labelClick(name);
    await labelClick("Fácil");
  }
  // Quick start ignores custom filters without deleting them.
  await labelClick("advantage");
  await page.click('[aria-label="Iniciar treino Especialista"]');
  await byText("Especialista · rating");
  const quick = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vanta.training.session.v1")),
  );
  assert.deepEqual(quick.active.difficulties, [3]);
  assert.deepEqual(quick.active.themes, []);
  await clickButton("Encerrar sessão");
  await labelClick("advantage");
  // Multi-theme filters and no matching difficulty.
  await labelClick("advantage");
  await labelClick("endgame");
  await byText("problemas correspondem");
  let count = await page.$eval("button.btn-primary", (e) => e.disabled);
  assert.equal(count, false);
  await labelClick("advantage");
  await labelClick("endgame");
  await page.click(".training-advanced summary");
  await labelClick("Misturar ordem");
  await labelClick("Repetir problemas com erro ou desistência");
  await clickButton("Começar");
  await page.waitForSelector('[aria-label="Tabuleiro de treino"]');
  const puzzle = puzzles.find((p) => p.rating < 1200),
    line = puzzle.moves.split(" "),
    chess = new Chess(puzzle.fen),
    setup = line[0];
  chess.move({
    from: setup.slice(0, 2),
    to: setup.slice(2, 4),
    promotion: setup[4],
  });
  const color = chess.turn();
  // An illegal drag is blocked by the shared board, and does not count as a wrong legal move.
  const source = chess.moves({ verbose: true })[0].from;
  const illegal = "abcdefgh"
    .split("")
    .flatMap((f) => "12345678".split("").map((r) => f + r))
    .find(
      (to) =>
        to !== source &&
        !chess
          .moves({ square: source, verbose: true })
          .some((m) => m.to === to),
    );
  await play({ from: source, to: illegal }, color, true);
  await byText("Lance ilegal.");
  const wrong = chess
    .moves({ verbose: true })
    .find(
      (m) =>
        m.from + m.to + (m.promotion ?? "") !== line[1] &&
        !m.san.endsWith("#") &&
        !m.promotion,
    );
  assert.ok(wrong);
  await play(wrong, color, true);
  await byText("Lance legal, mas não corresponde");
  await clickButton("Dica");
  assert.ok(await page.$(".board .arrows line"));
  for (let i = 1; i < line.length; i += 2) {
    const good = line[i];
    await play(
      { from: good.slice(0, 2), to: good.slice(2, 4), promotion: good[4] },
      color,
    );
    if (i + 2 < line.length) await byText("Resposta:");
  }
  await byText("Resolvido!");
  await clickButton("Próximo");
  await byText("TREINO · 2/");
  await clickButton("Voltar");
  await byText("TREINO · 1/");
  await clickButton("Próximo");
  await clickButton("Revelar solução");
  await byText("Linha publicada pela fonte:");
  await clickButton("Próximo");
  await clickButton("Desistir");
  await clickButton("Próximo");
  await clickButton("Desistir");
  await clickButton("Próximo");
  await clickButton("Desistir");
  await clickButton("Próximo");
  await byText("TREINO · 6/");
  await clickButton("Reiniciar");
  await byText("Encontre o melhor lance.");
  await clickButton("Encerrar sessão");
  await byText("Progresso e histórico");
  let stored = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vanta.training.progress.v2")),
  );
  assert.ok(stored.length >= 3);
  const solved = stored.find(
    (e) => e.id === puzzle.id && e.result === "resolvido",
  );
  assert.equal(solved.errors, 1);
  assert.equal(solved.hinted, true);
  await page.reload({ waitUntil: "networkidle0" });
  await byText("Histórico recente");
  assert.ok((await text()).includes(puzzle.id));
  // Resume the exact in-progress attempt across reload and closing/reopening the tab.
  await page.reload({ waitUntil: "networkidle0" });
  await byText("Configurações avançadas");
  await page.click(".training-advanced summary");
  await page.evaluate(() => {
    const s = [...document.querySelectorAll("label")]
      .find((e) => e.textContent.includes("Tempo por problema"))
      .querySelector("select");
    s.value = "60";
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await clickButton("Começar");
  await page.waitForSelector('[aria-label="Tabuleiro de treino"]');
  let snapshot = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vanta.training.session.v1")),
  );
  assert.ok(
    snapshot?.sessionId &&
      snapshot.items[snapshot.position].status === "playing",
  );
  const resumeIdentity = {
    id: snapshot.sessionId,
    attempt: snapshot.items[snapshot.position].attemptId,
    started: snapshot.items[snapshot.position].started,
    sessionStart: snapshot.sessionStart,
    fen: snapshot.items[snapshot.position].fen,
  };
  assert.equal(snapshot.active.perPuzzle, 60);
  await page.reload({ waitUntil: "networkidle0" });
  await byText("TREINO · 1/5");
  snapshot = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vanta.training.session.v1")),
  );
  assert.equal(snapshot.sessionId, resumeIdentity.id);
  assert.equal(snapshot.items[0].attemptId, resumeIdentity.attempt);
  assert.equal(snapshot.items[0].started, resumeIdentity.started);
  assert.equal(snapshot.sessionStart, resumeIdentity.sessionStart);
  assert.equal(snapshot.active.perPuzzle, 60);
  assert.equal(snapshot.items[0].fen, resumeIdentity.fen);
  const sessions = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vanta.training.sessions.v1")),
  );
  assert.ok(sessions.find((s) => s.id === resumeIdentity.id).resumes >= 1);
  await page.close();
  await browser.close();
  browser = await launchBrowser();
  page = await newTrackedPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(base + "/training/", { waitUntil: "networkidle0" });
  await page.waitForFunction(() =>
    document.body.innerText.includes("TREINO · 1/5"),
  );
  const reopenedSnapshot = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("vanta.training.session.v1")),
  );
  assert.equal(reopenedSnapshot.sessionId, resumeIdentity.id);
  assert.equal(reopenedSnapshot.active.perPuzzle, 60);
  await page.evaluate(() => {
    window.__realNow = Date.now;
    Date.now = () => window.__realNow() + 61000;
  });
  await byText("Tempo esgotado.");
  await page.evaluate(() => (Date.now = window.__realNow));
  await page.click("button.btn-ghost");
  await page.close();
  page = await newTrackedPage();
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(base + "/training/", { waitUntil: "networkidle0" });
  await page.waitForFunction(() =>
    document.body.innerText.includes("Configurações avançadas"),
  );
  assert.equal(
    await page.evaluate(() =>
      localStorage.getItem("vanta.training.session.v1"),
    ),
    null,
  );
  assert.ok(
    (
      await page.evaluate(() =>
        JSON.parse(localStorage.getItem("vanta.training.sessions.v1")),
      )
    ).some((s) => s.id === resumeIdentity.id && s.status === "abandoned"),
  );
  // Full total and per-puzzle timer callbacks, with the clock advanced in the browser.
  await page.click(".training-advanced summary");
  await page.evaluate(() => {
    const s = [...document.querySelectorAll("label")]
      .find((e) => e.textContent.includes("Tempo por problema"))
      .querySelector("select");
    s.value = "60";
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await clickButton("Começar");
  await page.evaluate(() => {
    window.__realNow = Date.now;
    Date.now = () => window.__realNow() + 61000;
  });
  await byText("Tempo esgotado.");
  await page.evaluate(() => (Date.now = window.__realNow));
  await clickButton("Encerrar sessão");
  await page.click(".training-advanced summary");
  await page.evaluate(() => {
    for (const label of document.querySelectorAll("label"))
      if (label.textContent.includes("Tempo total")) {
        const s = label.querySelector("select");
        s.value = "60";
        s.dispatchEvent(new Event("change", { bubbles: true }));
      }
  });
  await clickButton("Começar");
  await page.evaluate(() => {
    window.__realNow = Date.now;
    Date.now = () => window.__realNow() + 61000;
  });
  await byText("Sessão concluída");
  await page.evaluate(() => (Date.now = window.__realNow));
  // Indefinite mode and the hint/reveal switches have real effects.
  await page.reload({ waitUntil: "networkidle0" });
  await byText("Configurações avançadas");
  await labelClick("Quantidade indeterminada");
  await page.click(".training-advanced summary");
  await labelClick("Permitir dicas");
  await labelClick("Permitir revelar solução");
  await clickButton("Começar");
  await byText("TREINO · 1/∞");
  assert.equal(
    await page.evaluate(() =>
      [...document.querySelectorAll("button")].some(
        (b) => b.textContent.trim() === "Dica",
      ),
    ),
    false,
  );
  await clickButton("Desistir");
  assert.equal((await text()).includes("Linha publicada:"), false);
  await clickButton("Próximo");
  await byText("TREINO · 2/∞");
  await clickButton("Encerrar sessão");
  // A finite session finishes after its final exercise without repeating by default.
  await page.reload({ waitUntil: "networkidle0" });
  await byText("Configurações avançadas");
  await clickButton("Começar");
  for (let i = 0; i < 5; i++) {
    await clickButton("Desistir");
    await clickButton(i === 4 ? "Concluir sessão" : "Próximo");
  }
  await byText("Sessão concluída");
  assert.ok(
    (
      await page.evaluate(() =>
        JSON.parse(localStorage.getItem("vanta.training.sessions.v1")),
      )
    ).some((s) => s.status === "completed"),
  );
  // Populated history and expanded settings also fit all required widths.
  for (const width of widths) {
    await page.setViewport({ width, height: width <= 390 ? 844 : 900 });
    await page.goto(base + "/training/", { waitUntil: "networkidle0" });
    await byText("Histórico recente");
    await page.$eval("#training-history", (e) =>
      e.scrollIntoView({ block: "start" }),
    );
    const size = await page.$eval(".app-main", (e) => ({
      scroll: e.scrollWidth,
      client: e.clientWidth,
    }));
    assert.ok(size.scroll <= size.client + 1, `history overflow ${width}`);
    await page.screenshot({ path: `${evidence}/historico-${width}.png` });
  }
  await page.setViewport({ width: 1440, height: 900 });
  // Exercise the eight actual navigation links without modifying the online backend.
  for (const href of [
    "/training/",
    "/",
    "/play/",
    "/online/",
    "/analysis/",
    "/history/",
    "/customize/",
    "/settings/",
  ]) {
    await page.goto(base + "/training/", { waitUntil: "networkidle0" });
    await byText("Configurações avançadas");
    const target = href === "/" ? "/" : href.slice(0, -1);
    const ok = await page.evaluate((h) => {
      const norm = (x) =>
        x.replace(/^\/VANTA-CHESS/, "").replace(/\/$/, "") || "/";
      const link = [...document.querySelectorAll("nav.rail a")].find(
        (a) => norm(new URL(a.href).pathname) === norm(h),
      );
      if (!link) return false;
      link.click();
      return true;
    }, target);
    assert.ok(ok, `nav ${href}`);
    await page.waitForFunction(
      (path) => {
        const norm = (x) =>
          x.replace(/^\/VANTA-CHESS/, "").replace(/\/$/, "") || "/";
        return norm(location.pathname) === norm(path);
      },
      {},
      href,
    );
  }
  // Follow Treino from the home page in desktop/collapsed and mobile navigation.
  for (const width of [1440, 390, 360]) {
    await page.setViewport({ width, height: 900 });
    await page.goto(base + "/", { waitUntil: "networkidle0" });
    if (width === 1440) await page.click('[aria-label="Recolher navegação"]');
    const nav = width === 1440 ? ".rail" : ".bottom-nav";
    await page.click(`${nav} a[href$="/training/"]`);
    await byText("Treine seu");
    assert.ok(
      await page.$(`${nav} a[aria-current="page"][href$="/training/"]`),
    );
  }
  await page.setViewport({ width: 1440, height: 900 });
  await page.goto(base + "/analysis/", { waitUntil: "networkidle0" });
  await page.waitForSelector('[aria-label="Tabuleiro de análise"]');
  await clickButton("Detalhada");
  await byText("Execute uma revisão");
  assert.ok(await page.$(".detail-workspace"));
  await clickButton("Simples");
  await byText("Jogue um lance no tabuleiro");
  console.log(
    "navigation, analysis modes, interaction, illegal/legal moves, retry queue, history, persistence and timers ok",
  );
  assert.deepEqual(faults, []);
  console.log("page errors: 0");
} finally {
  await browser.close();
  await rm(userDataDir, { recursive: true, force: true });
  if (server) await new Promise((resolve) => server.close(resolve));
}
