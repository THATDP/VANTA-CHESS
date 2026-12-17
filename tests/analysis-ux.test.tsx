// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/analysis",
  useSearchParams: () => new URLSearchParams(),
}));

import { AppProviders } from "@/components/providers/AppProviders";
import { AnalysisView } from "@/features/analysis/AnalysisView";
import { DetailedMoveTable, type DetailRow } from "@/features/analysis/DetailedMoveTable";
import { TreeMoveList } from "@/features/analysis/TreeMoveList";
import { VerdictIcon } from "@/features/analysis/VerdictIcon";
import { verdictLabel, type ReviewVerdict } from "@/analysis/gameReview";
import { ROOT, mainline, treeFromMoves } from "@/analysis/tree";
import { START_FEN, applyUci } from "@/core/chess/position";
import type { MoveRecord } from "@/core/chess/types";
import { getSettings, loadSettings, resetSettings, setSection, SETTINGS_KEY } from "@/settings/store";
import * as engineReview from "@/engine/review";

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
    return { x: 0, y: 0, left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, toJSON: () => ({}) } as DOMRect;
  };
});

beforeEach(() => {
  localStorage.clear();
  resetSettings();
  // Sem motor no jsdom: a análise automática fica desligada nos testes.
  setSection("engine", { autoAnalyze: false });
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ALL_VERDICTS: ReviewVerdict[] = [
  "brilliant",
  "great",
  "best",
  "excellent",
  "good",
  "book",
  "inaccuracy",
  "mistake",
  "miss",
  "blunder",
];

function buildTree(uci: string[]) {
  const moves: MoveRecord[] = [];
  let fen = START_FEN;
  uci.forEach((line, index) => {
    const move = applyUci(fen, line, index + 1);
    if (!move) throw new Error(`Illegal test move ${line}`);
    moves.push(move);
    fen = move.fen;
  });
  return treeFromMoves(START_FEN, moves);
}

describe("VerdictIcon", () => {
  it("renders one labelled vector icon per classification, without emojis", () => {
    render(
      <>
        {ALL_VERDICTS.map((verdict) => (
          <VerdictIcon key={verdict} verdict={verdict} />
        ))}
      </>,
    );
    const imgs = screen.getAllByRole("img");
    expect(imgs).toHaveLength(ALL_VERDICTS.length);
    for (const verdict of ALL_VERDICTS) {
      expect(screen.getByRole("img", { name: verdictLabel(verdict) })).toBeTruthy();
    }
    // Linguagem vetorial: nenhum emoji nos ícones.
    expect(document.body.innerHTML).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(document.querySelectorAll("svg text")).toHaveLength(0);
  });

  it("gives Brilliant a special badge and exposes the reason as tooltip", () => {
    render(<VerdictIcon verdict="brilliant" reason="Sacrifício sólido: o material entregue é compensado." />);
    const svg = screen.getByRole("img", { name: "Brilhante" });
    expect(svg.classList.contains("verdict-icon")).toBe(true);
    expect(svg.classList.contains("verdict-icon--brilliant")).toBe(true);
    expect(svg.classList.contains("q-brilliant")).toBe(true);
    expect(svg.querySelector("title")?.textContent).toMatch(/Sacrifício sólido/);
  });

  it("falls back to the label as tooltip when there is no reason", () => {
    render(<VerdictIcon verdict="miss" />);
    const svg = screen.getByRole("img", { name: "Oportunidade perdida" });
    expect(svg.querySelector("title")?.textContent).toBe("Oportunidade perdida");
  });
});

describe("TreeMoveList com classificações", () => {
  it("shows partial engine classifications on the correct moves without text glyphs", () => {
    const tree = buildTree(["e2e4", "e7e5", "g1f3"]);
    const ids = mainline(tree);
    render(<TreeMoveList tree={tree} current={ids[0]} onSelect={() => undefined} notation="san"
      quality={(id) => id === ids[1] ? "best" : id === ids[2] ? "blunder" : undefined} />);
    expect(screen.getByRole("button", { name: /e4/ }).querySelector('[aria-label="Melhor lance"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: /e5/ }).querySelector('[aria-label="Erro grave"]')).toBeTruthy();
    expect(screen.getByRole("button", { name: /Nf3/ }).querySelector("svg")).toBeNull();
  });

  it("shows the review icon next to the notation", () => {
    const tree = buildTree(["e2e4", "e7e5", "g1f3"]);
    const ids = mainline(tree);
    render(
      <TreeMoveList
        tree={tree}
        current={ids[0]}
        onSelect={() => undefined}
        notation="san"
        quality={() => undefined}
        verdict={(id) => (id === ids[1] ? "brilliant" : undefined)}
      />,
    );
    expect(screen.getByRole("img", { name: "Brilhante" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /e5/ })).toBeTruthy();
    // Movimentos sem classificação continuam sem ícone.
    expect(screen.getAllByRole("img")).toHaveLength(1);
    expect(ROOT).toBe(0);
  });
});

describe("DetailedMoveTable", () => {
  const rows: DetailRow[] = [
    {
      no: 1,
      turning: false,
      white: {
        ply: 1,
        san: "e4",
        verdict: "book",
        reason: null,
        evalText: "+0.20",
        deltaText: "+0.10",
        deltaTone: "up",
        bestSan: null,
        showBest: false,
      },
      black: {
        ply: 2,
        san: "e5",
        verdict: "book",
        reason: null,
        evalText: "+0.15",
        deltaText: "−0.05",
        deltaTone: "down",
        bestSan: null,
        showBest: false,
      },
    },
    {
      no: 2,
      turning: true,
      white: {
        ply: 3,
        san: "Qxf7+",
        verdict: "brilliant",
        reason: "Sacrifício sólido: o material entregue é compensado pela iniciativa.",
        evalText: "+1.40",
        deltaText: "+1.20",
        deltaTone: "up",
        bestSan: "Nf3",
        showBest: true,
      },
      black: {
        ply: 4,
        san: "Kxf7",
        verdict: "blunder",
        reason: "Perda decisiva de avaliação.",
        evalText: "−6.00",
        deltaText: "−7.40",
        deltaTone: "down",
        bestSan: "Qe7",
        showBest: true,
      },
    },
  ];

  it("shows number, moves, icons, names, evals and deltas per side", () => {
    const onSelect = vi.fn();
    render(<DetailedMoveTable rows={rows} currentPly={0} onSelect={onSelect} />);
    expect(screen.getByRole("columnheader", { name: "Brancas" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Pretas" })).toBeTruthy();
    // Os nomes aparecem na tabela (os <title> dos ícones repetem o rótulo).
    expect(screen.getAllByText("Teoria", { selector: ".dt-name" })).toHaveLength(2);
    expect(screen.getAllByText("Erro grave", { selector: ".dt-name" })).toHaveLength(1);
    expect(screen.getByText("+0.20")).toBeTruthy();
    expect(screen.getByText("−7.40")).toBeTruthy();
    expect(screen.getAllByText("melhor:", { selector: ".dt-best" })).toHaveLength(2);
    // Brilliant: badge próprio, fundo diferenciado e tooltip com o motivo.
    const brilliant = screen.getByRole("button", { name: /Qxf7\+/ });
    expect(brilliant.classList.contains("v-brilliant")).toBe(true);
    expect(brilliant.querySelector('img[aria-label="Brilhante"], svg[aria-label="Brilhante"]')).toBeTruthy();
    expect(brilliant.querySelector("title")?.textContent).toMatch(/Sacrifício sólido/);
    // Ponto de virada marcado na linha.
    expect(document.querySelector("tr.dt-turn")).toBeTruthy();
  });

  it("navigates on click and keeps the selected ply highlighted", () => {
    const onSelect = vi.fn();
    render(<DetailedMoveTable rows={rows} currentPly={3} onSelect={onSelect} />);
    const current = screen.getByRole("button", { name: /Qxf7\+/ });
    expect(current.getAttribute("aria-current")).toBe("true");
    const other = screen.getByRole("button", { name: /Kxf7/ });
    expect(other.getAttribute("aria-current")).toBe("false");
    fireEvent.click(other);
    expect(onSelect).toHaveBeenCalledWith(4);
  });
});

describe("Análise Simples × Detalhada", () => {
  function renderView() {
    return render(
      <AppProviders>
        <AnalysisView />
      </AppProviders>,
    );
  }

  it("preserva a Análise Simples e alterna para a Detalhada com persistência", () => {
    const { container } = renderView();
    const typeGroup = screen.getByRole("radiogroup", { name: "Tipo de análise" });
    expect(within(typeGroup).getByRole("radio", { name: "Simples" }).getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector(".workspace")).toBeTruthy();
    expect(container.querySelector(".detail-workspace")).toBeNull();

    fireEvent.click(within(typeGroup).getByRole("radio", { name: "Detalhada" }));
    const detail = container.querySelector(".detail-workspace");
    expect(detail).toBeTruthy();
    expect(container.querySelector(".workspace")).toBeNull();
    expect(detail?.getAttribute("data-focus")).toBe("balanced");
    expect(screen.getByRole("radiogroup", { name: "Modo de foco" })).toBeTruthy();

    // A preferência fica gravada na infraestrutura de settings.
    const raw = localStorage.getItem(SETTINGS_KEY);
    expect(raw).toBeTruthy();
    expect(JSON.parse(raw!).settings.analysis).toEqual({ mode: "detailed", focus: "balanced" });

    // Simula uma nova sessão: o estado volta ao padrão e é recarregado do storage.
    const saved = raw!;
    cleanup();
    resetSettings();
    expect(getSettings().analysis.mode).toBe("simple");
    localStorage.setItem(SETTINGS_KEY, saved);
    loadSettings();
    expect(getSettings().analysis.mode).toBe("detailed");
    setSection("engine", { autoAnalyze: false });

    const second = renderView();
    expect(second.container.querySelector(".detail-workspace")).toBeTruthy();
    expect(
      within(screen.getByRole("radiogroup", { name: "Tipo de análise" }))
        .getByRole("radio", { name: "Detalhada" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("aplica os quatro modos de foco e persiste o último", () => {
    const { container } = renderView();
    fireEvent.click(screen.getByRole("radio", { name: "Detalhada" }));
    const focusGroup = screen.getByRole("radiogroup", { name: "Modo de foco" });

    fireEvent.click(within(focusGroup).getByRole("radio", { name: "Lances" }));
    expect(container.querySelector(".detail-workspace")?.getAttribute("data-focus")).toBe("moves");
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY!)!).settings.analysis.focus).toBe("moves");

    fireEvent.click(within(focusGroup).getByRole("radio", { name: "Gráfico" }));
    expect(container.querySelector(".detail-workspace")?.getAttribute("data-focus")).toBe("graph");
    // Foco no Gráfico traz os momentos críticos (mesmo vazios, com aviso real).
    expect(screen.getByText(/Nenhum erro ou oportunidade perdida/)).toBeTruthy();

    fireEvent.click(within(focusGroup).getByRole("radio", { name: "Tabuleiro" }));
    expect(container.querySelector(".detail-workspace")?.getAttribute("data-focus")).toBe("board");

    fireEvent.click(within(focusGroup).getByRole("radio", { name: "Equilibrado" }));
    expect(container.querySelector(".detail-workspace")?.getAttribute("data-focus")).toBe("balanced");
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY!)!).settings.analysis.focus).toBe("balanced");
  });

  it("revisa todos os lances sem contar a posição inicial e sincroniza os ícones nos dois modos", async () => {
    const evaluate = vi.spyOn(engineReview, "evaluatePosition").mockResolvedValue({ score: { type: "cp", value: 0 }, best: null, depth: 12, lines: [] });
    const { container } = renderView();
    fireEvent.click(screen.getByRole("radio", { name: "Detalhada" }));
    fireEvent.click(screen.getByRole("button", { name: "Importar" }));
    fireEvent.change(screen.getByLabelText("Texto PGN ou FEN"), { target: { value: "1. e4 e5 2. Nf3 Nc6" } });
    fireEvent.click(screen.getByRole("button", { name: "Carregar" }));
    fireEvent.click(screen.getByRole("button", { name: "Revisar" }));
    await waitFor(() => expect(container.querySelectorAll(".dt-cell .verdict-icon")).toHaveLength(4));
    expect(evaluate).toHaveBeenCalledTimes(5);
    const cells = [...container.querySelectorAll<HTMLButtonElement>(".dt-cell")];
    expect(cells.map((cell) => cell.querySelector(".dt-san")?.textContent)).toEqual(["e4", "e5", "Nf3", "Nc6"]);
    for (const cell of cells) expect(cell.querySelector('[aria-label="Teoria"]')).toBeTruthy();
    fireEvent.click(cells[0]);
    expect(cells[0].getAttribute("aria-current")).toBe("true");
    fireEvent.click(cells[3]);
    expect(cells[3].getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getByRole("radio", { name: "Simples" }));
    expect(container.querySelectorAll(".moves-inline .mv .verdict-icon")).toHaveLength(4);
  });

  it("move a tabela detalhada em sincronia com o estado da análise", () => {
    const { container } = renderView();
    fireEvent.click(screen.getByRole("radio", { name: "Detalhada" }));

    // Importa uma partida para a linha principal.
    fireEvent.click(screen.getByRole("button", { name: "Importar" }));
    fireEvent.change(screen.getByLabelText("Texto PGN ou FEN"), {
      target: { value: "1. f3 e5 2. g4 Qh4#" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Carregar" }));

    const cells = container.querySelectorAll(".dt-cell");
    expect(cells).toHaveLength(4);
    expect(screen.getByText(/Execute uma revisão/)).toBeTruthy();

    // A avaliação do ponto selecionado aparece no cabeçalho do gráfico.
    expect(screen.getByText("posição inicial")).toBeTruthy();

    // Selecionar um lance na tabela move o estado (tabuleiro/gráfico/coach leem dele).
    const g4 = screen.getByRole("button", { name: "g4" });
    expect(g4.getAttribute("aria-current")).not.toBe("true");
    fireEvent.click(g4);
    expect(screen.getByRole("button", { name: "g4" }).getAttribute("aria-current")).toBe("true");
    expect(screen.getByText(/lance 2/)).toBeTruthy();
  });
});
