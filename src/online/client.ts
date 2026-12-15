import type { OnlineActionError, OnlineGame, OnlineHistoryItem, OnlineProfile, PublicLobby } from "./types";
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
