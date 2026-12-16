// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/online",
  useSearchParams: () => new URLSearchParams(),
}));

const mocks = vi.hoisted(() => ({
  hub: { social: null as unknown, notifications: [] as unknown[], socialLoading: false },
  searchUsers: vi.fn(),
}));

vi.mock("@/online/hub", () => ({
  useHub: () => mocks.hub,
  refreshSocial: vi.fn(async () => undefined),
  refreshHub: vi.fn(),
  markNotificationRead: vi.fn(async () => undefined),
}));

vi.mock("@/online/client", () => ({
  searchUsers: mocks.searchUsers,
  sendFriendRequest: vi.fn(),
  respondFriendRequest: vi.fn(),
  cancelFriendRequest: vi.fn(),
  removeFriend: vi.fn(),
  createGameInvite: vi.fn(),
  respondGameInvite: vi.fn(),
  cancelGameInvite: vi.fn(),
}));

import { AppProviders } from "@/components/providers/AppProviders";
import { OnlineSocialPanel } from "@/features/online/OnlineSocialPanel";
import type { SocialState, UserSearchResult } from "@/online/types";

const BOB = "22222222-2222-4222-8222-222222222222";

function searchResult(overrides: Partial<UserSearchResult> = {}): UserSearchResult {
  return {
    id: BOB,
    username: "Bob_Test01",
    displayName: "Bob Test",
    avatarUrl: null,
    isGuest: false,
    relationship: "none",
    requestId: null,
    presence: null,
    ...overrides,
  };
}

function socialState(overrides: Partial<SocialState> = {}): SocialState {
  return {
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    incomingInvites: [],
    outgoingInvites: [],
    serverNowMs: Date.now(),
    ...overrides,
  };
}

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
  mocks.searchUsers.mockReset();
  mocks.hub.social = null;
});

async function searchFor(term: string) {
  render(
    <AppProviders>
      <OnlineSocialPanel onOpenGame={() => undefined} />
    </AppProviders>,
  );
  fireEvent.change(screen.getByLabelText("Pesquisar por nome de usuário"), { target: { value: term } });
  fireEvent.click(screen.getByRole("button", { name: /Buscar/ }));
  await screen.findByText("Resultados");
}

/** The search results block, isolated from the friends list ("Sua lista"). */
function resultsSection(): HTMLElement {
  const section = screen.getByText("Resultados").parentElement;
  if (!section) throw new Error("Resultados section missing");
  return section;
}

describe("painel social: privacidade da presença na pesquisa", () => {
  it("não mostra ponto nem rótulo de presença para quem não é amigo", async () => {
    mocks.hub.social = socialState();
    mocks.searchUsers.mockResolvedValue([searchResult({ relationship: "none", presence: null })]);
    await searchFor("bob_");
    const results = resultsSection();
    expect(within(results).getByText("@Bob_Test01")).toBeTruthy();
    expect(within(results).queryByText(/Online|Ausente|Offline/)).toBeNull();
    expect(results.querySelector(".online-presence-dot")).toBeNull();
    // A ação de adicionar continua disponível.
    expect(within(results).getByRole("button", { name: /Adicionar/ })).toBeTruthy();
  });

  it("mostra a presença quando a pesquisa devolve um amigo", async () => {
    mocks.hub.social = socialState({
      friends: [{
        profile: { id: BOB, username: "Bob_Test01", displayName: "Bob Test", avatarUrl: null, isGuest: false },
        presence: "online",
        since: new Date().toISOString(),
      }],
    });
    mocks.searchUsers.mockResolvedValue([searchResult({ relationship: "friends", presence: "online" })]);
    await searchFor("bob_");
    const results = resultsSection();
    expect(within(results).getByText("@Bob_Test01 · Online")).toBeTruthy();
    expect(results.querySelector(".online-presence-dot.is-online")).not.toBeNull();
    expect(within(results).getByText("Amigos")).toBeTruthy();
  });

  it("passa a mostrar a presença do estado social quando a amizade é confirmada", async () => {
    mocks.hub.social = socialState();
    mocks.searchUsers.mockResolvedValue([searchResult({ relationship: "none", presence: null })]);
    const view = render(
      <AppProviders>
        <OnlineSocialPanel onOpenGame={() => undefined} />
      </AppProviders>,
    );
    fireEvent.change(screen.getByLabelText("Pesquisar por nome de usuário"), { target: { value: "bob_" } });
    fireEvent.click(screen.getByRole("button", { name: /Buscar/ }));
    await screen.findByText("Resultados");
    await waitFor(() => expect(mocks.searchUsers).toHaveBeenCalledWith("bob_"));
    expect(within(resultsSection()).queryByText(/Online|Ausente|Offline/)).toBeNull();

    // The friendship now exists in social state: the same search row should
    // pick up the live presence from the friends list without a new search.
    mocks.hub.social = socialState({
      friends: [{
        profile: { id: BOB, username: "Bob_Test01", displayName: "Bob Test", avatarUrl: null, isGuest: false },
        presence: "away",
        since: new Date().toISOString(),
      }],
    });
    view.rerender(
      <AppProviders>
        <OnlineSocialPanel onOpenGame={() => undefined} />
      </AppProviders>,
    );
    await waitFor(() => expect(within(resultsSection()).getByText("@Bob_Test01 · Ausente")).toBeTruthy());
    expect(resultsSection().querySelector(".online-presence-dot.is-away")).not.toBeNull();
  });
});
