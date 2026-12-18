import { Chess } from "chess.js";
import { attempt, band, moveUci, type Puzzle } from "./engine";

export interface Options {
  difficulties: number[];
  themes: string[];
  count: number | null;
  perPuzzle: number;
  total: number;
  retryWrong: boolean;
  hints: boolean;
  reveal: boolean;
  shuffle: boolean;
  repeat: boolean;
}
export const defaultOptions: Options = { difficulties: [0], themes: [], count: 5, perPuzzle: 0, total: 0, retryWrong: false, hints: true, reveal: true, shuffle: true, repeat: false };
export function filterPuzzles(puzzles: Puzzle[], options: Options) {
  return puzzles.filter(p => options.difficulties.includes(band(p.rating)) && options.themes.every(t => p.themes.split(" ").includes(t)));
}
export function shufflePuzzles(puzzles: Puzzle[], random = Math.random) {
  const result = [...puzzles];
  for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
}
export function makeQueue(pool: Puzzle[], options: Options, random = Math.random) {
  if (!pool.length) return [];
  const result: Puzzle[] = [];
  const limit = options.count ?? pool.length;
  do {
    const round = options.shuffle ? shufflePuzzles(pool, random) : pool;
    result.push(...round.slice(0, limit - result.length));
  } while (options.repeat && result.length < limit);
  return result;
}
export type Result = "resolvido" | "desistiu" | "tempo esgotado";
export interface Entry { id: string; result: Result; date: string; errors: number; elapsedMs: number; rating: number; themes: string[]; hinted: boolean; attemptId?: string; finalFen?: string; finalIndex?: number; }
export const STORAGE_KEY = "vanta.training.progress.v2";
export function parseHistory(value: string | null): Entry[] {
  try { const data: unknown = JSON.parse(value ?? "[]"); if (!Array.isArray(data)) return []; return data.filter((e): e is Entry => !!e && typeof e.id === "string" && ["resolvido", "desistiu", "tempo esgotado"].includes(e.result) && typeof e.date === "string" && Number.isFinite(Date.parse(e.date)) && Number.isFinite(e.errors) && e.errors >= 0 && Number.isFinite(e.elapsedMs) && e.elapsedMs >= 0 && Number.isFinite(e.rating) && Array.isArray(e.themes) && e.themes.every((t: unknown) => typeof t === "string") && typeof e.hinted === "boolean" && (e.attemptId === undefined || (typeof e.attemptId === "string" && !!e.attemptId)) && (e.finalFen === undefined || typeof e.finalFen === "string") && (e.finalIndex === undefined || Number.isInteger(e.finalIndex))); } catch { return []; }
}
export function summarize(entries: Entry[]) {
  const chronological = [...entries].reverse();
  let streak = 0; let best = 0;
  for (const e of chronological) { streak = e.result === "resolvido" && e.errors === 0 && !e.hinted ? streak + 1 : 0; best = Math.max(best, streak); }
  const solved = entries.filter(e => e.result === "resolvido").length;
  const clean = entries.filter(e => e.result === "resolvido" && e.errors === 0 && !e.hinted).length;
  return { attempts: entries.length, solved, clean, errors: entries.reduce((n,e) => n + e.errors, 0), accuracy: entries.length ? clean / entries.length * 100 : 0, best, averageMs: entries.length ? entries.reduce((n,e) => n + e.elapsedMs, 0) / entries.length : 0 };
}

export type Status = "playing" | "solved" | "givenup" | "timeout";
export type Exercise = { attemptId: string; puzzle: Puzzle; fen: string; index: number; status: Status; message: string; hint: boolean; hinted: boolean; errors: number; started: number; ended: number; recorded: boolean; queued: boolean; alternative?: boolean; alternativeHint?: string; alternativeOriginFen?: string; alternativeMove?: string; alternativeIndex?: number; visited: boolean };
export interface Snapshot { version: 1; sessionId: string; options: Options; active: Options; items: Exercise[]; position: number; sessionStart: number; }
export const SESSION_KEY = "vanta.training.session.v1";
export const SESSIONS_KEY = "vanta.training.sessions.v1";
export interface SessionRecord { id: string; status: "active" | "completed" | "abandoned"; resumes: number; }
export function parseSessions(value: string | null): SessionRecord[] {
  try { const v: unknown = JSON.parse(value ?? "[]"); return Array.isArray(v) ? v.filter((s): s is SessionRecord => !!s && typeof s.id === "string" && ["active", "completed", "abandoned"].includes(s.status) && Number.isInteger(s.resumes) && s.resumes >= 0) : []; } catch { return []; }
}
export function parseSnapshot(value: string | null, available: Puzzle[]): Snapshot | null {
  try {
    const s = JSON.parse(value ?? "null") as Snapshot | null;
    const validOptions = (o: Options) => !!o && Array.isArray(o.difficulties) && o.difficulties.every(i => Number.isInteger(i) && i >= 0 && i < 4) && Array.isArray(o.themes) && o.themes.every(t => typeof t === "string") && (o.count === null || (Number.isInteger(o.count) && o.count >= 1 && o.count <= 1000)) && [o.perPuzzle,o.total].every(n => Number.isFinite(n) && n >= 0 && n <= 600) && [o.retryWrong,o.hints,o.reveal,o.shuffle,o.repeat].every(b => typeof b === "boolean");
    if (!s || s.version !== 1 || typeof s.sessionId !== "string" || !s.sessionId || !validOptions(s.options) || !validOptions(s.active) || !Array.isArray(s.items) || !s.items.length || s.items.length > 1000 || !Number.isInteger(s.position) || s.position < 0 || s.position >= s.items.length || !Number.isFinite(s.sessionStart) || s.sessionStart <= 0) return null;
    const attemptIds = new Set<string>();
    const items = s.items.map(item => {
      const puzzle = available.find(p => p.id === item?.puzzle?.id);
      if (!puzzle || typeof item.attemptId !== "string" || !item.attemptId || typeof item.fen !== "string" || !Number.isInteger(item.index) || item.index < 1 || item.index > puzzle.moves.split(" ").length || !["playing","solved","givenup","timeout"].includes(item.status) || typeof item.message !== "string" || ![item.hint,item.hinted,item.recorded,item.queued,item.visited].every(x => typeof x === "boolean") || !Number.isInteger(item.errors) || item.errors < 0 || !Number.isFinite(item.started) || item.started <= 0 || !Number.isFinite(item.ended) || item.ended < 0 || (item.alternative !== undefined && typeof item.alternative !== "boolean") || (item.alternativeHint !== undefined && !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(item.alternativeHint)) || (item.alternativeIndex !== undefined && (!Number.isInteger(item.alternativeIndex) || item.alternativeIndex < 1 || item.alternativeIndex % 2 !== 1))) throw Error("invalid exercise");
      if (attemptIds.has(item.attemptId)) throw Error("duplicate attempt");
      attemptIds.add(item.attemptId);
      new Chess(item.fen);
      if (item.status === "playing") {
        const identity = (fen: string) => fen.split(" ").slice(0,4).join(" ");
        if (item.alternative) {
          if (typeof item.alternativeOriginFen !== "string" || typeof item.alternativeMove !== "string" || !Number.isInteger(item.alternativeIndex) || item.alternativeIndex !== item.index || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(item.alternativeMove)) throw Error("missing proof");
          const u = item.alternativeMove;
          const proof = attempt(puzzle, item.alternativeOriginFen, item.alternativeIndex!, {from:u.slice(0,2), to:u.slice(2,4), ...(u[4] ? {promotion:u[4] as "q" | "r" | "b" | "n"} : {})});
          if (proof.kind !== "alternative" || identity(proof.fen) !== identity(item.fen) || proof.hint !== item.alternativeHint) throw Error("invalid proof");
        } else {
          const line = puzzle.moves.split(" ");
          if (item.index >= line.length || item.index % 2 !== 1) throw Error("invalid turn");
          const expected = new Chess(puzzle.fen); for (const uci of line.slice(0,item.index)) moveUci(expected,uci);
          if (identity(expected.fen()) !== identity(item.fen)) throw Error("invalid position");
        }
      }
      return { ...item, puzzle };
    });
    return {...s, items};
  } catch { return null; }
}
