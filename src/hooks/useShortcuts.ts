"use client";

import { useEffect, useRef } from "react";
import { useSettings } from "@/settings/store";
import type { ShortcutAction } from "@/settings/types";

function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  return (
    t.isContentEditable ||
    t.tagName === "INPUT" ||
    t.tagName === "TEXTAREA" ||
    t.tagName === "SELECT"
  );
}

/** Atalho configurável (rebindable) para uma ação. */
export function useShortcut(action: ShortcutAction, handler: () => void, enabled = true) {
  const key = useSettings().interface.shortcuts[action];
  const ref = useRef(handler);
  useEffect(() => {
    ref.current = handler;
  });
  useEffect(() => {
    if (!enabled || !key) return;
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (e.key.toLowerCase() === key.toLowerCase()) {
        e.preventDefault();
        ref.current();
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [key, enabled]);
}

export interface NavKeys {
  prev?: () => void;
  next?: () => void;
  first?: () => void;
  last?: () => void;
  toggle?: () => void;
  extraUp?: () => void;
  extraDown?: () => void;
}

/** Setas / Home / End / Espaço para navegar por lances. */
export function useNavKeys(keys: NavKeys, enabled = true) {
  const ref = useRef(keys);
  useEffect(() => {
    ref.current = keys;
  });
  useEffect(() => {
    if (!enabled) return;
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      const k = ref.current;
      const act = (fn?: () => void) => {
        if (fn) {
          e.preventDefault();
          fn();
        }
      };
      switch (e.key) {
        case "ArrowLeft":
          return act(k.prev);
        case "ArrowRight":
          return act(k.next);
        case "ArrowUp":
          return act(k.first ?? k.extraUp);
        case "ArrowDown":
          return act(k.last ?? k.extraDown);
        case "Home":
          return act(k.first);
        case "End":
          return act(k.last);
        case " ":
          return act(k.toggle);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [enabled]);
}
