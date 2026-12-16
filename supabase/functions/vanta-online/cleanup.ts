export interface SmokeGuestTag {
  marker: string;
  seat: "A" | "B";
}

export interface SmokeCleanupProfile {
  id: string;
  is_guest: boolean;
  display_name: string;
  username_normalized?: string | null;
}

export interface SmokeCleanupGame {
  id: string;
  is_public: boolean;
  created_by: string;
  white_player_id: string | null;
  black_player_id: string | null;
}

export type SmokeCleanupDecision =
  | { allowed: true; gameIds: string[] }
  | { allowed: false; reason: "identity" | "game" };

export function smokeGuestTag(displayName: string): SmokeGuestTag | null {
  const match = /^(VQA\d{10}\d{1,3})([AB])$/.exec(displayName);
  return match ? { marker: match[1], seat: match[2] as SmokeGuestTag["seat"] } : null;
}

function smokeAccountTag(profile: { is_guest: boolean; display_name: string; username_normalized?: string | null }): SmokeGuestTag | null {
  const tag = smokeGuestTag(profile.display_name);
  if (!tag) return null;
  if (profile.is_guest) return tag;
  if (!profile.username_normalized) return null;
  return profile.username_normalized === `${tag.marker}${tag.seat}`.toLowerCase() ? tag : null;
}

export function smokeCleanupDecision(options: {
  userId: string;
  profile: { is_guest: boolean; display_name: string };
  userAppMetadata: Record<string, unknown>;
  games: readonly SmokeCleanupGame[];
  participants: readonly SmokeCleanupProfile[];
}): SmokeCleanupDecision {
  const callerTag = smokeGuestTag(options.profile.display_name);
  if (!options.profile.is_guest || options.userAppMetadata.vanta_identity !== "guest" || !callerTag) {
    return { allowed: false, reason: "identity" };
  }

  const participants = new Map(options.participants.map((profile) => [
    profile.id,
    profile.is_guest ? smokeGuestTag(profile.display_name) : null,
  ]));
  for (const game of options.games) {
    const playerIds = [...new Set([game.white_player_id, game.black_player_id].filter((id): id is string => !!id))];
    const tags = playerIds.map((id) => participants.get(id));
    if (game.is_public || game.created_by !== options.userId || !playerIds.includes(options.userId)
        || tags.some((tag) => !tag || tag.marker !== callerTag.marker)
        || new Set(tags.map((tag) => tag?.seat)).size !== tags.length) {
      return { allowed: false, reason: "game" };
    }
  }

  return { allowed: true, gameIds: options.games.map((game) => game.id) };
}

/**
 * Registered accounts created exclusively for the live two-account integration
 * smoke use the same VQA marker as the disposable guests, but as a permanent
 * username (`vqa<digits><attempt><a|b>`) and display name (`VQA...A`). They may
 * only delete themselves, and only while every game they created is private and
 * played exclusively against the matching smoke account of the same run.
 */
export function smokeAccountCleanupDecision(options: {
  userId: string;
  profile: { is_guest: boolean; display_name: string; username_normalized?: string | null };
  userAppMetadata: Record<string, unknown>;
  games: readonly SmokeCleanupGame[];
  participants: readonly SmokeCleanupProfile[];
}): SmokeCleanupDecision {
  const callerTag = smokeAccountTag(options.profile);
  if (options.profile.is_guest || options.userAppMetadata.vanta_identity !== "registered" || !callerTag) {
    return { allowed: false, reason: "identity" };
  }

  const participants = new Map(options.participants.map((profile) => [profile.id, smokeAccountTag(profile)]));
  for (const game of options.games) {
    const playerIds = [...new Set([game.white_player_id, game.black_player_id].filter((id): id is string => !!id))];
    const tags = playerIds.map((id) => participants.get(id));
    if (game.is_public || game.created_by !== options.userId || !playerIds.includes(options.userId)
        || tags.some((tag) => !tag || tag.marker !== callerTag.marker)
        || new Set(tags.map((tag) => tag?.seat)).size !== tags.length) {
      return { allowed: false, reason: "game" };
    }
  }

  return { allowed: true, gameIds: options.games.map((game) => game.id) };
}
