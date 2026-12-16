import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseBestMove, parseInfo } from "@/engine/uci";

const require = createRequire(import.meta.url);
const stockfish = require("stockfish") as { findEngine(k: string): string };
const publicEngineDir = fileURLToPath(new URL("../public/engine/", import.meta.url));

/** Executa o mesmo binário (lite single-thread) em um processo Node e coleta as linhas até `until`. */
function run(commands: string[], until: RegExp): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const enginePath = (require("stockfish") as { findEngine(k: string): string }).findEngine("lite-single");
    const child = spawn(process.execPath, [enginePath], { stdio: "pipe" });
    const lines: string[] = [];
    let buf = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Stockfish não respondeu a tempo"));
    }, 50_000);
    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      const parts = buf.split("\n");
      buf = parts.pop() ?? "";
      for (const l of parts.map((x) => x.trim()).filter(Boolean)) {
        lines.push(l);
        if (until.test(l)) {
          clearTimeout(timer);
          child.kill();
          resolve(lines);
          return;
        }
      }
    });
    child.on("error", reject);
    child.stdin.write(commands.join("\n") + "\n");
  });
}

describe("Stockfish 19 assets served to browser workers", () => {
  it("includes the matching WASM sidecar and asm fallback", () => {
    const liteEnginePath = stockfish.findEngine("lite-single");
    const packageDir = dirname(liteEnginePath);
    const browserWrapper = readFileSync(join(publicEngineDir, "stockfish.js"));
    const browserWasm = readFileSync(join(publicEngineDir, "stockfish.wasm"));
    const browserFallback = readFileSync(join(publicEngineDir, "stockfish-asm.js"));
    const license = readFileSync(join(publicEngineDir, "COPYING.txt"));
    const sourceArchive = readFileSync(join(publicEngineDir, "stockfish.js-v19.0.2-source.tar.gz"));
    const notice = readFileSync(join(publicEngineDir, "STOCKFISH-19.0.2-NOTICE.txt"), "utf8");

    expect(browserWrapper).toEqual(readFileSync(liteEnginePath));
    expect(browserWasm.subarray(0, 4)).toEqual(Buffer.from([0x00, 0x61, 0x73, 0x6d]));
    expect(browserWasm).toEqual(readFileSync(join(packageDir, "stockfish-19-lite-single.wasm")));
    expect(browserFallback).toEqual(readFileSync(stockfish.findEngine("asm")));
    expect(license.toString("utf8")).toBe(readFileSync(join(packageDir, "..", "Copying.txt"), "utf8").replace(/\r\n/g, "\n"));
    expect(license.toString("utf8")).toContain("GNU GENERAL PUBLIC LICENSE");
    expect(sourceArchive.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    expect(notice).toContain("6ab3d63f7fe06d609b113f1caff2eac039542843");
  });
});

describe("Stockfish 19 in Node.js (real WASM engine)", () => {
  it("responde ao protocolo UCI", async () => {
    const lines = await run(["uci"], /^uciok/);
    expect(lines.some((l) => l.startsWith("id name Stockfish"))).toBe(true);
    expect(lines.some((l) => l.includes("option name UCI_Elo"))).toBe(true);
    expect(lines.some((l) => l.includes("option name Skill Level"))).toBe(true);
  });

  it("encontra mate em 1 e reporta a pontuação do ponto de vista das brancas", async () => {
    const fen = "6k1/5ppp/8/8/8/8/8/R5K1 w - - 0 1"; // Ra8#
    const lines = await run(["uci", "isready", `position fen ${fen}`, "go depth 8"], /^bestmove/);
    expect(parseBestMove(lines[lines.length - 1])?.best).toBe("a1a8");
    const infos = lines.map((l) => parseInfo(l, "w")).filter((x) => x !== null);
    expect(infos.length).toBeGreaterThan(0);
    expect(infos[infos.length - 1]?.score).toEqual({ type: "mate", value: 1 });
  });

  it("limita a força quando UCI_LimitStrength está ativo e aceita MultiPV", async () => {
    const lines = await run(
      [
        "uci",
        "setoption name UCI_LimitStrength value true",
        "setoption name UCI_Elo value 1350",
        "setoption name MultiPV value 3",
        "isready",
        "position startpos",
        "go depth 6",
      ],
      /^bestmove/,
    );
    const multi = new Set(lines.map((l) => parseInfo(l, "w")?.multipv).filter(Boolean));
    expect(multi.has(1)).toBe(true);
    expect(parseBestMove(lines[lines.length - 1])?.best).toMatch(/^[a-h][1-8][a-h][1-8]/);
  });
});
