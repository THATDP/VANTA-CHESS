"use client";

import { useRef } from "react";
import { winPercent, type MoveQuality } from "@/engine/eval";
import type { Score } from "@/engine/uci";

/** Gráfico da vantagem ao longo da partida (dados reais do motor). */
export function EvalGraph({
  evals,
  current,
  onSelect,
  quality,
  special,
  fill,
}: {
  evals: (Score | null)[];
  current: number;
  onSelect: (ply: number) => void;
  quality?: (ply: number) => MoveQuality | undefined;
  /** Marcadores próprios de Brilliant/Great (Análise Detalhada). */
  special?: (ply: number) => "brilliant" | "great" | undefined;
  /** Ocupa a altura do container pai (gráfico ampliado). */
  fill?: boolean;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const n = Math.max(1, evals.length - 1);
  const W = 400;
  const H = 70;
  const x = (i: number) => (i / n) * W;
  const y = (s: Score | null) => H - (s ? winPercent(s) : 50) / 100 * H;
  const pts = evals.map((s, i) => `${x(i).toFixed(1)},${y(s).toFixed(1)}`);
  const area = `M0,${H} L${pts.join(" L")} L${W},${H} Z`;

  const pick = (clientX: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const t = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
    onSelect(Math.round(t * n));
  };

  return (
    <svg
      ref={ref}
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={`${fill ? "h-full min-h-[4.5rem] w-full" : "h-[4.5rem] w-full"} cursor-pointer rounded-lg bg-[#1c1c1c]`}
      onPointerDown={(e) => pick(e.clientX)}
      onPointerMove={(e) => e.buttons === 1 && pick(e.clientX)}
      role="img"
      aria-label="Gráfico de avaliação da partida"
    >
      <path d={area} fill="#ecebe6" opacity={0.92} />
      <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="var(--accent)" strokeOpacity={0.5} strokeDasharray="3 3" strokeWidth={1} vectorEffect="non-scaling-stroke" />
      {quality &&
        evals.map((s, i) => {
          const q = i > 0 ? quality(i) : undefined;
          if (!s || (q !== "mistake" && q !== "blunder" && q !== "inaccuracy")) return null;
          return (
            <circle
              key={i}
              cx={x(i)}
              cy={y(s)}
              r={q === "blunder" ? 3 : 2.2}
              fill={q === "blunder" ? "#ee6a5f" : q === "mistake" ? "#e8914a" : "#e6c15a"}
              stroke="#111"
              strokeWidth={0.8}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      {special &&
        evals.map((s, i) => {
          const sp = i > 0 ? special(i) : undefined;
          if (!s || !sp) return null;
          if (sp === "brilliant")
            return (
              <rect
                key={`s${i}`}
                x={x(i) - 3}
                y={y(s) - 3}
                width={6}
                height={6}
                transform={`rotate(45 ${x(i).toFixed(1)} ${y(s).toFixed(1)})`}
                fill="#66d9c8"
                stroke="#111"
                strokeWidth={0.8}
                vectorEffect="non-scaling-stroke"
              />
            );
          return (
            <circle
              key={`s${i}`}
              cx={x(i)}
              cy={y(s)}
              r={2.6}
              fill="#d4a24c"
              stroke="#111"
              strokeWidth={0.8}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      <line x1={x(current)} x2={x(current)} y1={0} y2={H} stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
