"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_SETTINGS } from "./defaults";
import type { Settings } from "./types";

export const SETTINGS_KEY = "vanta.settings.v1";

type Plain = Record<string, unknown>;

const isPlain = (v: unknown): v is Plain =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Mescla `incoming` sobre `base`, descartando chaves desconhecidas e tipos incorretos. */
export function mergeSettings<T>(base: T, incoming: unknown): T {
  if (!isPlain(base) || !isPlain(incoming)) return base;
  const out: Plain = { ...base };
  for (const key of Object.keys(base)) {
    const b = (base as Plain)[key];
    const v = incoming[key];
    if (v === undefined) continue;
    if (isPlain(b)) out[key] = mergeSettings(b, v);
    else if (b === null ? v === null || typeof v === "string" : typeof v === typeof b)
      out[key] = v;
  }
  return out as T;
}

let state: Settings = DEFAULT_SETTINGS;
let loaded = false;
const listeners = new Set<() => void>();

function persist() {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ v: 1, settings: state }));
  } catch {
    /* armazenamento cheio ou bloqueado */
  }
}

export function loadSettings(): Settings {
  if (typeof window === "undefined") return state;
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { settings?: unknown };
      state = mergeSettings(DEFAULT_SETTINGS, parsed.settings);
    }
  } catch {
    state = DEFAULT_SETTINGS;
  }
  loaded = true;
  return state;
}

function emit() {
  listeners.forEach((l) => l());
}

export function getSettings(): Settings {
  if (!loaded) loadSettings();
  return state;
}

export function setSection<K extends keyof Settings>(
  section: K,
  patch: Partial<Settings[K]>,
) {
  state = { ...getSettings(), [section]: { ...state[section], ...patch } };
  persist();
  emit();
}

export function replaceSettings(next: unknown) {
  state = mergeSettings(DEFAULT_SETTINGS, next);
  loaded = true;
  persist();
  emit();
}

export function resetSettings() {
  state = DEFAULT_SETTINGS;
  persist();
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === SETTINGS_KEY) {
      loadSettings();
      emit();
    }
  });
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, () => DEFAULT_SETTINGS);
}
