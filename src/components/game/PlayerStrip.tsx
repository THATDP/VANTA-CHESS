"use client";

import { memo } from "react";
import { pieceUrl } from "@/customization/pieceSets";
import type { ClockSnapshot } from "@/core/controller/types";
import type { Color, PieceType } from "@/core/chess/types";
import { opposite } from "@/core/chess/types";
import { useClockMs } from "@/hooks/useClock";
import { useSettings } from "@/settings/store";
import { formatClock } from "@/utils/files";

export interface PlayerStripProps {
  color: Color;
  name: string;
  detail?: string;
  captured: PieceType[];
  advantage: number;
  clock: ClockSnapshot | null;
  active: boolean;
  hideInfo?: boolean;
  thinking?: boolean;
}

function Captured({ pieces, victim }: { pieces: PieceType[]; victim: Color }) {
  const set = useSettings().board.pieceSet;
  if (pieces.length === 0) return null;
  const groups: { t: PieceType; n: number }[] = [];
  for (const p of pieces) {
    const g = groups.find((x) => x.t === p);
    if (g) g.n += 1;
    else groups.push({ t: p, n: 1 });
  }
  return (
    <span className="flex items-center gap-1.5" aria-label="Peças capturadas">
      {groups.map((g) => (
        <span key={g.t} className="flex items-center" style={{ paddingRight: "0.35rem" }}>
          {Array.from({ length: g.n }).map((_, i) => (
            <span
              key={i}
              className="block h-[1.15rem] w-[1.15rem] bg-contain bg-center bg-no-repeat"
              style={{
                backgroundImage: `url(${pieceUrl(set, victim, g.t)})`,
                marginRight: i < g.n - 1 ? "-0.55rem" : 0,
              }}
            />
          ))}
        </span>
      ))}
    </span>
  );
}

function PlayerStripImpl({
  color,
  name,
  detail,
  captured,
  advantage,
  clock,
  active,
  hideInfo,
  thinking,
}: PlayerStripProps) {
  const ui = useSettings().interface;
  const ms = useClockMs(clock, color);
  const low = ms !== null && ms < 20_000;
  return (
    <div className="player-strip">
      <span
        className="grid h-9 w-9 flex-none place-items-center rounded-lg text-xs font-semibold"
        style={{
          background: color === "w" ? "#ecebe6" : "#1a1b1d",
          color: color === "w" ? "#1a1b1d" : "#ecebe6",
          border: "1px solid var(--line)",
        }}
        aria-hidden="true"
      >
        {color === "w" ? "B" : "P"}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-ink">
            {hideInfo ? "Jogador da vez" : name}
          </span>
          {thinking && <span className="spinner" aria-label="Pensando" />}
          {active && !thinking && (
            <span className="h-1.5 w-1.5 flex-none rounded-full bg-accent" aria-label="Vez de jogar" />
          )}
        </div>
        <div className="mt-0.5 flex min-h-[1.15rem] items-center gap-2 text-xs text-faint">
          {detail && !hideInfo && <span className="truncate">{detail}</span>}
          {ui.showCaptured && !hideInfo && (
            <>
              <Captured pieces={captured} victim={opposite(color)} />
              {advantage > 0 && <span className="num text-dim">+{advantage}</span>}
            </>
          )}
        </div>
      </div>
      {ui.showClocks && ms !== null && (
        <div
          className="clock num"
          data-active={active}
          data-low={low}
          role="timer"
          aria-label={`Relógio ${color === "w" ? "das brancas" : "das pretas"}`}
        >
          {formatClock(ms)}
        </div>
      )}
    </div>
  );
}

export const PlayerStrip = memo(PlayerStripImpl);
