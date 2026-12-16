import { describe, expect, it } from "vitest";
import {
  markReadRequest,
  normalizedSearchTerm,
  presenceAway,
  validUuid,
} from "../supabase/functions/vanta-online/social";
import {
  colorLabel,
  dayLabel,
  describeLastMove,
  groupNotificationsByDay,
  inviteIsLive,
  liveGameStatusLabel,
  notificationCopy,
  notificationTarget,
  presenceLabel,
  relativeTime,
  terminationLabel,
  timeControlLabel,
} from "../src/online/presentation";
import type { GameInviteEntry, LiveGameSummary, OnlineNotification } from "../src/online/types";

const USER = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const GAME = "33333333-3333-4333-8333-333333333333";
const INVITE = "44444444-4444-4444-8444-444444444444";

function notification(overrides: Partial<OnlineNotification> & Pick<OnlineNotification, "kind">): OnlineNotification {
  return {
    id: "55555555-5555-4555-8555-555555555555",
    gameId: null,
    inviteId: null,
    metadata: {},
    readAt: null,
    createdAt: "2026-12-16T12:00:00.000Z",
    ...overrides,
    friendRequestId: null,
    actor: { id: OTHER, displayName: "Bob", username: "bob", avatarUrl: null, isGuest: false },
    ...overrides,
  };
}

describe("edge social helpers", () => {
  it("normalizes search terms and refuses invalid characters", () => {
    expect(normalizedSearchTerm("  Bob_Test01 ")).toBe("bob_test01");
    expect(normalizedSearchTerm("a")).toBe("a");
    expect(normalizedSearchTerm("")).toBeNull();
    expect(normalizedSearchTerm("bob%' or 1=1--")).toBeNull();
    expect(normalizedSearchTerm("bob teste")).toBeNull();
    expect(normalizedSearchTerm("a".repeat(21))).toBeNull();
    expect(normalizedSearchTerm(42)).toBeNull();
    expect(normalizedSearchTerm(null)).toBeNull();
  });

  it("validates notification read requests", () => {
    expect(markReadRequest({ all: true })).toEqual({ ids: null, all: true });
    expect(markReadRequest({ ids: [USER, OTHER, USER] })).toEqual({ ids: [USER, OTHER], all: false });
    expect(markReadRequest({ ids: [] })).toBeNull();
    expect(markReadRequest({ ids: "nope" })).toBeNull();
    expect(markReadRequest({ ids: ["not-a-uuid"] })).toBeNull();
    expect(markReadRequest({ ids: Array.from({ length: 101 }, () => USER) })).toBeNull();
    expect(markReadRequest({ all: false })).toBeNull();
  });

  it("normalizes away and uuid inputs", () => {
    expect(presenceAway(true)).toBe(true);
    expect(presenceAway("true")).toBe(false);
    expect(presenceAway(1)).toBe(false);
    expect(presenceAway(undefined)).toBe(false);
    expect(validUuid(USER.toUpperCase())).toBe(USER.toUpperCase());
    expect(validUuid(GAME)).toBe(GAME);
    expect(validUuid("33333333-3333-0333-8333-333333333333")).toBeNull();
    expect(validUuid("x")).toBeNull();
    expect(validUuid(10)).toBeNull();
  });
});

describe("online presentation helpers", () => {
  const now = Date.parse("2026-12-16T15:30:00.000Z");

  it("labels terminations, time controls, presence and colors", () => {
    expect(terminationLabel("checkmate")).toBe("Xeque-mate");
    expect(terminationLabel("abandoned")).toBe("Abandono");
    expect(terminationLabel("unknown_reason")).toBe("unknown_reason");
    expect(terminationLabel(null)).toBe("Partida encerrada");
    expect(timeControlLabel(180_000, 2_000)).toBe("3 min + 2 s");
    expect(timeControlLabel(90_000, 0)).toBe("90 s");
    expect(timeControlLabel(0, 0)).toBe("Sem relógio");
    expect(presenceLabel("online")).toBe("Online");
    expect(presenceLabel("away")).toBe("Ausente");
    expect(presenceLabel("offline")).toBe("Offline");
    expect(presenceLabel(null)).toBe("Offline");
    expect(colorLabel("w")).toBe("Brancas");
    expect(colorLabel("b")).toBe("Pretas");
  });

  it("formats relative times and day labels", () => {
    expect(relativeTime("2026-12-16T15:29:40.000Z", now)).toBe("agora");
    expect(relativeTime("2026-12-16T15:28:00.000Z", now)).toBe("há 2 min");
    expect(relativeTime("2026-12-16T13:00:00.000Z", now)).toBe("há 2 h");
    expect(relativeTime("2026-12-13T15:00:00.000Z", now)).toBe("há 3 d");
    expect(relativeTime("not-a-date", now)).toBe("—");
    expect(relativeTime(null, now)).toBe("—");
    expect(dayLabel("2026-12-16T01:00:00.000Z", now)).toBe("Hoje");
    expect(dayLabel("2026-12-15T23:00:00.000Z", now)).toBe("Ontem");
    expect(dayLabel("not-a-date", now)).toBe("Anteriores");
  });

  it("groups notifications by day in order", () => {
    const items = [
      notification({ kind: "invite_accepted", createdAt: "2026-12-16T14:00:00.000Z" }),
      notification({ kind: "opponent_moved", createdAt: "2026-12-16T13:00:00.000Z", gameId: GAME }),
      notification({ kind: "friend_request_received", createdAt: "2026-12-15T20:00:00.000Z" }),
    ];
    const groups = groupNotificationsByDay(items, now);
    expect(groups.map((group) => group.label)).toEqual(["Hoje", "Ontem"]);
    expect(groups[0].items).toHaveLength(2);
    expect(groups[1].items).toHaveLength(1);
  });

  it("writes PT-BR copy for every notification kind", () => {
    expect(notificationCopy(notification({ kind: "friend_request_received" }))).toEqual({
      title: "Pedido de amizade", body: "Bob quer adicionar você como amigo.", tone: "friend",
    });
    expect(notificationCopy(notification({ kind: "friend_request_accepted" })).body).toBe("Bob aceitou seu pedido de amizade.");
    expect(notificationCopy(notification({ kind: "invite_received", metadata: { initialMs: 180_000, incrementMs: 2_000 } })).body)
      .toBe("Bob convidou você para uma partida (3 min + 2 s).");
    expect(notificationCopy(notification({ kind: "invite_received" })).body).toBe("Bob convidou você para uma partida.");
    expect(notificationCopy(notification({ kind: "invite_accepted" }))).toEqual({
      title: "Convite aceito", body: "Bob aceitou seu convite. A partida começou.", tone: "invite",
    });
    expect(notificationCopy(notification({ kind: "invite_declined" })).body).toBe("Bob recusou seu convite de partida.");
    expect(notificationCopy(notification({ kind: "invite_expired" })).body).toBe("O convite de partida para Bob expirou.");
    expect(notificationCopy(notification({ kind: "opponent_moved", metadata: { san: "Nf3" } })).body)
      .toBe("Bob jogou Nf3. É a sua vez.");
    expect(notificationCopy(notification({ kind: "opponent_moved" })).body).toBe("Bob fez um lance. É a sua vez.");
    expect(notificationCopy(notification({ kind: "opponent_left" }))).toEqual({
      title: "Adversário abandonou", body: "Bob abandonou a partida.", tone: "result",
    });
    expect(notificationCopy(notification({ kind: "game_finished", metadata: { termination: "timeout" } })).body)
      .toBe("Bob encerrou a partida (Tempo esgotado).");
    expect(notificationCopy(notification({ kind: "game_cancelled", metadata: { reason: "expired" } }))).toEqual({
      title: "Convite expirado", body: "O convite de partida com Bob expirou.", tone: "invite",
    });
    expect(notificationCopy(notification({ kind: "game_cancelled", metadata: { reason: "declined" } }))).toEqual({
      title: "Convite cancelado", body: "Bob cancelou o convite de partida.", tone: "invite",
    });
    expect(notificationCopy(notification({ kind: "future_kind" as OnlineNotification["kind"] })).title).toBe("Notificação");
    expect(notificationCopy(notification({ kind: "invite_accepted", actor: null })).body).toBe("Jogador aceitou seu convite. A partida começou.");
  });

  it("routes notification clicks to the game or the social panel", () => {
    expect(notificationTarget(notification({ kind: "opponent_moved", gameId: GAME }))).toEqual({ kind: "game", gameId: GAME });
    expect(notificationTarget(notification({ kind: "game_finished", gameId: GAME }))).toEqual({ kind: "game", gameId: GAME });
    expect(notificationTarget(notification({ kind: "invite_accepted", gameId: GAME }))).toEqual({ kind: "game", gameId: GAME });
    expect(notificationTarget(notification({ kind: "opponent_moved" }))).toEqual({ kind: "none" });
    expect(notificationTarget(notification({ kind: "invite_received", inviteId: INVITE }))).toEqual({ kind: "social", inviteId: INVITE });
    expect(notificationTarget(notification({ kind: "game_cancelled" }))).toEqual({ kind: "social", inviteId: undefined });
    expect(notificationTarget(notification({ kind: "friend_request_received" }))).toEqual({ kind: "social" });
    expect(notificationTarget(notification({ kind: "future_kind" as OnlineNotification["kind"] }))).toEqual({ kind: "none" });
  });

  it("describes live games and invites", () => {
    const base: LiveGameSummary = {
      id: GAME,
      status: "active",
      isPublic: false,
      createdAt: "2026-12-16T12:00:00.000Z",
      startedAt: "2026-12-16T12:00:01.000Z",
      updatedAt: "2026-12-16T12:05:00.000Z",
      myColor: "w",
      turn: "w",
      ply: 3,
      fen: "rnbqkb1r/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 2",
      initialMs: 180_000,
      incrementMs: 2_000,
      whiteMs: 170_000,
      blackMs: 175_000,
      clockRunningColor: "w",
      lastMove: { ply: 3, san: "Nf3", from: "g1", to: "f3", actorId: USER, createdAt: "2026-12-16T12:05:00.000Z" },
      opponent: { id: OTHER, displayName: "Bob", username: "bob", avatarUrl: null, isGuest: false },
      opponentPresence: "online",
      opponentAway: false,
      opponentLastSeenAt: "2026-12-16T12:05:00.000Z",
    };
    expect(liveGameStatusLabel(base)).toBe("Sua vez");
    expect(describeLastMove(base, USER)).toBe("2. Nf3 · seu lance");
    expect(liveGameStatusLabel({ ...base, turn: "b" })).toBe("Vez do adversário");
    expect(liveGameStatusLabel({ ...base, status: "waiting", opponent: null })).toBe("Aguardando adversário");
    expect(liveGameStatusLabel({ ...base, status: "waiting" })).toBe("Aguardando início");
    expect(liveGameStatusLabel({ ...base, status: "finished" })).toBe("Encerrada");
    expect(describeLastMove({ ...base, lastMove: null }, USER)).toBeNull();
    expect(describeLastMove({ ...base, lastMove: { ply: 2, san: "e5", from: "e7", to: "e5", actorId: OTHER, createdAt: "2026-12-16T12:04:00.000Z" } }, USER)).toBe("1... e5 · adversário");

    const invite = { expiresAt: new Date(now + 60_000).toISOString() } as GameInviteEntry;
    expect(inviteIsLive(invite, now)).toBe(true);
    expect(inviteIsLive({ ...invite, expiresAt: new Date(now - 1_000).toISOString() }, now)).toBe(false);
    expect(inviteIsLive({ ...invite, expiresAt: "invalid" }, now)).toBe(true);
  });
});
