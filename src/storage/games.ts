import { buildPgn, pgnDate, type ParsedGame } from "@/core/chess/pgn";
import { START_FEN } from "@/core/chess/position";
import type { Color, GameResult, Termination } from "@/core/chess/types";
import type { GameState } from "@/core/controller/types";
import { getLevel } from "@/engine/levels";
import { withStore } from "./idb";

export type StoredMode = "engine" | "local" | "imported";

export interface StoredGame {
  id: string;
  createdAt: number;
  endedAt: number;
  durationMs: number;
  mode: StoredMode;
  playerColor: Color | null;
  result: GameResult;
  termination: Termination | "unknown";
  white: string;
  black: string;
  engineLevel: number | null;
  engineElo: number | null;
  timeControl: string | null;
  startFen: string;
  sans: string[];
  ucis: string[];
  pgn: string;
  plies: number;
}

export const TERMINATION_LABEL: Record<StoredGame["termination"], string> = {
  checkmate: "Xeque-mate",
  stalemate: "Afogamento",
  "insufficient-material": "Material insuficiente",
  "threefold-repetition": "Tripla repetição",
  "fifty-move": "Regra dos 50 lances",
  resignation: "Abandono",
  timeout: "Tempo esgotado",
  abandoned: "Abandonada",
  agreement: "Acordo",
  unknown: "—",
};

export function timeControlLabel(initialSec: number, incrementSec: number): string | null {
  if (initialSec <= 0) return null;
  const m = initialSec / 60;
  const base = Number.isInteger(m) ? `${m}` : `${initialSec}s`;
  return `${base}+${incrementSec}`;
}

export function pgnFromState(state: GameState): string {
  const { config } = state;
  const outcome = state.outcome;
  const level = config.mode === "engine" ? getLevel(config.engineLevel) : null;
  return buildPgn({
    headers: {
      Event:
        config.mode === "engine"
          ? `VANTA CHESS · vs Stockfish (${level?.name})`
          : "VANTA CHESS · Partida local",
      Site: "VANTA CHESS",
      Date: pgnDate(state.startedAt),
      Round: "-",
      White: config.whiteName,
      Black: config.blackName,
      TimeControl:
        config.timeControl.initialSec > 0
          ? `${config.timeControl.initialSec}+${config.timeControl.incrementSec}`
          : "-",
      ...(outcome ? { Termination: TERMINATION_LABEL[outcome.termination] } : {}),
      Annotator: "VANTA CHESS",
    },
    startFen: config.startFen,
    sans: state.moves.map((m) => m.san),
    result: outcome?.result ?? "*",
  });
}

export function storedFromState(state: GameState): StoredGame | null {
  if (!state.outcome || state.moves.length === 0) return null;
  const { config, outcome } = state;
  const endedAt = state.endedAt ?? Date.now();
  const sans = state.moves.map((m) => m.san);
  const tc = timeControlLabel(config.timeControl.initialSec, config.timeControl.incrementSec);
  const level = config.mode === "engine" ? getLevel(config.engineLevel) : null;
  const pgn = pgnFromState(state);
  return {
    id: state.id,
    createdAt: state.startedAt,
    endedAt,
    durationMs: Math.max(0, endedAt - state.startedAt),
    mode: config.mode,
    playerColor: config.mode === "engine" ? config.playerColor : null,
    result: outcome.result,
    termination: outcome.termination,
    white: config.whiteName,
    black: config.blackName,
    engineLevel: level?.id ?? null,
    engineElo: level?.elo ?? null,
    timeControl: tc,
    startFen: config.startFen,
    sans,
    ucis: state.moves.map((m) => m.uci),
    pgn,
    plies: sans.length,
  };
}

const newId = () => "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export function storedFromParsed(p: ParsedGame): StoredGame {
  const created = parseDate(p.headers.Date) ?? Date.now();
  const sans = p.moves.map((m) => m.san);
  const pgn = buildPgn({
    headers: { ...p.headers },
    startFen: p.startFen,
    sans,
    result: p.result,
  });
  return {
    id: newId(),
    createdAt: created,
    endedAt: created,
    durationMs: 0,
    mode: "imported",
    playerColor: null,
    result: p.result,
    termination: "unknown",
    white: p.headers.White ?? "Brancas",
    black: p.headers.Black ?? "Pretas",
    engineLevel: null,
    engineElo: null,
    timeControl: p.headers.TimeControl ?? null,
    startFen: p.startFen || START_FEN,
    sans,
    ucis: p.moves.map((m) => m.uci),
    pgn,
    plies: sans.length,
  };
}

function parseDate(d?: string): number | null {
  if (!d) return null;
  const m = /^(\d{4})\.(\d{2}|\?\?)\.(\d{2}|\?\?)$/.exec(d);
  if (!m) return null;
  const t = new Date(Number(m[1]), m[2] === "??" ? 0 : Number(m[2]) - 1, m[3] === "??" ? 1 : Number(m[3])).getTime();
  return Number.isNaN(t) ? null : t;
}

export const gameRepository = {
  async save(game: StoredGame): Promise<void> {
    await withStore("readwrite", (s) => s.put(game));
  },
  async saveMany(list: StoredGame[]): Promise<void> {
    for (const g of list) await withStore("readwrite", (s) => s.put(g));
  },
  async get(id: string): Promise<StoredGame | undefined> {
    return withStore<StoredGame | undefined>("readonly", (s) => s.get(id));
  },
  async all(): Promise<StoredGame[]> {
    const list = await withStore<StoredGame[]>("readonly", (s) => s.getAll());
    return list.sort((a, b) => b.createdAt - a.createdAt);
  },
  async remove(id: string): Promise<void> {
    await withStore("readwrite", (s) => s.delete(id));
  },
  async clear(): Promise<void> {
    await withStore("readwrite", (s) => s.clear());
  },
};
