import type { Color, MoveRecord, PieceType } from "./types";

export type NotationStyle = "san" | "figurine" | "pt" | "lan";

export const NOTATION_LABELS: Record<NotationStyle, string> = {
  san: "Algébrica padrão (Nf3)",
  figurine: "Figurinhas (♞f3)",
  pt: "Português (Cf3)",
  lan: "Longa (Ng1-f3)",
};

const FIGURINE: Record<string, string> = {
  K: "♚\uFE0E",
  Q: "♛\uFE0E",
  R: "♜\uFE0E",
  B: "♝\uFE0E",
  N: "♞\uFE0E",
};
const PT: Record<string, string> = { K: "R", Q: "D", R: "T", B: "B", N: "C" };
const LETTER: Record<PieceType, string> = {
  k: "K",
  q: "Q",
  r: "R",
  b: "B",
  n: "N",
  p: "",
};

type Notatable = Pick<
  MoveRecord,
  "san" | "from" | "to" | "piece" | "captured" | "promotion" | "flags"
>;

export function formatMove(m: Notatable, style: NotationStyle): string {
  if (style === "lan") {
    if (m.flags.includes("k")) return "O-O";
    if (m.flags.includes("q")) return "O-O-O";
    const suffix = m.san.match(/[+#]$/)?.[0] ?? "";
    const promo = m.promotion ? `=${m.promotion.toUpperCase()}` : "";
    return `${LETTER[m.piece]}${m.from}${m.captured ? "x" : "-"}${m.to}${promo}${suffix}`;
  }
  return formatSan(m.san, style);
}

export function formatSan(san: string, style: NotationStyle): string {
  if (style === "san" || style === "lan") return san;
  const map = style === "figurine" ? FIGURINE : PT;
  let out = san;
  if (/^[KQRBN]/.test(out)) out = (map[out[0]] ?? out[0]) + out.slice(1);
  out = out.replace(/=([QRBN])/, (_, p: string) => `=${map[p] ?? p}`);
  return out;
}

export const PIECE_NAMES_PT: Record<PieceType, string> = {
  k: "Rei",
  q: "Dama",
  r: "Torre",
  b: "Bispo",
  n: "Cavalo",
  p: "Peão",
};

export const COLOR_NAMES_PT: Record<Color, string> = { w: "Brancas", b: "Pretas" };

/** "1. e4 e5 2. Nf3" — usado no PGN. */
export function moveNumberLabel(ply: number, startColor: Color = "w"): string {
  const offset = startColor === "b" ? 1 : 0;
  return `${Math.floor((ply - 1 + offset) / 2) + 1}`;
}
