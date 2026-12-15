import { Chess, type Move, type Square as CjsSquare } from "chess.js";
import type {
  Color,
  GameOutcome,
  MoveInput,
  MoveRecord,
  PieceOnSquare,
  PieceType,
  PromotionPiece,
  Square,
} from "./types";
import { opposite } from "./types";

export const START_FEN =
  "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

/** Lê as peças de uma FEN sem instanciar o chess.js. */
export function parseBoard(fen: string): PieceOnSquare[] {
  const rows = fen.split(" ")[0].split("/");
  const out: PieceOnSquare[] = [];
  rows.forEach((row, i) => {
    const rank = 8 - i;
    let file = 0;
    for (const ch of row) {
      if (ch >= "1" && ch <= "8") {
        file += Number(ch);
        continue;
      }
      const color: Color = ch === ch.toUpperCase() ? "w" : "b";
      out.push({
        color,
        type: ch.toLowerCase() as PieceType,
        square: `${String.fromCharCode(97 + file)}${rank}`,
      });
      file += 1;
    }
  });
  return out;
}

export function turnOf(fen: string): Color {
  return fen.split(" ")[1] === "b" ? "b" : "w";
}

export function moveNumberOf(fen: string): number {
  return Number(fen.split(" ")[5]) || 1;
}

export function isValidFen(fen: string): boolean {
  try {
    new Chess(fen);
    return true;
  } catch {
    return false;
  }
}

export function recordFromMove(m: Move, ply: number): MoveRecord {
  return {
    ply,
    san: m.san,
    uci: `${m.from}${m.to}${m.promotion ?? ""}`,
    from: m.from,
    to: m.to,
    color: m.color,
    piece: m.piece,
    captured: m.captured,
    promotion: m.promotion as PromotionPiece | undefined,
    flags: m.flags,
    fen: m.after,
    check: m.san.includes("+") || m.san.includes("#"),
    checkmate: m.san.includes("#"),
  };
}

const legalCache = new Map<string, Map<Square, Square[]>>();

/** Mapa origem → destinos legais para a posição. */
export function legalTargets(fen: string): Map<Square, Square[]> {
  const cached = legalCache.get(fen);
  if (cached) return cached;
  const map = new Map<Square, Square[]>();
  try {
    const chess = new Chess(fen);
    for (const m of chess.moves({ verbose: true })) {
      const list = map.get(m.from) ?? [];
      if (!list.includes(m.to)) list.push(m.to);
      map.set(m.from, list);
    }
  } catch {
    /* FEN inválida → sem lances */
  }
  if (legalCache.size > 200) legalCache.clear();
  legalCache.set(fen, map);
  return map;
}

/** Aplica um lance a uma FEN. Retorna `null` se for ilegal. */
export function applyMove(
  fen: string,
  input: MoveInput,
  ply = 1,
): MoveRecord | null {
  try {
    const chess = new Chess(fen);
    const m = chess.move({
      from: input.from as CjsSquare,
      to: input.to as CjsSquare,
      promotion: input.promotion,
    });
    return recordFromMove(m, ply);
  } catch {
    return null;
  }
}

/** Converte um lance UCI ("e2e4", "e7e8q") em MoveRecord a partir da FEN. */
export function applyUci(fen: string, uci: string, ply = 1): MoveRecord | null {
  if (uci.length < 4) return null;
  return applyMove(
    fen,
    {
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: (uci[4] as PromotionPiece | undefined) || undefined,
    },
    ply,
  );
}

/** Converte uma linha principal UCI em SAN, a partir de uma FEN. */
export function uciLineToSan(fen: string, ucis: string[], max = 12): string[] {
  const out: string[] = [];
  let current = fen;
  for (const uci of ucis.slice(0, max)) {
    const rec = applyUci(current, uci);
    if (!rec) break;
    out.push(rec.san);
    current = rec.fen;
  }
  return out;
}

export function naturalOutcome(chess: Chess): GameOutcome | null {
  if (chess.isCheckmate()) {
    const winner = opposite(chess.turn());
    return {
      result: winner === "w" ? "1-0" : "0-1",
      termination: "checkmate",
      winner,
    };
  }
  if (chess.isStalemate())
    return { result: "1/2-1/2", termination: "stalemate", winner: null };
  if (chess.isInsufficientMaterial())
    return {
      result: "1/2-1/2",
      termination: "insufficient-material",
      winner: null,
    };
  if (chess.isThreefoldRepetition())
    return {
      result: "1/2-1/2",
      termination: "threefold-repetition",
      winner: null,
    };
  if (chess.isDrawByFiftyMoves())
    return { result: "1/2-1/2", termination: "fifty-move", winner: null };
  return null;
}

export function outcomeOfFen(fen: string): GameOutcome | null {
  try {
    return naturalOutcome(new Chess(fen));
  } catch {
    return null;
  }
}

export function isCheck(fen: string): boolean {
  try {
    return new Chess(fen).isCheck();
  } catch {
    return false;
  }
}

export function findKing(fen: string, color: Color): Square | null {
  const k = parseBoard(fen).find((p) => p.type === "k" && p.color === color);
  return k ? k.square : null;
}

/** Há material suficiente para `color` dar mate? (usado no tempo esgotado) */
export function hasMatingMaterial(fen: string, color: Color): boolean {
  const mine = parseBoard(fen).filter(
    (p) => p.color === color && p.type !== "k",
  );
  if (mine.some((p) => p.type === "p" || p.type === "r" || p.type === "q"))
    return true;
  return mine.length >= 2;
}

/** Peças capturadas por cada lado, a partir da lista de lances. */
export function capturedFromMoves(moves: readonly MoveRecord[]): {
  w: PieceType[];
  b: PieceType[];
} {
  const out = { w: [] as PieceType[], b: [] as PieceType[] };
  for (const m of moves) if (m.captured) out[m.color].push(m.captured);
  const order: Record<PieceType, number> = { q: 0, r: 1, b: 2, n: 3, p: 4, k: 5 };
  out.w.sort((a, b) => order[a] - order[b]);
  out.b.sort((a, b) => order[a] - order[b]);
  return out;
}

/** Vantagem material (positivo = brancas à frente), considerando promoções. */
export function materialBalance(fen: string): number {
  const vals: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  let total = 0;
  for (const p of parseBoard(fen))
    total += (p.color === "w" ? 1 : -1) * vals[p.type];
  return total;
}
