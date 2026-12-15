"use client";

import { useSyncExternalStore } from "react";
import { LocalGameController } from "@/core/controller/localController";
import type { GameConfig, GameState, PersistedGame } from "@/core/controller/types";
import { gameRepository, storedFromState } from "@/storage/games";

/**
 * Sessão de jogo ativa. Vive fora da árvore React para sobreviver à navegação
 * entre páginas, é persistida a cada lance (localStorage) e registrada no
 * histórico (IndexedDB) quando termina.
 */
const ACTIVE_KEY = "vanta.active-game.v1";

let controller: LocalGameController | null = null;
let restored = false;
let unsubscribe: (() => void) | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function reportError(message: string) {
  if (typeof window !== "undefined")
    window.dispatchEvent(new CustomEvent("vanta:error", { detail: message }));
}

function persistActive() {
  if (!controller) return;
  try {
    localStorage.setItem(ACTIVE_KEY, JSON.stringify(controller.serialize()));
  } catch {
    /* sem espaço — a partida continua apenas em memória */
  }
}

async function recordIfFinished(ctrl: LocalGameController) {
  const state = ctrl.getState();
  if (state.status !== "over" || ctrl.recorded) return;
  ctrl.markRecorded();
  const stored = storedFromState(state);
  persistActive();
  if (!stored) return;
  try {
    await gameRepository.save(stored);
  } catch {
    reportError("Não foi possível salvar a partida no histórico deste navegador.");
  }
}

function attach(ctrl: LocalGameController) {
  unsubscribe?.();
  unsubscribe = ctrl.subscribe(() => {
    persistActive();
    void recordIfFinished(ctrl);
  });
}

function restore() {
  if (restored || typeof window === "undefined") return;
  restored = true;
  try {
    const raw = localStorage.getItem(ACTIVE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as PersistedGame;
    if (data.v !== 1) return;
    controller = new LocalGameController(data.config, data);
    attach(controller);
    void recordIfFinished(controller);
  } catch {
    localStorage.removeItem(ACTIVE_KEY);
  }
}

export function getController(): LocalGameController | null {
  restore();
  return controller;
}

export function startGame(config: GameConfig): LocalGameController {
  restore();
  controller?.dispose();
  controller = new LocalGameController(config);
  attach(controller);
  persistActive();
  emit();
  return controller;
}

export function discardGame() {
  restore();
  unsubscribe?.();
  unsubscribe = null;
  controller?.dispose();
  controller = null;
  try {
    localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* ignore */
  }
  emit();
}

export function clearActiveGameStorage() {
  try {
    localStorage.removeItem(ACTIVE_KEY);
  } catch {
    /* ignore */
  }
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

export function useController(): LocalGameController | null {
  return useSyncExternalStore(subscribe, getController, () => null);
}

export function useGameState(ctrl: LocalGameController | null): GameState | null {
  return useSyncExternalStore(
    (l) => (ctrl ? ctrl.subscribe(l) : () => undefined),
    () => (ctrl ? ctrl.getState() : null),
    () => null,
  );
}
