import type {
  GameInviteCreated,
  LiveGameSummary,
  NotificationList,
  OnlineActionError,
  OnlineGame,
  OnlineHistoryItem,
  OnlineProfile,
  PublicLobby,
  SocialState,
  UserSearchResult,
} from "./types";
import { supabase } from "./supabase";

interface ActionPayload {
  [key: string]: unknown;
}

interface SessionTokens {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  expires_at?: number;
}

export interface IdentityResponse {
  session: SessionTokens | null;
  identity?: "guest" | "registered";
  converted?: boolean;
  accountCreated?: boolean;
  message?: string;
}

async function makeActionError(error: unknown): Promise<OnlineActionError> {
  let payload: Record<string, unknown> | null = null;
  let status: number | undefined;
  if (error && typeof error === "object" && "context" in error) {
    const context = (error as { context?: unknown }).context;
    if (context instanceof Response) {
      status = context.status;
      try {
        const parsed = await context.clone().json();
        if (parsed && typeof parsed === "object") payload = parsed as Record<string, unknown>;
      } catch {
        /* The edge gateway can return a non-JSON error. */
      }
    }
  }
  const message = typeof payload?.error === "string"
    ? payload.error
    : error instanceof Error ? error.message : "Não foi possível conectar ao serviço online.";
  const result = new Error(message) as OnlineActionError;
  result.status = status;
  result.code = typeof payload?.code === "string" ? payload.code : undefined;
  result.game = payload?.game && typeof payload.game === "object" ? payload.game as OnlineGame : undefined;
  return result;
}

export async function onlineAction<T>(action: string, payload: ActionPayload = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("vanta-online", {
    body: { ...payload, action },
  });
  if (error) throw await makeActionError(error);
  if (!data || typeof data !== "object") throw new Error("Resposta inválida do serviço online.");
  if ("error" in data && typeof data.error === "string") {
    const result = new Error(data.error) as OnlineActionError;
    result.code = typeof data.code === "string" ? data.code : undefined;
    result.status = typeof data.status === "number" ? data.status : undefined;
    result.game = data.game && typeof data.game === "object" ? data.game as OnlineGame : undefined;
    throw result;
  }
  return data as T;
}

export async function startGuest(displayName: string): Promise<IdentityResponse> {
  return onlineAction("create_guest", { displayName });
}

export async function registerUsername(input: {
  username: string;
  displayName: string;
  password: string;
}): Promise<IdentityResponse> {
  return onlineAction("register", input);
}

export async function convertGuest(input: {
  username: string;
  displayName: string;
  password: string;
}): Promise<IdentityResponse> {
  return onlineAction("convert_guest", input);
}

export async function loadProfile(): Promise<OnlineProfile> {
  const response = await onlineAction<{ profile: OnlineProfile }>("profile");
  return response.profile;
}

export async function updateProfile(input: {
  displayName?: string;
  bio?: string;
  avatarUrl?: string | null;
}): Promise<OnlineProfile> {
  const response = await onlineAction<{ profile: OnlineProfile }>("update_profile", input);
  return response.profile;
}

export async function listPublicGames(): Promise<PublicLobby[]> {
  const response = await onlineAction<{ games: PublicLobby[] }>("list_public");
  return response.games;
}

export async function loadOnlineHistory(): Promise<OnlineHistoryItem[]> {
  const response = await onlineAction<{ games: OnlineHistoryItem[] }>("history");
  return response.games;
}

export async function loadOnlineGame(gameId: string): Promise<OnlineGame> {
  const response = await onlineAction<{ game: OnlineGame }>("get_game", { gameId });
  return response.game;
}

export async function setOnlineSession(tokens: SessionTokens) {
  const { error } = await supabase.auth.setSession(tokens);
  if (error) throw error;
}

export async function loadSocialState(): Promise<SocialState> {
  const response = await onlineAction<Partial<SocialState>>("social_state");
  return {
    friends: Array.isArray(response.friends) ? response.friends : [],
    incomingRequests: Array.isArray(response.incomingRequests) ? response.incomingRequests : [],
    outgoingRequests: Array.isArray(response.outgoingRequests) ? response.outgoingRequests : [],
    incomingInvites: Array.isArray(response.incomingInvites) ? response.incomingInvites : [],
    outgoingInvites: Array.isArray(response.outgoingInvites) ? response.outgoingInvites : [],
    serverNowMs: typeof response.serverNowMs === "number" ? response.serverNowMs : Date.now(),
  };
}

export async function searchUsers(query: string): Promise<UserSearchResult[]> {
  const response = await onlineAction<{ users: UserSearchResult[] }>("search_users", { query });
  return Array.isArray(response.users) ? response.users : [];
}

export async function sendFriendRequest(userId: string): Promise<{ status: string; autoAccepted: boolean }> {
  const response = await onlineAction<{ status: string; autoAccepted?: boolean }>("friend_request_send", { userId });
  return { status: response.status, autoAccepted: response.autoAccepted === true };
}

export async function respondFriendRequest(requestId: string, decision: "accept" | "decline"): Promise<void> {
  await onlineAction("friend_request_respond", { requestId, decision });
}

export async function cancelFriendRequest(requestId: string): Promise<void> {
  await onlineAction("friend_request_cancel", { requestId });
}

export async function removeFriend(userId: string): Promise<void> {
  await onlineAction("friend_remove", { userId });
}

export async function createGameInvite(input: {
  recipientId: string;
  initialMs: number;
  incrementMs: number;
  color: "white" | "black" | "random";
}): Promise<GameInviteCreated> {
  const response = await onlineAction<{ invite: GameInviteCreated }>("game_invite_create", input);
  return response.invite;
}

export async function respondGameInvite(inviteId: string, decision: "accept" | "decline"): Promise<{ status: string; game: OnlineGame | null }> {
  const response = await onlineAction<{ status: string; game?: OnlineGame }>("game_invite_respond", { inviteId, decision });
  return { status: response.status, game: response.game ?? null };
}

export async function cancelGameInvite(inviteId: string): Promise<void> {
  await onlineAction("game_invite_cancel", { inviteId });
}

export async function loadMyGames(): Promise<{ live: LiveGameSummary[]; serverNowMs: number }> {
  const response = await onlineAction<{ live: LiveGameSummary[]; serverNowMs?: number }>("my_games");
  return {
    live: Array.isArray(response.live) ? response.live : [],
    serverNowMs: typeof response.serverNowMs === "number" ? response.serverNowMs : Date.now(),
  };
}

export async function loadNotifications(limit = 50): Promise<NotificationList> {
  const response = await onlineAction<Partial<NotificationList>>("notifications", { limit });
  return {
    notifications: Array.isArray(response.notifications) ? response.notifications : [],
    unread: typeof response.unread === "number" ? response.unread : 0,
    serverNowMs: typeof response.serverNowMs === "number" ? response.serverNowMs : Date.now(),
  };
}

export async function markNotificationsRead(input: { ids?: string[]; all?: boolean }): Promise<{ updated: number; unread: number }> {
  const response = await onlineAction<{ updated?: number; unread?: number }>("notifications_read", input);
  return {
    updated: typeof response.updated === "number" ? response.updated : 0,
    unread: typeof response.unread === "number" ? response.unread : 0,
  };
}

export async function pingPresence(away: boolean): Promise<void> {
  await onlineAction("ping_presence", { away });
}
