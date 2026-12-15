import { parsePgn } from "@/core/chess/pgn";
import { clearActiveGameStorage, discardGame } from "@/play/session";
import { SETTINGS_KEY, getSettings, replaceSettings } from "@/settings/store";
import { gameRepository, storedFromParsed } from "./games";
import { deleteDatabase } from "./idb";

export function exportSettingsJson(): string {
  return JSON.stringify(
    {
      app: "vanta-chess",
      kind: "settings",
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: getSettings(),
    },
    null,
    2,
  );
}

/** Retorna `true` se o arquivo era válido e as configurações foram aplicadas. */
export function importSettingsJson(text: string): boolean {
  try {
    const data = JSON.parse(text) as { app?: string; kind?: string; settings?: unknown };
    if (data.app !== "vanta-chess" || data.kind !== "settings" || typeof data.settings !== "object" || !data.settings)
      return false;
    replaceSettings(data.settings);
    return true;
  } catch {
    return false;
  }
}

export async function exportAllPgn(): Promise<{ text: string; count: number }> {
  const games = await gameRepository.all();
  return { text: games.map((g) => g.pgn.trim()).join("\n\n") + "\n", count: games.length };
}

export async function importPgnToHistory(text: string): Promise<number> {
  const parsed = parsePgn(text);
  if (parsed.length === 0) return 0;
  await gameRepository.saveMany(parsed.map(storedFromParsed));
  return parsed.length;
}

/** Apaga configurações, histórico e partida em andamento deste navegador. */
export async function clearAllLocalData(): Promise<void> {
  discardGame();
  clearActiveGameStorage();
  try {
    localStorage.removeItem(SETTINGS_KEY);
    sessionStorage.clear();
  } catch {
    /* ignore */
  }
  await deleteDatabase();
}
