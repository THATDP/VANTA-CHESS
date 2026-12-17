"use client";

import { verdictLabel, type ReviewVerdict } from "@/analysis/gameReview";
import { VerdictIcon } from "./VerdictIcon";

export interface DetailCell {
  ply: number;
  san: string;
  verdict: ReviewVerdict | null;
  /** Motivo/tooltip da classificação (nota do coach), quando houver. */
  reason?: string | null;
  /** Avaliação do motor após o lance (já formatada), quando disponível. */
  evalText: string | null;
  /** Diferença de avaliação na perspectiva de quem jogou (já formatada). */
  deltaText: string | null;
  deltaTone: "up" | "down" | "flat" | null;
  /** Melhor lance do motor em SAN, quando difere do jogado. */
  bestSan: string | null;
  /** Exibe "melhor: X" mesmo fora de erros (Foco nos Lances). */
  showBest: boolean;
}

export interface DetailRow {
  no: number;
  white: DetailCell | null;
  black: DetailCell | null;
  /** Linha do ponto de virada da partida. */
  turning: boolean;
}

interface Props {
  rows: readonly DetailRow[];
  currentPly: number;
  onSelect: (ply: number) => void;
}

function Cell({ cell, currentPly, onSelect }: { cell: DetailCell | null; currentPly: number; onSelect: (ply: number) => void }) {
  if (!cell) return <td />;
  const hasMeta = cell.verdict !== null || cell.deltaText !== null || (cell.showBest && cell.bestSan !== null);
  return (
    <td>
      <button
        type="button"
        className={`dt-cell${cell.verdict ? ` v-${cell.verdict}` : ""}`}
        aria-current={currentPly === cell.ply}
        onClick={() => onSelect(cell.ply)}
      >
        <span className="dt-line1">
          {cell.verdict && <VerdictIcon verdict={cell.verdict} size={13} reason={cell.reason ?? undefined} />}
          <span className="dt-san">{cell.san}</span>
          {cell.evalText && <span className="dt-eval num">{cell.evalText}</span>}
        </span>
        {hasMeta && (
          <span className="dt-line2">
            {cell.verdict && <span className={`dt-name q-${cell.verdict}`}>{verdictLabel(cell.verdict)}</span>}
            {cell.deltaText && <span className={`dt-delta num ${cell.deltaTone ?? ""}`}>{cell.deltaText}</span>}
            {cell.showBest && cell.bestSan && (
              <span className="dt-best">
                melhor: <b>{cell.bestSan}</b>
              </span>
            )}
          </span>
        )}
      </button>
    </td>
  );
}

/**
 * Tabela de lances da Análise Detalhada: número, lances das brancas e das
 * pretas com ícone + nome da classificação, avaliação e diferença — tudo
 * sincronizado com o tabuleiro, o gráfico e o coach.
 */
export function DetailedMoveTable({ rows, currentPly, onSelect }: Props) {
  if (rows.length === 0)
    return <p className="px-3 py-6 text-center text-sm text-faint">Os lances aparecerão aqui.</p>;
  return (
    <div className="dt-scroll scroll-y" aria-label="Tabela de lances">
      <table className="dt">
        <thead>
          <tr>
            <th scope="col" className="dt-no">#</th>
            <th scope="col">Brancas</th>
            <th scope="col">Pretas</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.no} className={row.turning ? "dt-turn" : undefined}>
              <td className="dt-no num" title={row.turning ? "Ponto de virada" : undefined}>
                {row.turning && <span className="dt-turn-mark" aria-hidden="true" />}
                {row.no}
              </td>
              <Cell cell={row.white} currentPly={currentPly} onSelect={onSelect} />
              <Cell cell={row.black} currentPly={currentPly} onSelect={onSelect} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
