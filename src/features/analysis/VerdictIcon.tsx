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
 * sem emojis — exceto os glifos tipográficos ?! / ? / ?? / ! / !!,
 * desenhados como texto com o peso da interface.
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
          <text x="8" y="11.3" textAnchor="middle" fontSize="9" fontWeight="800" fill="currentColor" stroke="none">
            !!
          </text>
        </>
      );
    case "great":
      return (
        <>
          <circle cx="8" cy="8" r="6.4" fill="currentColor" fillOpacity={0.14} stroke="currentColor" strokeWidth={1.1} />
          <text x="8" y="11.5" textAnchor="middle" fontSize="10" fontWeight="800" fill="currentColor" stroke="none">
            !
          </text>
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
        <text x="8" y="11.5" textAnchor="middle" fontSize="10" fontWeight="800" fill="currentColor" stroke="none">
          ?!
        </text>
      );
    case "mistake":
      return (
        <text x="8" y="12" textAnchor="middle" fontSize="11.5" fontWeight="800" fill="currentColor" stroke="none">
          ?
        </text>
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
        <text x="8" y="11.5" textAnchor="middle" fontSize="10" fontWeight="800" fill="currentColor" stroke="none">
          ??
        </text>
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
