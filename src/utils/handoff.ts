const KEY = "vanta.handoff";

/** Passa um PGN de uma página para outra (ex.: Jogar → Análise). */
export function setHandoff(pgn: string) {
  try {
    sessionStorage.setItem(KEY, pgn);
  } catch {
    /* ignore */
  }
}

export function takeHandoff(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    if (v) sessionStorage.removeItem(KEY);
    return v;
  } catch {
    return null;
  }
}
