"use client";

import { useEffect, useRef } from "react";
import { haptic, playSound, soundForMove } from "@/audio/sound";
import type { GameState } from "@/core/controller/types";

/** Toca os sons de lance/captura/xeque/fim conforme a partida evolui. */
export function useGameSounds(state: GameState | null) {
  const seen = useRef<{ id: string; len: number; over: boolean } | null>(null);
  useEffect(() => {
    if (!state) {
      seen.current = null;
      return;
    }
    const prev = seen.current;
    seen.current = { id: state.id, len: state.moves.length, over: state.status === "over" };
    if (!prev || prev.id !== state.id) return;
    const last = state.moves[state.moves.length - 1];
    if (state.moves.length > prev.len && last) {
      if (state.status === "over" && !prev.over && last.checkmate) playSound("end");
      else playSound(soundForMove(last));
      if (last.captured || last.check) haptic(18);
      else haptic(8);
    }
    if (state.status === "over" && !prev.over && !(last && last.checkmate && state.moves.length > prev.len))
      playSound("end");
  }, [state]);
}
