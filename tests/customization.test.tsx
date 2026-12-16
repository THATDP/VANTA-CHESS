// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/customize",
  useSearchParams: () => new URLSearchParams(),
}));

import { AppProviders } from "@/components/providers/AppProviders";
import { CustomizeView } from "@/features/customize/CustomizeView";
import { PIECE_SETS, getPieceSet } from "@/customization/pieceSets";
import { loadSettings, resetSettings, SETTINGS_KEY } from "@/settings/store";

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: q.includes("min-width: 700px"),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo = () => undefined;
  Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, toJSON: () => ({}) } as DOMRect;
  };
});

afterEach(() => {
  cleanup();
  resetSettings();
});

describe("personalização: conjuntos 3D (Staunton)", () => {
  it("lista os cinco conjuntos 3D com pré-visualização WebP real e aplica ao tabuleiro", async () => {
    resetSettings();
    const threeDee = PIECE_SETS.filter((set) => set.category === "3D");
    expect(threeDee.map((set) => set.id)).toEqual([
      "s3d-wood",
      "s3d-modern",
      "s3d-metal",
      "s3d-glass",
      "s3d-jade",
    ]);
    expect(threeDee.every((set) => set.ext === "webp")).toBe(true);
    expect(getPieceSet("s3d-wood").license).toBe("MIT");
    expect(getPieceSet("s3d-wood").licenseUrl).toBe("/pieces/STAUNTON-PIECES-LICENSE.txt");

    render(
      <AppProviders>
        <CustomizeView />
      </AppProviders>,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "3D" }));
    const wood = await screen.findByText("Staunton Madeira");
    expect(screen.getByText("Madeira Moderna")).toBeTruthy();
    expect(screen.getByText("Metal")).toBeTruthy();
    expect(screen.getByText("Vidro")).toBeTruthy();
    expect(screen.getByText("Jade")).toBeTruthy();

    const minis = [...document.querySelectorAll<HTMLElement>(".mini-piece")];
    expect(minis.length).toBe(5 * 12);
    expect(minis.some((mini) => mini.style.backgroundImage.includes("/pieces/s3d-wood/wK.webp"))).toBe(true);
    expect(minis.some((mini) => mini.style.backgroundImage.includes("/pieces/s3d-jade/bQ.webp"))).toBe(true);

    fireEvent.click(wood);
    await waitFor(() => {
      const board = document.querySelector<HTMLElement>(".board");
      const pieces = [...(board?.querySelectorAll<HTMLElement>(".piece") ?? [])];
      expect(pieces.length).toBeGreaterThan(0);
      expect(pieces.every((piece) => piece.style.backgroundImage.includes("/pieces/s3d-wood/"))).toBe(true);
      expect(pieces.some((piece) => piece.style.backgroundImage.includes("wK.webp"))).toBe(true);
    });
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    expect(saved.settings.board.pieceSet).toBe("s3d-wood");
    expect(loadSettings().board.pieceSet).toBe("s3d-wood");
    expect(screen.getAllByText(/James Clarke/).length).toBeGreaterThanOrEqual(5);
    expect(screen.getAllByText(/MIT/).length).toBeGreaterThanOrEqual(5);
  });

  it("mantém o conjunto vetorial selecionável e alterna entre 3D e SVG sem perder a configuração", async () => {
    resetSettings();
    render(
      <AppProviders>
        <CustomizeView />
      </AppProviders>,
    );
    fireEvent.click(await screen.findByRole("tab", { name: "3D" }));
    fireEvent.click(await screen.findByText("Metal"));
    await waitFor(() => expect(loadSettings().board.pieceSet).toBe("s3d-metal"));
    fireEvent.click(screen.getByRole("tab", { name: "Todos" }));
    fireEvent.click(await screen.findByText("Cburnett"));
    await waitFor(() => expect(loadSettings().board.pieceSet).toBe("cburnett"));
    const pieces = [...document.querySelectorAll<HTMLElement>(".board .piece")];
    expect(pieces.every((piece) => piece.style.backgroundImage.includes("/pieces/cburnett/"))).toBe(true);
  });
});
