const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SEARCH_RE = /^[a-z0-9_]{1,20}$/;

/** Normalize a username search term; invalid or empty terms never reach the database. */
export function normalizedSearchTerm(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const value = input.trim().toLowerCase();
  return SEARCH_RE.test(value) ? value : null;
}

export interface MarkReadRequest {
  ids: string[] | null;
  all: boolean;
}

/** Validate a notification read-state request: either `all: true` or 1-100 owned ids. */
export function markReadRequest(body: Record<string, unknown>): MarkReadRequest | null {
  if (body.all === true) return { ids: null, all: true };
  if (!Array.isArray(body.ids)) return null;
  const raw = body.ids.slice(0, 101);
  if (raw.length === 0 || raw.length > 100) return null;
  const ids: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string" || !UUID_RE.test(value)) return null;
    if (!ids.includes(value)) ids.push(value);
  }
  return ids.length ? { ids, all: false } : null;
}

/** Normalize the "away" flag sent with presence heartbeats. */
export function presenceAway(value: unknown): boolean {
  return value === true;
}

/** Extract the game id referenced by a notification/action body, keeping only UUIDs. */
export function validUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}
