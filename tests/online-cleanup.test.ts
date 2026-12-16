import { describe, expect, it } from "vitest";
import {
  smokeCleanupDecision,
  smokeGuestTag,
  type SmokeCleanupGame,
  type SmokeCleanupProfile,
} from "../supabase/functions/vanta-online/cleanup";

const MARKER = "VQA12345678901";
const WHITE = "10000000-0000-4000-8000-000000000001";
const BLACK = "20000000-0000-4000-8000-000000000002";
const GAME_ID = "30000000-0000-4000-8000-000000000003";

const profiles: SmokeCleanupProfile[] = [
  { id: WHITE, is_guest: true, display_name: `${MARKER}A` },
  { id: BLACK, is_guest: true, display_name: `${MARKER}B` },
];
const game: SmokeCleanupGame = {
  id: GAME_ID,
  is_public: false,
  created_by: WHITE,
  white_player_id: WHITE,
  black_player_id: BLACK,
};

function decide(overrides: {
  userId?: string;
  profile?: { is_guest: boolean; display_name: string };
  userAppMetadata?: Record<string, unknown>;
  games?: readonly SmokeCleanupGame[];
  participants?: readonly SmokeCleanupProfile[];
} = {}) {
  return smokeCleanupDecision({
    userId: WHITE,
    profile: profiles[0],
    userAppMetadata: { vanta_identity: "guest" },
    games: [game],
    participants: profiles,
    ...overrides,
  });
}

describe("disposable online-smoke cleanup guard", () => {
  it("recognizes only the live-smoke marker plus its A/B seat suffix", () => {
    expect(smokeGuestTag(`${MARKER}A`)).toEqual({ marker: MARKER, seat: "A" });
    expect(smokeGuestTag(`${MARKER}B`)).toEqual({ marker: MARKER, seat: "B" });
    expect(smokeGuestTag("Ordinary Guest")).toBeNull();
    expect(smokeGuestTag(`${MARKER}C`)).toBeNull();
    expect(smokeGuestTag("VQA1234567890A")).toBeNull();
  });

  it("permits the owning smoke guest to clean its private same-run game", () => {
    expect(decide()).toEqual({ allowed: true, gameIds: [GAME_ID] });
  });

  it("permits cleanup of an unjoined private smoke lobby", () => {
    expect(decide({
      games: [{ ...game, black_player_id: null }],
      participants: [profiles[0]],
    })).toEqual({ allowed: true, gameIds: [GAME_ID] });
  });

  it("does not let registered or unmarked guests use the cleanup action", () => {
    expect(decide({ profile: { is_guest: false, display_name: `${MARKER}A` } }))
      .toEqual({ allowed: false, reason: "identity" });
    expect(decide({ userAppMetadata: { vanta_identity: "registered" } }))
      .toEqual({ allowed: false, reason: "identity" });
    expect(decide({ profile: { is_guest: true, display_name: "Ordinary Guest" } }))
      .toEqual({ allowed: false, reason: "identity" });
  });

  it("refuses public, non-owned, cross-run, or registered-player games", () => {
    expect(decide({ games: [{ ...game, is_public: true }] }))
      .toEqual({ allowed: false, reason: "game" });
    expect(decide({ games: [{ ...game, created_by: BLACK }] }))
      .toEqual({ allowed: false, reason: "game" });
    expect(decide({ participants: [profiles[0], { ...profiles[1], display_name: "Another Guest" }] }))
      .toEqual({ allowed: false, reason: "game" });
    expect(decide({ participants: [profiles[0], { ...profiles[1], is_guest: false }] }))
      .toEqual({ allowed: false, reason: "game" });
    expect(decide({ participants: [profiles[0], { ...profiles[1], display_name: `${MARKER}A` }] }))
      .toEqual({ allowed: false, reason: "game" });
    expect(decide({ participants: [profiles[0]] }))
      .toEqual({ allowed: false, reason: "game" });
  });

  it("fails closed if any associated game is ineligible", () => {
    expect(decide({ games: [game, { ...game, id: "40000000-0000-4000-8000-000000000004", is_public: true }] }))
      .toEqual({ allowed: false, reason: "game" });
  });

  it("allows removing a tagged guest that has no games", () => {
    expect(decide({ games: [], participants: [] }))
      .toEqual({ allowed: true, gameIds: [] });
  });

  it("does not delete a game when the caller is only an invitee", () => {
    expect(decide({
      userId: BLACK,
      profile: profiles[1],
      games: [{ ...game, created_by: WHITE }],
    })).toEqual({ allowed: false, reason: "game" });
  });
});
