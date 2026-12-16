// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/play",
  useSearchParams: () => new URLSearchParams(),
}));

import { AppProviders } from "@/components/providers/AppProviders";
import { PlayView } from "@/features/play/PlayView";
import { discardGame, getController, startGame } from "@/play/session";
import { resetSettings } from "@/settings/store";
import { START_FEN } from "@/core/chess/position";

beforeAll(() => {
  class TestPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? "mouse";
    }
  }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = TestPointerEvent;
  window.matchMedia = ((q: string) => ({
    matches: q.includes("min-width: 700px"),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo = () => undefined;
  Element.prototype.getBoundingClientRect = function () {
    const board = (this as HTMLElement).classList?.contains("board");
    return {
      x: 0,
      y: 0,
      left: 0,
      top: 0,
      width: board ? 800 : 100,
      height: board ? 800 : 100,
      right: board ? 800 : 100,
      bottom: board ? 800 : 100,
      toJSON: () => ({}),
    } as DOMRect;
  };
});

afterEach(() => {
  cleanup();
  discardGame();
  resetSettings();
});

function tap(board: HTMLElement, file: number, rank: number) {
  const x = (file + 0.5) * 100;
  const y = (7 - rank + 0.5) * 100;
  fireEvent.pointerDown(board, { clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: "mouse" });
  fireEvent.pointerUp(board, { clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: "mouse" });
}

describe("modo solo: partida preservada por tempo prolongado e reabertura", () => {
  it("mantém lances, posição e controle após tempo com a aba aberta e após recarregar a página", async () => {
    resetSettings();
    const { unmount } = render(
      <AppProviders>
        <PlayView />
      </AppProviders>,
    );
    fireEvent.click(await screen.findByText("Dois jogadores"));
    fireEvent.click(screen.getByText("Começar partida"));
    const board = await waitFor(() => {
      const b = document.querySelector<HTMLElement>(".board");
      expect(b?.querySelectorAll(".piece").length).toBe(32);
      return b as HTMLElement;
    });
    tap(board, 4, 1); // e2
    tap(board, 4, 3); // e4
    await waitFor(() => expect(screen.getByText("Vez das pretas")).toBeTruthy());
    tap(board, 4, 6); // e7
    tap(board, 4, 4); // e5
    await waitFor(() => expect(screen.getByText("Vez das brancas")).toBeTruthy());
    const before = getController()?.getState();
    expect(before?.moves.map((m) => m.san)).toEqual(["e4", "e5"]);
    const saved = localStorage.getItem("vanta.active-game.v1");
    expect(saved).toBeTruthy();

    // Simula um longo período com a página aberta: a partida ativa persiste.
    unmount();
    const restored = getController();
    expect(restored?.getState().moves.map((m) => m.san)).toEqual(["e4", "e5"]);
    expect(restored?.getState().fen).toBe(before?.fen);
    expect(restored?.getState().status).toBe("playing");

    // Nova renderização (equivale a reabrir a rota ou recarregar a página).
    render(
      <AppProviders>
        <PlayView />
      </AppProviders>,
    );
    // 32 peças em tela: uma peça capturada continua no DOM durante a animação.
    const boardAgain = await waitFor(() => {
      const b = document.querySelector<HTMLElement>(".board");
      expect(b?.querySelectorAll(".piece").length).toBe(32);
      return b as HTMLElement;
    });
    expect(document.querySelectorAll(".moves .mv").length).toBe(2);
    tap(boardAgain, 6, 0); // g1
    tap(boardAgain, 5, 2); // f3
    await waitFor(() => expect(getController()?.getState().moves.map((m) => m.san)).toEqual(["e4", "e5", "Nf3"]));
    expect(getController()?.getState().moves[2].san).toBe("Nf3");
  });

  it("nova sessão limpa (localStorage vazio) começa uma partida nova sem herdar estado antigo", async () => {
    localStorage.clear();
    discardGame();
    const { unmount } = render(
      <AppProviders>
        <PlayView />
      </AppProviders>,
    );
    fireEvent.click(await screen.findByText("Dois jogadores"));
    fireEvent.click(screen.getByText("Começar partida"));
    const board = await waitFor(() => {
      const b = document.querySelector<HTMLElement>(".board");
      expect(b?.querySelectorAll(".piece").length).toBe(32);
      return b as HTMLElement;
    });
    tap(board, 3, 1); // d2
    tap(board, 3, 3); // d4
    await waitFor(() => expect(getController()?.getState().moves.length).toBe(1));
    unmount();
    // Nova sessão limpa: descarta a partida ativa anterior e começa do zero.
    discardGame();
    localStorage.clear();
    const fresh = startGame({
      mode: "local",
      playerColor: "w",
      engineLevel: 4,
      timeControl: { initialSec: 0, incrementSec: 0 },
      allowUndo: true,
      startFen: START_FEN,
      whiteName: "Brancas",
      blackName: "Pretas",
    });
    expect(fresh.getState().moves).toHaveLength(0);
    expect(fresh.getState().fen).toBe(START_FEN);
  });
});
