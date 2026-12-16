// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  channel: {
    on: vi.fn(),
    subscribe: vi.fn(),
  },
  removeChannel: vi.fn(async () => "ok"),
  loadChatMessages: vi.fn(),
  sendChatMessage: vi.fn(),
  markChatRead: vi.fn(),
  deleteChatMessage: vi.fn(),
  editChatMessage: vi.fn(),
  reportChatMessage: vi.fn(),
  setChatBlock: vi.fn(),
  loadChatSenderProfile: vi.fn(),
  loadChatBlocks: vi.fn(),
  loadDmList: vi.fn(),
  openDmConversation: vi.fn(),
  hub: {
    social: null as unknown,
    socialLoading: false,
    notifications: [] as unknown[],
    unread: 0,
    myGames: [],
    status: "idle",
    userId: null as string | null,
  },
  refreshHub: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/online",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/online/supabase", () => {
  const channel = mocks.channel;
  return {
    supabase: {
      channel: vi.fn(() => {
        channel.on.mockReturnValue(channel);
        channel.subscribe.mockReturnValue(channel);
        return channel;
      }),
      removeChannel: mocks.removeChannel,
      from: vi.fn(() => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({ data: null, error: null })),
          })),
        })),
      })),
    },
  };
});

vi.mock("@/online/hub", () => ({
  useHub: () => mocks.hub,
  refreshHub: mocks.refreshHub,
  refreshSocial: vi.fn(async () => undefined),
  refreshMyGames: vi.fn(async () => undefined),
  markNotificationRead: vi.fn(async () => undefined),
  openOnlineGame: vi.fn(),
  openOnlineDm: vi.fn(),
  openOnlineGlobalChat: vi.fn(),
  openOnlineSocial: vi.fn(),
  browserNotifyEnabled: () => false,
  browserNotifyPermission: () => "default",
  requestBrowserNotifyPermission: vi.fn(async () => "granted"),
  setBrowserNotifyEnabled: vi.fn(),
  markAllNotificationsRead: vi.fn(async () => undefined),
  refreshNotifications: vi.fn(async () => undefined),
  ensureHubStarted: vi.fn(),
}));

vi.mock("@/online/chat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/online/chat")>();
  return {
    ...actual,
    loadChatMessages: mocks.loadChatMessages,
    sendChatMessage: mocks.sendChatMessage,
    markChatRead: mocks.markChatRead,
    deleteChatMessage: mocks.deleteChatMessage,
    editChatMessage: mocks.editChatMessage,
    reportChatMessage: mocks.reportChatMessage,
    setChatBlock: mocks.setChatBlock,
    loadChatSenderProfile: mocks.loadChatSenderProfile,
    loadChatBlocks: mocks.loadChatBlocks,
    loadDmList: mocks.loadDmList,
    openDmConversation: mocks.openDmConversation,
  };
});

import { AppProviders } from "@/components/providers/AppProviders";
import { ChatPanel } from "@/features/online/chat/ChatPanel";
import { OnlineGameChat } from "@/features/online/OnlineGameChat";
import type { ChatConversation, ChatMessage, ChatMessagesPage } from "@/online/chat";
import type { OnlineProfile, SocialProfile } from "@/online/types";

const ME = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";

const PROFILE: OnlineProfile = {
  id: ME,
  is_guest: false,
  username: "Alice_Test01",
  username_normalized: "alice_test01",
  display_name: "Alice Test",
  display_name_key: "alice test",
  avatar_url: null,
  bio: "",
  created_at: "2026-12-01T00:00:00.000Z",
  wins: 3,
  losses: 1,
  draws: 0,
};

const SELF: SocialProfile = { id: ME, username: "Alice_Test01", displayName: "Alice Test", avatarUrl: null, isGuest: false };
const BOB_PROFILE: SocialProfile = { id: BOB, username: "Bob_Test01", displayName: "Bob Test", avatarUrl: null, isGuest: false };

function chatMessage(overrides: Partial<ChatMessage> = {}): ChatMessage {
  return {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    conversationId: CONV,
    sender: BOB_PROFILE,
    body: "olá do bob",
    createdAt: "2026-12-16T12:00:00.000Z",
    editedAt: null,
    deletedAt: null,
    clientId: null,
    replyTo: null,
    ...overrides,
  };
}

function page(messages: ChatMessage[], overrides: Partial<ChatMessagesPage> = {}): ChatMessagesPage {
  const conversation: ChatConversation = { id: CONV, kind: "dm", title: null, gameId: null, peer: BOB_PROFILE };
  return { conversation, messages, hasMore: false, unread: 0, lastReadAt: null, serverNowMs: Date.now(), ...overrides };
}

beforeAll(() => {
  window.matchMedia = ((q: string) => ({
    matches: q.includes("min-width: 700px"),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollTo = () => undefined;
  Element.prototype.scrollIntoView = () => undefined;
  Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, left: 0, top: 0, width: 100, height: 100, right: 100, bottom: 100, toJSON: () => ({}) } as DOMRect;
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.channel.on.mockReturnValue(mocks.channel);
  mocks.channel.subscribe.mockReturnValue(mocks.channel);
  mocks.markChatRead.mockResolvedValue({ unread: 0, lastReadAt: "2026-12-16T12:00:01.000Z" });
  mocks.loadChatSenderProfile.mockResolvedValue(BOB_PROFILE);
  mocks.hub.social = null;
});

afterEach(() => {
  cleanup();
});

function renderPanel(overrides: Partial<React.ComponentProps<typeof ChatPanel>> = {}) {
  return render(
    <AppProviders>
      <ChatPanel
        profile={PROFILE}
        target={{ kind: "dm", peerId: BOB }}
        title="Bob Test"
        subtitle="@Bob_Test01"
        {...overrides}
      />
    </AppProviders>,
  );
}

describe("ChatPanel", () => {
  it("renders history, marks it read, subscribes to Realtime on the conversation channel and sends optimistically", async () => {
    mocks.loadChatMessages.mockResolvedValue(page([chatMessage()]));
    const sent = chatMessage({ id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", sender: SELF, body: "oi bob", createdAt: "2026-12-16T12:01:00.000Z" });
    mocks.sendChatMessage.mockResolvedValue({ ok: true, duplicate: false, message: sent });

    renderPanel();

    await screen.findByText("olá do bob");
    expect(screen.getAllByText("Bob Test").length).toBeGreaterThan(0);
    expect(mocks.loadChatMessages).toHaveBeenCalledWith(expect.objectContaining({ kind: "dm", peerId: BOB }));

    // The panel joins its own Realtime channel filtered by conversation id.
    await waitFor(() => {
      expect(mocks.channel.on).toHaveBeenCalledWith(
        "postgres_changes",
        expect.objectContaining({ event: "INSERT", table: "messages", filter: `conversation_id=eq.${CONV}` }),
        expect.any(Function),
      );
    });

    // The newest message is marked read once it is visible.
    await waitFor(() => expect(mocks.markChatRead).toHaveBeenCalledWith(CONV, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"));

    // Sending clears the composer and shows the message immediately (optimistic).
    const input = screen.getByLabelText("Mensagem") as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: "oi bob" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    expect(await screen.findByText("oi bob")).toBeTruthy();
    await waitFor(() => expect(mocks.sendChatMessage).toHaveBeenCalledWith(expect.objectContaining({
      conversationId: CONV,
      body: "oi bob",
      clientId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    })));
    expect(input.value).toBe("");
    // The server copy replaces the optimistic row without duplicating it.
    await waitFor(() => expect(screen.getAllByText("oi bob")).toHaveLength(1));
  });

  it("supports reply, edit, delete and report from the message menu", async () => {
    const own = chatMessage({ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", sender: SELF, body: "minha mensagem" });
    mocks.loadChatMessages.mockResolvedValue(page([own]));
    mocks.editChatMessage.mockResolvedValue({ ...own, body: "minha mensagem editada", editedAt: "2026-12-16T12:05:00.000Z" });
    mocks.deleteChatMessage.mockResolvedValue({ ...own, body: null, deletedAt: "2026-12-16T12:06:00.000Z" });
    mocks.reportChatMessage.mockResolvedValue("report-id");

    renderPanel();
    await screen.findByText("minha mensagem");

    // Edit
    fireEvent.click(screen.getByLabelText("Opções da mensagem de Alice Test"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Editar/ }));
    const editArea = screen.getByLabelText("Editar mensagem");
    fireEvent.change(editArea, { target: { value: "minha mensagem editada" } });
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(mocks.editChatMessage).toHaveBeenCalledWith(own.id, "minha mensagem editada"));
    expect(await screen.findByText("minha mensagem editada")).toBeTruthy();
    expect(screen.getByText("· editada")).toBeTruthy();

    // Delete (confirmed through the shared dialog).
    fireEvent.click(screen.getByLabelText("Opções da mensagem de Alice Test"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Apagar/ }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Apagar" }));
    await waitFor(() => expect(mocks.deleteChatMessage).toHaveBeenCalledWith(own.id));
    expect(await screen.findByText("Mensagem apagada")).toBeTruthy();

    // Reply flow on an incoming message and report dialog for a foreign one.
    cleanup();
    const foreign = chatMessage();
    const reply = chatMessage({ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", sender: SELF, body: "respondendo", createdAt: "2026-12-16T12:10:00.000Z" });
    mocks.loadChatMessages.mockResolvedValue(page([foreign]));
    mocks.sendChatMessage.mockResolvedValue({ ok: true, duplicate: false, message: reply });
    renderPanel();
    await screen.findByText("olá do bob");
    fireEvent.click(screen.getByLabelText("Opções da mensagem de Bob Test"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Responder/ }));
    expect(screen.getByText(/Respondendo a/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Mensagem"), { target: { value: "respondendo" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    await waitFor(() => expect(mocks.sendChatMessage).toHaveBeenCalledWith(expect.objectContaining({
      body: "respondendo",
      replyToId: foreign.id,
    })));

    fireEvent.click(screen.getByLabelText("Opções da mensagem de Bob Test"));
    fireEvent.click(screen.getByRole("menuitem", { name: /Denunciar/ }));
    const reportDialog = await screen.findByRole("dialog");
    fireEvent.click(within(reportDialog).getByLabelText(/Assédio/));
    fireEvent.change(within(reportDialog).getByLabelText("Detalhes da denúncia"), { target: { value: "ofensas repetidas" } });
    fireEvent.click(within(reportDialog).getByRole("button", { name: /Enviar denúncia/ }));
    await waitFor(() => expect(mocks.reportChatMessage).toHaveBeenCalledWith(foreign.id, "harassment", "ofensas repetidas"));
  });

  it("shows tombstones, failed sends with retry, blocked composer and empty states", async () => {
    // Empty state
    mocks.loadChatMessages.mockResolvedValue(page([]));
    renderPanel();
    expect(await screen.findByText("Nenhuma mensagem ainda. Diga olá!")).toBeTruthy();

    cleanup();
    // Failed optimistic send offers retry and discard.
    mocks.loadChatMessages.mockResolvedValue(page([chatMessage()]));
    mocks.sendChatMessage.mockRejectedValueOnce(new Error("Mensagem inválida."));
    renderPanel();
    await screen.findByText("olá do bob");
    fireEvent.change(screen.getByLabelText("Mensagem"), { target: { value: "vai falhar" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    expect(await screen.findByText(/falhou: Mensagem inválida\./)).toBeTruthy();
    mocks.sendChatMessage.mockResolvedValueOnce({ ok: true, duplicate: false, message: chatMessage({ id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", sender: SELF, body: "vai falhar" }) });
    fireEvent.click(screen.getByRole("button", { name: "tentar de novo" }));
    await waitFor(() => expect(mocks.sendChatMessage).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(/falhou/)).toBeNull());

    cleanup();
    // Blocked conversation disables the composer.
    mocks.loadChatMessages.mockResolvedValue(page([chatMessage()]));
    renderPanel({ disabledReason: "Você bloqueou este jogador. Desbloqueie para voltar a enviar mensagens." });
    expect(await screen.findByText("Você bloqueou este jogador. Desbloqueie para voltar a enviar mensagens.")).toBeTruthy();
    expect(screen.queryByLabelText("Mensagem")).toBeNull();

    cleanup();
    // Tombstone from the server renders as "Mensagem apagada".
    mocks.loadChatMessages.mockResolvedValue(page([chatMessage({ body: null, deletedAt: "2026-12-16T12:02:00.000Z" })]));
    renderPanel();
    expect(await screen.findByText("Mensagem apagada")).toBeTruthy();
  });
});

describe("OnlineGameChat", () => {
  it("starts collapsed, opens the per-game chat panel and hides it from non-participants", async () => {
    mocks.loadChatMessages.mockResolvedValue(page([chatMessage({ conversationId: CONV })], {
      conversation: { id: CONV, kind: "game", title: null, gameId: "g1", peer: null },
    }));
    const { rerender } = render(
      <AppProviders>
        <OnlineGameChat
          gameId="44444444-4444-4444-8444-444444444444"
          profile={PROFILE}
          opponentName="Bob Test"
          statusLabel="active"
        />
      </AppProviders>,
    );
    const toggle = screen.getByRole("button", { name: /Chat da partida/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("log")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await screen.findByText("olá do bob");
    expect(mocks.loadChatMessages).toHaveBeenCalledWith(expect.objectContaining({ kind: "game", gameId: "44444444-4444-4444-8444-444444444444" }));

    // Waiting rooms disable the composer.
    rerender(
      <AppProviders>
        <OnlineGameChat
          gameId="44444444-4444-4444-8444-444444444444"
          profile={PROFILE}
          opponentName={null}
          statusLabel="waiting"
        />
      </AppProviders>,
    );
    expect(await screen.findByText("O chat fica disponível quando a partida começar.")).toBeTruthy();
  });
});
