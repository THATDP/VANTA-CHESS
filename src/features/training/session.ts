import { band, type Puzzle } from "./engine";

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
export interface Entry { id: string; result: Result; date: string; errors: number; elapsedMs: number; rating: number; themes: string[]; hinted: boolean; }
export const STORAGE_KEY = "vanta.training.progress.v2";
export function parseHistory(value: string | null): Entry[] {
  try { const data: unknown = JSON.parse(value ?? "[]"); if (!Array.isArray(data)) return []; return data.filter((e): e is Entry => !!e && typeof e.id === "string" && ["resolvido", "desistiu", "tempo esgotado"].includes(e.result) && typeof e.date === "string" && Number.isFinite(e.errors) && e.errors >= 0 && Number.isFinite(e.elapsedMs) && e.elapsedMs >= 0 && Number.isFinite(e.rating) && Array.isArray(e.themes) && e.themes.every((t: unknown) => typeof t === "string") && typeof e.hinted === "boolean"); } catch { return []; }
}
export function summarize(entries: Entry[]) {
  const chronological = [...entries].reverse();
  let streak = 0; let best = 0;
  for (const e of chronological) { streak = e.result === "resolvido" && e.errors === 0 && !e.hinted ? streak + 1 : 0; best = Math.max(best, streak); }
  const solved = entries.filter(e => e.result === "resolvido").length;
  const clean = entries.filter(e => e.result === "resolvido" && e.errors === 0 && !e.hinted).length;
  return { attempts: entries.length, solved, clean, errors: entries.reduce((n,e) => n + e.errors, 0), accuracy: entries.length ? clean / entries.length * 100 : 0, best, averageMs: entries.length ? entries.reduce((n,e) => n + e.elapsedMs, 0) / entries.length : 0 };
}
