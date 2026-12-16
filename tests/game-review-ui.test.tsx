// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useState } from "react";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/analysis",
  useSearchParams: () => new URLSearchParams(),
}));

import { AppProviders } from "@/components/providers/AppProviders";
import { GameReviewPanel } from "@/features/analysis/GameReviewPanel";
import { RetryTrainer } from "@/features/analysis/RetryTrainer";
import { reviewGame, buildRetryPrompts, type RetryPrompt } from "@/analysis/gameReview";
import { START_FEN, applyUci, uciLineToSan } from "@/core/chess/position";
import type { MoveRecord } from "@/core/chess/types";

function buildMoves(uci: string[]): MoveRecord[] {
  const out: MoveRecord[] = [];
  let fen = START_FEN;
  uci.forEach((line, index) => {
    const move = applyUci(fen, line, index + 1);
    if (!move) throw new Error(`Illegal test move ${line}`);
    out.push(move);
    fen = move.fen;
  });
  return out;
}

const FOOL_UCI = ["f2f3", "e7e5", "g2g4", "d8h4"];
const FOOL_MOVES = buildMoves(FOOL_UCI);
// Legal engine references at each ply: after 1. f3 e5 White's best is 2. e4.
const FOOL_EVALS = [
  { score: { type: "cp" as const, value: 0 }, best: "e2e4" },
  { score: { type: "cp" as const, value: -40 }, best: "e7e5" },
  { score: { type: "cp" as const, value: -35 }, best: "e2e4" },
  { score: { type: "cp" as const, value: -500 }, best: "e2e4" },
  { score: { type: "mate" as const, value: -1 }, best: null },
];
const FOOL_REVIEW = reviewGame({
  moves: FOOL_MOVES,
  evals: FOOL_EVALS,
  result: "0-1",
  resolveSan: (ply, uci) => uciLineToSan(ply === 1 ? START_FEN : FOOL_MOVES[ply - 2].fen, [uci], 1)[0] ?? null,
});
const FOOL_PROMPTS = buildRetryPrompts(FOOL_REVIEW, FOOL_MOVES, START_FEN);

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

describe("GameReviewPanel", () => {
  function renderPanel(overrides: Partial<React.ComponentProps<typeof GameReviewPanel>> = {}) {
    const onGoToPly = vi.fn();
    render(
      <AppProviders>
        <GameReviewPanel
          review={FOOL_REVIEW}
          moves={FOOL_MOVES}
          startFen={START_FEN}
          mainIds={[0, 1, 2, 3, 4]}
          evals={FOOL_EVALS}
          currentPly={0}
          onGoToPly={onGoToPly}
          onStartRetry={vi.fn()}
          onStartReview={vi.fn()}
          reviewing={false}
          progress={null}
          onStopReview={vi.fn()}
          canExport
          {...overrides}
        />
      </AppProviders>,
    );
    return { onGoToPly };
  }

  it("shows opening name, accuracy per side, counts and the turning point", () => {
    const { onGoToPly } = renderPanel();
    expect(screen.getByText(/Barnes Opening: Fool's Mate/)).toBeTruthy();
    expect(screen.getByText(/A00/)).toBeTruthy();
    expect(screen.getByText(/Vitória das pretas/)).toBeTruthy();
    // Accuracy cards for both sides and the accuracy percentages.
    expect(screen.getByText("Brancas")).toBeTruthy();
    expect(screen.getByText("Pretas")).toBeTruthy();
    // Turning point button jumps to the blunder ply.
    const turning = screen.getByRole("button", { name: /Ponto de virada no lance 2\. g4/ });
    fireEvent.click(turning);
    expect(onGoToPly).toHaveBeenCalledWith(3);
    // Export actions are available when the review is complete.
    expect(screen.getByRole("button", { name: /Copiar relatório/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Baixar \.md/ })).toBeTruthy();
  });

  it("filters moves and expands a move row with the engine reference", () => {
    renderPanel();
    fireEvent.click(screen.getByRole("radio", { name: "Lances" }));
    expect(screen.getByText("g4")).toBeTruthy();
    expect(screen.getByText("Qh4#")).toBeTruthy();
    // Errors filter keeps only inaccuracy/mistake/blunder.
    fireEvent.click(screen.getByRole("radio", { name: "Erros" }));
    expect(screen.queryByText("Qh4#")).toBeNull();
    expect(screen.getByText("g4")).toBeTruthy();
    // Expanding the row reveals the engine suggestion and coach note.
    fireEvent.click(screen.getByText("g4").closest("button")!);
    expect(screen.getByText(/Perda:/)).toBeTruthy();
    expect(screen.getByText(/Melhor era/)).toBeTruthy();
    // Highlights filter is empty for this game.
    fireEvent.click(screen.getByRole("radio", { name: "Destaques" }));
    expect(screen.getByText(/Nenhum lance brilhante/)).toBeTruthy();
  });

  it("lists training prompts in the coach tab and starts a retry", () => {
    const onStartRetry = vi.fn();
    renderPanel({ onStartRetry });
    fireEvent.click(screen.getByRole("radio", { name: "Treino" }));
    expect(screen.getByText("Resumo do treinador")).toBeTruthy();
    const trainButtons = screen.getAllByRole("button", { name: "Treinar" });
    expect(trainButtons.length).toBe(FOOL_PROMPTS.length);
    fireEvent.click(trainButtons[0]);
    expect(onStartRetry).toHaveBeenCalledWith(FOOL_PROMPTS[0]);
  });

  it("shows review progress and the stop button while running", () => {
    const onStopReview = vi.fn();
    renderPanel({ reviewing: true, progress: { done: 2, total: 5 }, onStopReview, canExport: false });
    expect(screen.getByText("Analisando com Stockfish…")).toBeTruthy();
    expect(screen.getByText("2/5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Interromper/ }));
    expect(onStopReview).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Copiar relatório/ })).toBeNull();
  });
});

describe("RetryTrainer", () => {
  function Harness({ prompt }: { prompt: RetryPrompt }) {
    const [index, setIndex] = useState(0);
    return (
      <AppProviders>
        <RetryTrainer
          key={`${prompt.ply}:${prompt.fen}`}
          prompt={prompt}
          index={index}
          total={2}
          onNext={() => setIndex((value) => value + 1)}
          onPrevious={() => setIndex((value) => Math.max(0, value - 1))}
          onClose={() => undefined}
        />
      </AppProviders>
    );
  }

  it("explains the mistake, reveals a hint, plays a wrong move and accepts the best move", async () => {
    const prompt = FOOL_PROMPTS[0];
    expect(prompt.ply).toBe(3);
    render(<Harness prompt={prompt} />);
    expect(screen.getByText(/você jogou g4/i)).toBeTruthy();
    expect(screen.getByText(/Lance 2\. — encontre o melhor lance/)).toBeTruthy();

    // Hint reveals the reference move.
    fireEvent.click(screen.getByRole("button", { name: /Ver dica/ }));
    expect(screen.getByText(/começa com/)).toBeTruthy();

    const board = document.querySelector(".board") as HTMLElement;
    expect(board).toBeTruthy();

    // Wrong attempt: 2. a3 (a2→a3), which is legal but not the best move.
    tap(board, 0, 1); // a2
    tap(board, 0, 2); // a3
    expect(await screen.findByText(/você jogou a3/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Tentar outra vez/ })).toBeTruthy();

    // Undo and play the correct move: 2. e4 (e2→e4).
    fireEvent.click(screen.getByRole("button", { name: /Tentar outra vez/ }));
    await waitFor(() => expect(screen.queryByText(/você jogou a3/i)).toBeNull());
    const boardAgain = document.querySelector(".board") as HTMLElement;
    tap(boardAgain, 4, 1); // e2
    tap(boardAgain, 4, 3); // e4
    expect(await screen.findByText(/Exato! Esse é o lance que o motor indicava\./, {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByText(/Referência:/)).toBeTruthy();
    expect(screen.getByText(/na partida foi/)).toBeTruthy();
  });
});
