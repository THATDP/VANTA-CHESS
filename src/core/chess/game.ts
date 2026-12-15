import { Chess, type Square as CjsSquare } from "chess.js";
import type { Color, GameOutcome, MoveInput, MoveRecord, Square } from "./types";
import {
  START_FEN,
  legalTargets,
  naturalOutcome,
  recordFromMove,
} from "./position";

/**
 * Partida linear. Encapsula o chess.js (regras, repetição, regra dos 50
 * lances) e expõe apenas tipos do domínio. Sem dependência de UI.
 */
export class ChessGame {
  readonly startFen: string;
  private chess: Chess;
  private list: MoveRecord[] = [];

  constructor(startFen: string = START_FEN) {
    this.startFen = startFen;
    this.chess = new Chess(startFen);
  }

  get fen(): string {
    return this.chess.fen();
  }

  get turn(): Color {
    return this.chess.turn();
  }

  get moves(): readonly MoveRecord[] {
    return this.list;
  }

  get inCheck(): boolean {
    return this.chess.isCheck();
  }

  play(input: MoveInput): MoveRecord | null {
    try {
      const m = this.chess.move({
        from: input.from as CjsSquare,
        to: input.to as CjsSquare,
        promotion: input.promotion,
      });
      const rec = recordFromMove(m, this.list.length + 1);
      this.list.push(rec);
      return rec;
    } catch {
      return null;
    }
  }

  undo(): MoveRecord | null {
    const m = this.chess.undo();
    if (!m) return null;
    return this.list.pop() ?? null;
  }

  legalTargets(): Map<Square, Square[]> {
    return legalTargets(this.fen);
  }

  outcome(): GameOutcome | null {
    return naturalOutcome(this.chess);
  }

  /** Reconstrói uma partida a partir de lances UCI. */
  static replay(startFen: string, ucis: readonly string[]): ChessGame | null {
    try {
      const g = new ChessGame(startFen);
      for (const uci of ucis) {
        const ok = g.play({
          from: uci.slice(0, 2),
          to: uci.slice(2, 4),
          promotion: (uci[4] as MoveInput["promotion"]) || undefined,
        });
        if (!ok) return null;
      }
      return g;
    } catch {
      return null;
    }
  }
}
