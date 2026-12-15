"use client";

import { useEffect, useState } from "react";
import type { Color } from "@/core/chess/types";
import { remainingMs, type ClockSnapshot } from "@/core/controller/types";

/** Tempo restante de `color`, atualizado ~10×/s apenas enquanto o relógio corre. */
export function useClockMs(clock: ClockSnapshot | null, color: Color): number | null {
  const running = clock?.running === color;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [running]);
  if (!clock) return null;
  return remainingMs(clock, color, running ? Math.max(now, clock.at) : clock.at);
}
