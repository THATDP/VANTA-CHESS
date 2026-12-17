import type { ReactNode } from "react";
import { verdictLabel, type ReviewVerdict } from "@/analysis/gameReview";

interface Props {
  verdict: ReviewVerdict;
  /** Tamanho em px (padrão 14). */
  size?: number;
  className?: string;
  /** Texto do tooltip quando há contexto (ex.: motivo do Brilliant). */
  reason?: string;
}

/**
 * Ícone vetorial próprio de cada classificação do Game Review.
 * Linguagem única: traço arredondado, caixa 16×16, `currentColor`,
 * com símbolos desenhados em SVG, sem fontes ou emojis.
 */
function glyph(verdict: ReviewVerdict): ReactNode {
  switch (verdict) {
    case "brilliant":
      // Diamante preenchido + exclamação dupla: o selo especial.
      return (
        <>
          <path
            d="M8 1.4 14.6 8 8 14.6 1.4 8Z"
            fill="currentColor"
            fillOpacity={0.16}
            stroke="currentColor"
            strokeWidth={1.1}
          />
          <path d="M6.2 4.7v3.8m3.6-3.8v3.8M6.2 11h.01m3.59 0h.01" strokeWidth="1.7" />
        </>
      );
    case "great":
      return (
        <>
          <circle cx="8" cy="8" r="6.4" fill="currentColor" fillOpacity={0.14} stroke="currentColor" strokeWidth={1.1} />
          <path d="M8 4.2v4.6m0 2.6h.01" strokeWidth="1.8" />
        </>
      );
    case "best":
      return (
        <path
          d="M8 1.5 9.71 5.65 14.18 5.99 10.76 8.9 11.82 13.26 8 10.9 4.18 13.26 5.24 8.9 1.82 5.99 6.29 5.65Z"
          fill="currentColor"
          stroke="none"
        />
      );
    case "excellent":
      return (
        <>
          <circle cx="8" cy="8" r="6.4" fill="currentColor" fillOpacity={0.12} stroke="currentColor" strokeWidth={1.1} />
          <path d="m5.1 8.3 2.1 2.1 3.7-4.2" stroke="currentColor" strokeWidth={1.6} />
        </>
      );
    case "good":
      return <path d="m3.2 8.6 3.3 3.3L12.8 5" stroke="currentColor" strokeWidth={1.7} />;
    case "book":
      return (
        <>
          <path
            d="M8 4.7C6.7 3.7 5.1 3.2 3.3 3.2H2.2v8.6h1.1c1.8 0 3.4.5 4.7 1.4 1.3-.9 2.9-1.4 4.7-1.4h1.1V3.2h-1.1C10.9 3.2 9.3 3.7 8 4.7Z"
            fill="currentColor"
            fillOpacity={0.12}
            stroke="currentColor"
            strokeWidth={1.1}
          />
          <path d="M8 4.7v8.5" stroke="currentColor" strokeWidth={1.1} />
        </>
      );
    case "inaccuracy":
      return (
        <>
          <circle cx="8" cy="8" r="6.4" fill="currentColor" fillOpacity={0.12} strokeWidth="1.1" />
          <path d="M3.8 5.7c0-1.9 3.7-1.9 3.7.1 0 1.3-1.7 1.4-1.7 3M5.8 11h.01M10.6 4.8v4M10.6 11h.01" strokeWidth="1.4" />
        </>
      );
    case "mistake":
      return (
        <>
          <circle cx="8" cy="8" r="6.4" fill="currentColor" fillOpacity={0.12} strokeWidth="1.1" />
          <path d="M5.6 5.9c0-2.8 4.8-2.8 4.8 0 0 1.8-2.4 1.8-2.4 3.5M8 11.5h.01" strokeWidth="1.6" />
        </>
      );
    case "miss":
      return (
        <>
          <circle cx="8" cy="8" r="6.4" fill="currentColor" fillOpacity={0.12} stroke="currentColor" strokeWidth={1.1} />
          <path d="m5.7 5.7 4.6 4.6M10.3 5.7l-4.6 4.6" stroke="currentColor" strokeWidth={1.5} />
        </>
      );
    case "blunder":
      return (
        <>
          <path d="M8 1.2 15 13.7H1Z" fill="currentColor" fillOpacity={0.16} strokeWidth="1.1" />
          <path d="M5.1 6.3c0-1.6 2.6-1.6 2.6 0 0 1.1-1.3 1.1-1.3 2.3m0 2h.01M8.6 6.3c0-1.6 2.6-1.6 2.6 0 0 1.1-1.3 1.1-1.3 2.3m0 2h.01" strokeWidth="1.25" />
        </>
      );
  }
}

export function VerdictIcon({ verdict, size = 14, className, reason }: Props) {
  const label = verdictLabel(verdict);
  return (
    <svg
      className={`verdict-icon q-${verdict}${verdict === "brilliant" ? " verdict-icon--brilliant" : ""}${className ? ` ${className}` : ""}`}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.3}
      strokeLinecap="round"
      strokeLinejoin="round"
      role="img"
      aria-label={label}
      focusable="false"
    >
      <title>{reason || label}</title>
      {glyph(verdict)}
    </svg>
  );
}
