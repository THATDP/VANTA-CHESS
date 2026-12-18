// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrainingDashboard } from "@/features/training/TrainingDashboard";
import {
  defaultOptions,
  type Entry,
  type Options,
} from "@/features/training/session";
import { puzzles } from "@/features/training/engine";

const navigation = vi.hoisted(() => ({ path: "/training/", collapsed: false }));
vi.mock("next/navigation", () => ({ usePathname: () => navigation.path }));
vi.mock("@/settings/store", () => ({
  useSettings: () => ({ interface: { navCollapsed: navigation.collapsed } }),
  setSection: vi.fn(),
}));
vi.mock("@/features/online/NotificationCenter", () => ({
  NotificationBell: () => null,
  OnlineBanner: () => null,
}));
vi.mock("@/online/hub", () => ({
  ensureHubStarted: vi.fn(),
  presentBrowserNotification: vi.fn(),
  setNotificationPresenter: vi.fn(),
}));
import { AppShell } from "@/components/layout/AppShell";

afterEach(() => {
  cleanup();
  navigation.path = "/training/";
  navigation.collapsed = false;
});

function setup({
  available = 34,
  history = [],
  options = defaultOptions,
  storageError = false,
}: {
  available?: number;
  history?: Entry[];
  options?: Options;
  storageError?: boolean;
} = {}) {
  const onBegin = vi.fn();
  function Harness() {
    const [settings, setOptions] = useState(options);
    return (
      <TrainingDashboard
        options={settings}
        setOptions={setOptions}
        available={available}
        themes={["fork", "mate"]}
        history={history}
        legacy={[]}
        sessions={[]}
        storageError={storageError}
        finished={false}
        endReason="completed"
        onBegin={onBegin}
      />
    );
  }
  render(<Harness />);
  return onBegin;
}

describe("Treino integrado à navegação original", () => {
  it.each(["/training", "/training/"])(
    "marca a rota %s ativa na lateral e na navegação móvel",
    (path) => {
      navigation.path = path;
      render(
        <AppShell>
          <div>Conteúdo</div>
        </AppShell>,
      );
      const navs = screen.getAllByRole("navigation");
      expect(navs).toHaveLength(2);
      for (const nav of navs) {
        const link = within(nav).getByRole("link", { name: "Treino" });
        expect(link.getAttribute("href")?.replace(/\/$/, "")).toBe("/training");
        expect(link.getAttribute("aria-current")).toBe("page");
      }
    },
  );
  it("preserva nome acessível e tooltip ao recolher, sem ativar Treino em outra página", () => {
    navigation.collapsed = true;
    navigation.path = "/analysis";
    render(
      <AppShell>
        <div>Conteúdo</div>
      </AppShell>,
    );
    const link = within(screen.getAllByRole("navigation")[0]).getByRole(
      "link",
      { name: "Treino" },
    );
    expect(link.title).toBe("Treino");
    expect(link.hasAttribute("aria-current")).toBe(false);
    expect(link.querySelector("svg")).not.toBeNull();
    expect(link.querySelector("span")).toBeNull();
  });
});

describe("Apresentação e controles de Treino", () => {
  it("mostra a base real, acessos e estado vazio sem inventar progresso", () => {
    setup();
    expect(screen.getByText(String(puzzles.length))).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Nesta área" })).toBeTruthy();
    expect(
      screen.getByText("Nenhuma tentativa registrada nesta versão."),
    ).toBeTruthy();
    expect(
      within(
        screen.getByRole("region", { name: "Resumo do progresso" }),
      ).getAllByText("—"),
    ).toHaveLength(2);
    for (const label of ["Fácil", "Intermediário", "Difícil", "Especialista"])
      expect(
        screen.getByRole("button", { name: `Iniciar treino ${label}` }),
      ).toBeTruthy();
  });
  it("inicia cada dificuldade sem carregar filtros personalizados no início rápido", () => {
    const onBegin = setup({
      options: { ...defaultOptions, themes: ["fork"], count: 50, hints: false },
    });
    ["Fácil", "Intermediário", "Difícil", "Especialista"].forEach(
      (label, i) => {
        fireEvent.click(
          screen.getByRole("button", { name: `Iniciar treino ${label}` }),
        );
        expect(onBegin).toHaveBeenLastCalledWith({
          ...defaultOptions,
          difficulties: [i],
        });
      },
    );
    expect(
      (
        screen.getByRole("spinbutton", {
          name: "Quantidade",
        }) as HTMLInputElement
      ).value,
    ).toBe("50");
    expect(
      (screen.getByRole("checkbox", { name: "fork" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
  });
  it("mantém todas as configurações editáveis e envia o início personalizado sem preset", () => {
    const onBegin = setup();
    const count = screen.getByRole("spinbutton", {
      name: "Quantidade",
    }) as HTMLInputElement;
    fireEvent.change(count, { target: { value: "12" } });
    expect(count.value).toBe("12");
    fireEvent.click(screen.getByLabelText("Quantidade indeterminada"));
    expect(count.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Quantidade indeterminada"));
    expect(count.disabled).toBe(false);
    fireEvent.click(screen.getByText("Configurações avançadas"));
    for (const name of [
      "Repetir problemas com erro ou desistência",
      "Permitir dicas",
      "Permitir revelar solução",
      "Misturar ordem",
      "Permitir repetição para completar a quantidade",
    ]) {
      const input = screen.getByLabelText(name) as HTMLInputElement;
      const before = input.checked;
      fireEvent.click(input);
      expect(input.checked).toBe(!before);
    }
    for (const name of ["Tempo por problema", "Tempo total"]) {
      const select = screen.getByLabelText(name) as HTMLSelectElement;
      fireEvent.change(select, { target: { value: "180" } });
      expect(select.value).toBe("180");
    }
    fireEvent.click(screen.getByRole("button", { name: "Começar" }));
    expect(onBegin).toHaveBeenCalledWith();
  });
  it("bloqueia início personalizado sem resultados, mantendo início rápido disponível", () => {
    setup({ available: 0 });
    expect(
      (screen.getByRole("button", { name: "Começar" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Iniciar treino Fácil",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false);
    expect(
      screen.getByText(/Selecione uma dificuldade ou remova temas/),
    ).toBeTruthy();
  });
  it("apresenta métricas existentes, data, dica e erros sem mudar seu cálculo", () => {
    setup({
      history: [
        {
          id: "real-1",
          result: "resolvido",
          date: "2026-12-18T10:00:00Z",
          errors: 0,
          elapsedMs: 10000,
          rating: 1100,
          themes: ["fork"],
          hinted: false,
        },
        {
          id: "real-2",
          result: "desistiu",
          date: "2026-12-18T09:00:00Z",
          errors: 2,
          elapsedMs: 30000,
          rating: 1700,
          themes: ["mate"],
          hinted: true,
        },
      ],
    });
    const summary = screen.getByRole("region", { name: "Resumo do progresso" });
    expect(within(summary).getByText("50.0%")).toBeTruthy();
    expect(within(summary).getByText("0:20")).toBeTruthy();
    expect(screen.getByText(/real-2 · 2 erro\(s\) · dica · 0:30/)).toBeTruthy();
    expect(
      screen
        .getByRole("progressbar", { name: "Precisão Fácil" })
        .getAttribute("value"),
    ).toBe("100");
  });
  it("expõe falha de armazenamento em alerta", () => {
    setup({ storageError: true });
    expect(screen.getByRole("alert").textContent).toMatch(
      /Não foi possível salvar/,
    );
  });
});
