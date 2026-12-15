export interface EngineLevel {
  id: number;
  name: string;
  /** Força aproximada exibida ao usuário (estimativa, não medida). */
  elo: number;
  /** `Skill Level` do Stockfish (0–20) quando não usa limite de Elo. */
  skill?: number;
  /** Valor de UCI_Elo (1320–3190) quando o motor limita a própria força. */
  limitElo?: number;
  /** Limite de profundidade para os níveis mais fracos. */
  depth?: number;
}

export const ENGINE_LEVELS: readonly EngineLevel[] = [
  { id: 1, name: "Iniciante", elo: 600, skill: 0, depth: 1 },
  { id: 2, name: "Casual", elo: 900, skill: 3, depth: 2 },
  { id: 3, name: "Clube", elo: 1350, limitElo: 1350 },
  { id: 4, name: "Intermediário", elo: 1650, limitElo: 1650 },
  { id: 5, name: "Avançado", elo: 1950, limitElo: 1950 },
  { id: 6, name: "Expert", elo: 2300, limitElo: 2300 },
  { id: 7, name: "Mestre", elo: 2700, limitElo: 2700 },
  { id: 8, name: "Máximo", elo: 3190, skill: 20 },
];

export function getLevel(id: number): EngineLevel {
  return ENGINE_LEVELS.find((l) => l.id === id) ?? ENGINE_LEVELS[3];
}

export type UciOptions = Record<string, string | number | boolean>;

/** Opções UCI que implementam o nível pedido. */
export function levelOptions(level: EngineLevel, hashMb: number): UciOptions {
  const base: UciOptions = { MultiPV: 1, Hash: hashMb };
  if (level.limitElo)
    return { ...base, UCI_LimitStrength: true, UCI_Elo: level.limitElo };
  return {
    ...base,
    UCI_LimitStrength: false,
    "Skill Level": level.skill ?? 20,
  };
}

export function analysisOptions(multiPv: number, hashMb: number): UciOptions {
  return {
    MultiPV: multiPv,
    Hash: hashMb,
    UCI_LimitStrength: false,
    "Skill Level": 20,
  };
}
