import type { Color, MoveInput, MoveRecord } from "@/core/chess/types";

export type IdentityKind = "guest" | "registered";
export type OnlineGameStatus = "waiting" | "active" | "finished" | "cancelled";

export interface OnlineProfile {
  id: string;
  is_guest: boolean;
  username: string | null;
  username_normalized: string | null;
  display_name: string;
  display_name_key: string;
  avatar_url: string | null;
  bio: string;
  created_at: string;
  wins: number;
  losses: number;
  draws: number;
}

export interface OnlinePlayer {
  id: string;
  isGuest: boolean;
  username: string | null;
  name: string;
  avatarUrl: string | null;
  online: boolean;
}

export interface OnlineMove extends MoveRecord {
  actorId: string;
}

export interface OnlineGame {
  id: string;
  isPublic: boolean;
  inviteCode: string | null;
  status: OnlineGameStatus;
  createdBy: string;
  createdByColor: Color;
  whitePlayerId: string | null;
  blackPlayerId: string | null;
  white: OnlinePlayer | null;
  black: OnlinePlayer | null;
  startFen: string;
  fen: string;
  turn: Color;
  ply: number;
  pgn: string;
  result: "1-0" | "0-1" | "1/2-1/2" | "*";
  termination: string | null;
  initialMs: number;
  incrementMs: number;
  whiteMs: number;
  blackMs: number;
  clockRunningColor: Color | null;
  clockStartedAt: string | null;
  drawOfferedBy: string | null;
  version: number;
  createdAt: string;
  startedAt: string | null;
  endedAt: string | null;
  serverNowMs: number;
  moves: OnlineMove[];
}

export interface PublicLobby {
  id: string;
  createdAt: string;
  creatorName: string;
  creatorIsGuest: boolean;
  color: Color;
  initialMs: number;
  incrementMs: number;
  ply: number;
}

export interface OnlineHistoryItem {
  id: string;
  color: Color;
  result: string;
  termination: string | null;
  plies: number;
  initialMs: number;
  incrementMs: number;
  startedAt: string | null;
  endedAt: string | null;
  opponent: string;
  opponentIsGuest: boolean;
  outcome: "win" | "loss" | "draw";
}

export interface OnlineActionError extends Error {
  code?: string;
  status?: number;
  game?: OnlineGame;
}

export interface OnlineMoveRequest {
  gameId: string;
  expectedVersion: number;
  move: MoveInput;
  idempotencyKey: string;
}
