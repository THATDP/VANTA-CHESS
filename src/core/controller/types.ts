import type {
  Color,
  GameOutcome,
  MoveInput,
  MoveRecord,
} from "../chess/types";

export type PlayMode = "engine" | "local";

export interface TimeControl {
  /** 0 = sem relógio */
  initialSec: number;
  incrementSec: number;
}

export interface GameConfig {
  mode: PlayMode;
  /** Cor do humano contra o motor. Em modo local é apenas a orientação inicial. */
  playerColor: Color;
  engineLevel: number;
  timeControl: TimeControl;
  allowUndo: boolean;
  startFen: string;
  whiteName: string;
  blackName: string;
}

export type GameStatus = "playing" | "over";

/** Relógio como valores absolutos num instante; o tempo corrente é derivado. */
export interface ClockSnapshot {
  w: number;
  b: number;
  running: Color | null;
  /** `Date.now()` em que w/b foram medidos. */
  at: number;
}

export interface GameState {
  id: string;
  config: GameConfig;
  startedAt: number;
  endedAt: number | null;
  fen: string;
  turn: Color;
  moves: readonly MoveRecord[];
  status: GameStatus;
  outcome: GameOutcome | null;
  clock: ClockSnapshot | null;
  revision: number;
}

export type MoveSubmission =
  | { ok: true; record: MoveRecord }
  | { ok: false; reason: "illegal" | "not-your-turn" | "game-over" };

/**
 * Contrato entre a UI e a fonte de verdade da partida.
 *
 * Hoje há apenas `LocalGameController`. Um controlador remoto (servidor
 * autoritativo + sincronização) poderá implementar a mesma interface sem
 * alterar regras, componentes ou persistência.
 */
export interface GameController {
  getState(): GameState;
  subscribe(listener: () => void): () => void;
  submitMove(input: MoveInput, actor?: Color): MoveSubmission;
  undo(plies: number): boolean;
  resign(color: Color): void;
  dispose(): void;
}

export function remainingMs(
  clock: ClockSnapshot | null,
  color: Color,
  now: number,
): number | null {
  if (!clock) return null;
  const base = clock[color];
  return clock.running === color ? Math.max(0, base - (now - clock.at)) : base;
}

export interface PersistedGame {
  v: 1;
  id: string;
  config: GameConfig;
  startedAt: number;
  endedAt: number | null;
  ucis: string[];
  outcome: GameOutcome | null;
  clock: { w: number; b: number } | null;
  recorded: boolean;
}
