import { ChessGame } from "../chess/game";
import { hasMatingMaterial } from "../chess/position";
import type { Color, GameOutcome, MoveInput } from "../chess/types";
import { opposite } from "../chess/types";
import type {
  ClockSnapshot,
  GameConfig,
  GameController,
  GameState,
  MoveSubmission,
  PersistedGame,
} from "./types";

const newId = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/**
 * Controlador local: a fonte de verdade da partida vive no próprio navegador.
 * Gerencia regras (via ChessGame), relógio, desfechos por abandono/tempo.
 */
export class LocalGameController implements GameController {
  readonly id: string;
  readonly config: GameConfig;
  private game: ChessGame;
  private startedAt: number;
  private endedAt: number | null = null;
  private outcome: GameOutcome | null = null;
  private clock: ClockSnapshot | null = null;
  private revision = 0;
  private state!: GameState;
  private listeners = new Set<() => void>();
  private flagTimer: ReturnType<typeof setTimeout> | null = null;
  recorded = false;

  constructor(config: GameConfig, restore?: PersistedGame) {
    this.config = config;
    this.id = restore?.id ?? newId();
    this.startedAt = restore?.startedAt ?? Date.now();
    const tc = config.timeControl;
    if (restore) {
      const replayed = ChessGame.replay(config.startFen, restore.ucis);
      this.game = replayed ?? new ChessGame(config.startFen);
      this.outcome = restore.outcome;
      this.endedAt = restore.endedAt;
      this.recorded = restore.recorded;
      if (restore.clock)
        this.clock = {
          w: restore.clock.w,
          b: restore.clock.b,
          running: null,
          at: Date.now(),
        };
    } else {
      this.game = new ChessGame(config.startFen);
      if (tc.initialSec > 0)
        this.clock = {
          w: tc.initialSec * 1000,
          b: tc.initialSec * 1000,
          running: null,
          at: Date.now(),
        };
    }
    if (this.clock && !this.outcome && this.game.moves.length >= 2)
      this.clock.running = this.game.turn;
    this.rebuild();
    this.scheduleFlag();
  }

  getState = (): GameState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private rebuild() {
    this.revision += 1;
    this.state = {
      id: this.id,
      config: this.config,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      fen: this.game.fen,
      turn: this.game.turn,
      moves: [...this.game.moves],
      status: this.outcome ? "over" : "playing",
      outcome: this.outcome,
      clock: this.clock ? { ...this.clock } : null,
      revision: this.revision,
    };
  }

  private emit() {
    this.rebuild();
    this.scheduleFlag();
    this.listeners.forEach((l) => l());
  }

  private settleClock(now: number) {
    if (this.clock && this.clock.running) {
      const c = this.clock.running;
      this.clock[c] = Math.max(0, this.clock[c] - (now - this.clock.at));
    }
    if (this.clock) this.clock.at = now;
  }

  private scheduleFlag() {
    if (this.flagTimer) clearTimeout(this.flagTimer);
    this.flagTimer = null;
    if (!this.clock || !this.clock.running || this.outcome) return;
    const c = this.clock.running;
    const left = this.clock[c] - (Date.now() - this.clock.at);
    this.flagTimer = setTimeout(() => this.checkFlag(), Math.max(0, left) + 15);
  }

  private checkFlag() {
    if (!this.clock || !this.clock.running || this.outcome) return;
    const c = this.clock.running;
    const left = this.clock[c] - (Date.now() - this.clock.at);
    if (left > 0) return this.scheduleFlag();
    this.settleClock(Date.now());
    const winner = opposite(c);
    if (!hasMatingMaterial(this.game.fen, winner))
      this.finish({ result: "1/2-1/2", termination: "timeout", winner: null });
    else
      this.finish({
        result: winner === "w" ? "1-0" : "0-1",
        termination: "timeout",
        winner,
      });
  }

  private finish(outcome: GameOutcome) {
    if (this.outcome) return;
    this.outcome = outcome;
    this.endedAt = Date.now();
    if (this.clock) {
      this.settleClock(this.endedAt);
      this.clock.running = null;
    }
    this.emit();
  }

  submitMove = (input: MoveInput, actor?: Color): MoveSubmission => {
    if (this.outcome) return { ok: false, reason: "game-over" };
    if (actor && actor !== this.game.turn)
      return { ok: false, reason: "not-your-turn" };
    const mover = this.game.turn;
    const now = Date.now();
    const rec = this.game.play(input);
    if (!rec) return { ok: false, reason: "illegal" };

    if (this.clock) {
      const wasRunning = this.clock.running === mover;
      this.settleClock(now);
      if (wasRunning) this.clock[mover] += this.config.timeControl.incrementSec * 1000;
      this.clock.running = this.game.moves.length >= 2 ? this.game.turn : null;
    }
    const natural = this.game.outcome();
    if (natural) this.finish(natural);
    else this.emit();
    return { ok: true, record: rec };
  };

  undo = (plies: number): boolean => {
    if (this.outcome || plies <= 0 || plies > this.game.moves.length) return false;
    for (let i = 0; i < plies; i++) this.game.undo();
    if (this.clock) {
      this.settleClock(Date.now());
      this.clock.running = this.game.moves.length >= 2 ? this.game.turn : null;
    }
    this.emit();
    return true;
  };

  resign = (color: Color): void => {
    const winner = opposite(color);
    this.finish({
      result: winner === "w" ? "1-0" : "0-1",
      termination: "resignation",
      winner,
    });
  };

  /** Encerra por acordo (empate). */
  agreeDraw(): void {
    this.finish({ result: "1/2-1/2", termination: "agreement", winner: null });
  }

  markRecorded() {
    this.recorded = true;
  }

  serialize(): PersistedGame {
    return {
      v: 1,
      id: this.id,
      config: this.config,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      ucis: this.game.moves.map((m) => m.uci),
      outcome: this.outcome,
      clock: this.clock ? { w: this.clock.w, b: this.clock.b } : null,
      recorded: this.recorded,
    };
  }

  dispose = (): void => {
    if (this.flagTimer) clearTimeout(this.flagTimer);
    this.flagTimer = null;
    this.listeners.clear();
  };
}
