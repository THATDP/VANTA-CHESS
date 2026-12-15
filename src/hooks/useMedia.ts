"use client";

import { useSyncExternalStore } from "react";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", cb);
      return () => mql.removeEventListener("change", cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Mesmo critério de CSS que ativa o layout “desktop” (trilho + painel lateral). */
export const WIDE_QUERY = "(min-width: 700px) and (orientation: landscape)";

export function useIsWide(): boolean {
  return useMediaQuery(WIDE_QUERY);
}
