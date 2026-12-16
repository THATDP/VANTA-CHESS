// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/play",
  useSearchParams: () => new URLSearchParams(),
}));

import { AppProviders } from "@/components/providers/AppProviders";
import { PlayView } from "@/features/play/PlayView";
import { CustomizeView } from "@/features/customize/CustomizeView";
import { SettingsView } from "@/features/settings/SettingsView";
import { HistoryView } from "@/features/history/HistoryView";
import { HomeView } from "@/features/home/HomeView";
import { Board } from "@/components/board/Board";
import { applyMove, legalTargets } from "@/core/chess/position";
import { loadSettings, resetSettings, setSection, SETTINGS_KEY } from "@/settings/store";

const PROMOTION_FEN = "1r6/P6k/8/8/8/8/8/K7 w - - 0 1";

function PromotionBoard() {
  const [fen, setFen] = useState(PROMOTION_FEN);
  return (
    <AppProviders>
      <Board
        fen={fen}
        orientation="w"
        legalMoves={legalTargets(fen)}
        movableColor="w"
        onMove={(move) => {
          const next = applyMove(fen, move);
          if (next) setFen(next.fen);
        }}
        label="Tabuleiro de teste"
      />
    </AppProviders>
  );
}

beforeAll(() => {
  // jsdom não implementa PointerEvent: usamos MouseEvent com os campos extras.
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
    return { x: 0, y: 0, left: 0, top: 0, width: board ? 800 : 100, height: board ? 800 : 100, right: 800, bottom: 800, toJSON: () => ({}) } as DOMRect;
  };
});

afterEach(cleanup);

function tap(board: HTMLElement, file: number, rank: number) {
  const x = (file + 0.5) * 100;
  const y = (7 - rank + 0.5) * 100;
  fireEvent.pointerDown(board, { clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: "mouse" });
  fireEvent.pointerUp(board, { clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: "mouse" });
}

describe("interface (jsdom)", () => {
  it("jogo local: configura, joga por toque, promove e alterna a vez", async () => {
    render(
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
    expect(screen.getByText("Vez das brancas")).toBeTruthy();
    tap(board, 4, 1); // e2
    expect(board.querySelectorAll(".sq-dot").length).toBe(2); // e3, e4
    tap(board, 4, 3); // e4
    await waitFor(() => expect(screen.getByText("Vez das pretas")).toBeTruthy());
    expect(document.querySelector(".moves .mv")?.textContent).toContain("e4");
    // lance ilegal não altera nada
    tap(board, 0, 6); // a7
    tap(board, 0, 3); // a4 (ilegal para pretas)
    expect(screen.getByText("Vez das pretas")).toBeTruthy();
  });

  it("renderiza personalização, configurações, histórico e início sem erros", async () => {
    for (const View of [CustomizeView, SettingsView, HistoryView, HomeView]) {
      const { unmount } = render(
        <AppProviders>
          <View />
        </AppProviders>,
      );
      await waitFor(() => expect(document.body.textContent?.length).toBeGreaterThan(50));
      unmount();
    }
  });

  it("personalização atualiza o tabuleiro imediatamente", async () => {
    render(
      <AppProviders>
        <CustomizeView />
      </AppProviders>,
    );
    const before = document.querySelector<HTMLElement>(".board")?.style.getPropertyValue("--sq-dark");
    fireEvent.click(await screen.findByRole("tab", { name: "Tabuleiro" }).catch(() => screen.getByText("Tabuleiro")));
    fireEvent.click(await screen.findByText("Ébano"));
    await waitFor(() => {
      const after = document.querySelector<HTMLElement>(".board")?.style.getPropertyValue("--sq-dark");
      expect(after).toBe("#3b312a");
      expect(after).not.toBe(before);
    });
  });

  it("uses the selected piece set through capture-promotion and restores it from storage", async () => {
    resetSettings();
    setSection("board", { pieceSet: "cburnett" });
    const first = render(<PromotionBoard />);
    let board = await screen.findByRole("application", { name: "Tabuleiro de teste" });
    const initialPieces = [...board.querySelectorAll<HTMLElement>(".piece")];
    expect(initialPieces).toHaveLength(4);
    expect(initialPieces.some((piece) => piece.style.backgroundImage.includes("/pieces/cburnett/wP.svg"))).toBe(true);

    tap(board, 0, 6); // a7
    tap(board, 1, 7); // b8, captures the rook and promotes
    const promotionDialog = await screen.findByRole("dialog", { name: "Escolha a peça para a promoção" });
    fireEvent.click(within(promotionDialog).getByRole("button", { name: "Cavalo" }));
    await waitFor(() => {
      const pieces = [...board.querySelectorAll<HTMLElement>(".piece")];
      expect(pieces).toHaveLength(3);
      expect(pieces.some((piece) => piece.style.backgroundImage.includes("/pieces/cburnett/wN.svg"))).toBe(true);
    });

    const savedSettings = localStorage.getItem(SETTINGS_KEY);
    expect(savedSettings).not.toBeNull();
    expect(JSON.parse(savedSettings!).settings.board.pieceSet).toBe("cburnett");
    first.unmount();
    resetSettings();
    localStorage.setItem(SETTINGS_KEY, savedSettings!);
    expect(loadSettings().board.pieceSet).toBe("cburnett");

    render(<PromotionBoard />);
    board = await screen.findByRole("application", { name: "Tabuleiro de teste" });
    await waitFor(() => {
      expect([...board.querySelectorAll<HTMLElement>(".piece")].some(
        (piece) => piece.style.backgroundImage.includes("/pieces/cburnett/wP.svg"),
      )).toBe(true);
    });
    resetSettings();
  });
});
