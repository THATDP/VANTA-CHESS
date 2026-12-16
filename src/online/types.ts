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
  opponentUsername?: string | null;
  opponentAvatarUrl?: string | null;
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

export type PresenceStatus = "online" | "away" | "offline";

export interface SocialProfile {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
  isGuest: boolean;
  wins?: number;
  losses?: number;
  draws?: number;
}

export interface FriendEntry {
  profile: SocialProfile;
  presence: PresenceStatus;
  since: string;
}

export interface FriendRequestEntry {
  id: string;
  createdAt: string;
  profile: SocialProfile;
}

export interface GameInviteEntry {
  id: string;
  gameId: string;
  createdAt: string;
  expiresAt: string;
  initialMs: number;
  incrementMs: number;
  profile: SocialProfile;
}

export interface SocialState {
  friends: FriendEntry[];
  incomingRequests: FriendRequestEntry[];
  outgoingRequests: FriendRequestEntry[];
  incomingInvites: GameInviteEntry[];
  outgoingInvites: GameInviteEntry[];
  serverNowMs: number;
}

export type FriendRelationship = "friends" | "outgoing" | "incoming" | "none";

export interface UserSearchResult extends SocialProfile {
  relationship: FriendRelationship;
  requestId: string | null;
  /** Only disclosed for confirmed friends; `null` for everyone else. */
  presence: PresenceStatus | null;
}

export type NotificationKind =
  | "friend_request_received"
  | "friend_request_accepted"
  | "invite_received"
  | "invite_accepted"
  | "invite_declined"
  | "invite_expired"
  | "opponent_moved"
  | "opponent_left"
  | "game_finished"
  | "game_cancelled"
  | "dm_message"
  | "mention_received";

export interface OnlineNotification {
  id: string;
  kind: NotificationKind;
  createdAt: string;
  readAt: string | null;
  actor: SocialProfile | null;
  gameId: string | null;
  inviteId: string | null;
  friendRequestId: string | null;
  conversationId?: string | null;
  metadata: Record<string, unknown>;
}

export interface NotificationList {
  notifications: OnlineNotification[];
  unread: number;
  serverNowMs: number;
}

export interface LiveGameMove {
  ply: number;
  san: string;
  from: string;
  to: string;
  actorId: string;
  createdAt: string;
}

export interface LiveGameSummary {
  id: string;
  status: "waiting" | "active" | "finished" | "cancelled";
  isPublic: boolean;
  createdAt: string;
  startedAt: string | null;
  updatedAt: string;
  myColor: Color;
  turn: Color;
  ply: number;
  fen: string;
  initialMs: number;
  incrementMs: number;
  whiteMs: number;
  blackMs: number;
  clockRunningColor: Color | null;
  opponent: SocialProfile | null;
  opponentPresence: PresenceStatus | null;
  opponentAway: boolean;
  opponentLastSeenAt: string | null;
  lastMove: LiveGameMove | null;
}

export interface MyGamesResponse {
  live: LiveGameSummary[];
  serverNowMs: number;
}

export interface GameInviteCreated {
  id: string;
  gameId: string;
  expiresAt: string;
}
