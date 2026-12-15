import { Chess } from "chess.js";
import type { GameResult, MoveRecord } from "./types";
import { START_FEN, recordFromMove, turnOf } from "./position";

export type PgnHeaders = Record<string, string>;

export interface ParsedGame {
  headers: PgnHeaders;
  startFen: string;
  moves: MoveRecord[];
  result: GameResult;
}

export function pgnDate(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}

const ROSTER = ["Event", "Site", "Date", "Round", "White", "Black", "Result"];

export function formatHeaders(headers: PgnHeaders): string {
  const keys = [
    ...ROSTER.filter((k) => k in headers),
    ...Object.keys(headers).filter((k) => !ROSTER.includes(k)),
  ];
  return keys
    .map((k) => `[${k} "${String(headers[k]).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"]`)
    .join("\n");
}

/** Texto de lances numerados ("1. e4 e5 2. Nf3"). */
export function formatMovetext(startFen: string, sans: readonly string[]): string {
  const blackFirst = turnOf(startFen) === "b";
  const startNumber = Number(startFen.split(" ")[5]) || 1;
  const parts: string[] = [];
  sans.forEach((san, i) => {
    const isWhite = blackFirst ? i % 2 === 1 : i % 2 === 0;
    const moveNo = startNumber + Math.floor((i + (blackFirst ? 1 : 0)) / 2);
    if (isWhite) parts.push(`${moveNo}. ${san}`);
    else if (i === 0) parts.push(`${moveNo}... ${san}`);
    else parts.push(san);
  });
  return parts.join(" ");
}

export function buildPgn(opts: {
  headers: PgnHeaders;
  startFen: string;
  sans: readonly string[];
  result: GameResult;
}): string {
  const headers: PgnHeaders = { ...opts.headers, Result: opts.result };
  if (opts.startFen !== START_FEN) {
    headers.SetUp = "1";
    headers.FEN = opts.startFen;
  }
  const text = formatMovetext(opts.startFen, opts.sans);
  return `${formatHeaders(headers)}\n\n${text ? text + " " : ""}${opts.result}\n`;
}

function splitGames(text: string): string[] {
  const trimmed = text.replace(/\r\n?/g, "\n").trim();
  if (!trimmed) return [];
  const chunks = trimmed.split(/\n(?=\[Event\s)/);
  return chunks.map((c) => c.trim()).filter(Boolean);
}

/** Lê um ou vários jogos de um texto PGN (linha principal). */
export function parsePgn(text: string): ParsedGame[] {
  const games: ParsedGame[] = [];
  for (const chunk of splitGames(text)) {
    try {
      const chess = new Chess();
      chess.loadPgn(chunk);
      const header = chess.header();
      const headers: PgnHeaders = {};
      for (const [k, v] of Object.entries(header)) if (v) headers[k] = v;
      const verbose = chess.history({ verbose: true });
      const moves = verbose.map((m, i) => recordFromMove(m, i + 1));
      const startFen = headers.FEN ?? START_FEN;
      const raw = headers.Result as GameResult | undefined;
      const result: GameResult =
        raw === "1-0" || raw === "0-1" || raw === "1/2-1/2" ? raw : "*";
      if (moves.length === 0 && !headers.FEN) continue;
      games.push({ headers, startFen, moves, result });
    } catch {
      /* ignora o jogo inválido */
    }
  }
  return games;
}
