import { describe, expect, it } from "vitest";
import {
  handleRequest,
  isValidDisplayName,
  isValidUsername,
  normalizeUsername,
  pgnForGame,
  replayGame,
  usernameEmail,
  validatedOutcome,
} from "../supabase/functions/vanta-online/index";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

describe("Edge Function HTTP contract", () => {
  it("answers browser CORS preflight without needing a session", async () => {
    const response = await handleRequest(new Request("https://functions.test/vanta-online", {
      method: "OPTIONS",
      headers: {
        origin: "https://thatdp.github.io",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization, apikey, content-type",
      },
    }));
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe("*");
    expect(response.headers.get("access-control-allow-methods")).toContain("POST");
    expect(response.headers.get("access-control-allow-headers")).toContain("authorization");
  });

  it("returns explicit method and malformed-body errors with CORS headers", async () => {
    const get = await handleRequest(new Request("https://functions.test/vanta-online", { method: "GET" }));
    expect(get.status).toBe(405);
    expect((await get.json()).code).toBe("method_not_allowed");
    expect(get.headers.get("access-control-allow-origin")).toBe("*");

    const malformed = await handleRequest(new Request("https://functions.test/vanta-online", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    }));
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).code).toBe("invalid_body");
  });
});

describe("online identity validation", () => {
  it("normalizes and validates usernames without accepting unsafe characters", () => {
    expect(normalizeUsername("  Vanta_Player  ")).toBe("vanta_player");
    expect(isValidUsername("Vanta_Player")).toBe(true);
    expect(isValidUsername("va")).toBe(false);
    expect(isValidUsername("vanta-player")).toBe(false);
    expect(usernameEmail("Vanta_Player")).toBe("vanta_player@players.vantachess.invalid");
  });

  it("accepts printable display names and rejects control characters or invalid lengths", () => {
    expect(isValidDisplayName("  Ana   Chess ")).toBe(true);
    expect(isValidDisplayName("A")).toBe(false);
    expect(isValidDisplayName("Ana\nChess")).toBe(false);
    expect(isValidDisplayName("x".repeat(25))).toBe(false);
  });
});

describe("server-side chess validation", () => {
  it("replays legal moves, reconstructs metadata, and checks persisted FENs", () => {
    const replayed = replayGame(START_FEN, [
      { uci: "e2e4", ply: 1 },
      { uci: "e7e5", ply: 2 },
    ]);
    expect(replayed.chess.turn()).toBe("w");
    expect(replayed.moves.map((move) => move.san)).toEqual(["e4", "e5"]);
    expect(replayed.moves.map((move) => move.color)).toEqual(["w", "b"]);
    expect(replayed.moves[0].fen).toBe(replayed.chess.history({ verbose: true })[0].after);
    expect(() => replayGame(START_FEN, [{ uci: "e2e5", ply: 1 }])).toThrow();
    expect(() => replayGame(START_FEN, [{ uci: "e2e4", ply: 2 }])).toThrow();
    expect(() => replayGame(START_FEN, [{ uci: "e2e4", fen: "not-a-fen" }])).toThrow();
  });

  it("derives checkmate results on the server from legal chess state", () => {
    const replayed = replayGame(START_FEN, [
      { uci: "e2e4" }, { uci: "e7e5" },
      { uci: "d1h5" }, { uci: "b8c6" },
      { uci: "f1c4" }, { uci: "g8f6" },
      { uci: "h5f7" },
    ]);
    expect(replayed.chess.isCheckmate()).toBe(true);
    expect(validatedOutcome(replayed.chess)).toEqual({ result: "1-0", termination: "checkmate" });
  });

  it("exports server-reconstructed PGN headers and moves", () => {
    const pgn = pgnForGame({
      white: "Alice",
      black: "Bob",
      startedAt: "2026-12-15T12:00:00.000Z",
      initialMs: 180_000,
      incrementMs: 2_000,
      sans: ["e4", "e5", "Nf3"],
      result: "*",
    });
    expect(pgn).toContain('[White "Alice"]');
    expect(pgn).toContain('[TimeControl "180+2"]');
    expect(pgn).toContain("1. e4 e5 2. Nf3 *");
  });
});
