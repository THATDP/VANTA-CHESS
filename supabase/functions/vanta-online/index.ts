import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.120.0";
import { Chess, type Square as ChessSquare } from "npm:chess.js@1.4.0";
import {
  smokeAccountCleanupDecision,
  smokeCleanupDecision,
  type SmokeCleanupGame,
  type SmokeCleanupProfile,
} from "./cleanup.ts";
import { markReadRequest, normalizedSearchTerm, presenceAway, validUuid } from "./social.ts";
import {
  chatErrorCopy,
  chatPageLimit,
  normalizeChatBody,
  validChatCursor,
  validChatKind,
  validChatUuid,
  validReportDetail,
  validReportReason,
} from "./chat.ts";

const ENV = typeof Deno !== "undefined" ? Deno.env : { get: (_name: string) => undefined };
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};
const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const DISPLAY_CONTROL_RE = /[\u0000-\u001f\u007f]/;
const GUEST_EMAIL_DOMAIN = "@guests.vantachess.invalid";
const PLAYER_EMAIL_DOMAIN = "@players.vantachess.invalid";

type GameResult = "1-0" | "0-1" | "1/2-1/2" | "*";
type Termination = "checkmate" | "stalemate" | "insufficient-material" | "threefold-repetition" | "fifty-move";

export interface StoredMoveForReplay {
  uci: string;
  fen?: string;
  ply?: number;
}

export interface ValidatedMove {
  ply: number;
  san: string;
  uci: string;
  from: string;
  to: string;
  color: "w" | "b";
  piece: string;
  captured?: string;
  promotion?: string;
  flags: string;
  fen: string;
  check: boolean;
  checkmate: boolean;
}

export function normalizeUsername(input: string): string {
  return input.trim().toLowerCase();
}

export function isValidUsername(input: string): boolean {
  return USERNAME_RE.test(input.trim());
}

export function usernameEmail(input: string): string {
  return `${normalizeUsername(input)}${PLAYER_EMAIL_DOMAIN}`;
}

export function isValidDisplayName(input: string): boolean {
  if (DISPLAY_CONTROL_RE.test(input)) return false;
  const value = input.trim().replace(/\s+/g, " ");
  return value.length >= 2 && value.length <= 24;
}

export function validatedOutcome(chess: Chess): { result: GameResult; termination: Termination | null } {
  if (chess.isCheckmate()) return { result: chess.turn() === "w" ? "0-1" : "1-0", termination: "checkmate" };
  if (chess.isStalemate()) return { result: "1/2-1/2", termination: "stalemate" };
  if (chess.isInsufficientMaterial()) return { result: "1/2-1/2", termination: "insufficient-material" };
  if (chess.isThreefoldRepetition()) return { result: "1/2-1/2", termination: "threefold-repetition" };
  if (chess.isDrawByFiftyMoves()) return { result: "1/2-1/2", termination: "fifty-move" };
  return { result: "*", termination: null };
}

export function replayGame(startFen: string, storedMoves: readonly StoredMoveForReplay[]): {
  chess: Chess;
  moves: ValidatedMove[];
} {
  const chess = new Chess(startFen);
  const moves: ValidatedMove[] = [];
  for (let index = 0; index < storedMoves.length; index += 1) {
    const stored = storedMoves[index];
    if (!MOVE_RE.test(stored.uci) || (stored.ply !== undefined && stored.ply !== index + 1)) {
      throw new Error("Stored move sequence is invalid.");
    }
    const move = chess.move({
      from: stored.uci.slice(0, 2) as ChessSquare,
      to: stored.uci.slice(2, 4) as ChessSquare,
      promotion: (stored.uci[4] as "q" | "r" | "b" | "n" | undefined) || undefined,
    });
    const fen = chess.fen();
    if (stored.fen && stored.fen !== fen) throw new Error("Stored position does not match replayed moves.");
    moves.push({
      ply: index + 1,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ""}`,
      from: move.from,
      to: move.to,
      color: move.color,
      piece: move.piece,
      captured: move.captured,
      promotion: move.promotion,
      flags: move.flags,
      fen,
      check: move.san.includes("+") || move.san.includes("#"),
      checkmate: move.san.includes("#"),
    });
  }
  return { chess, moves };
}

export function pgnForGame(options: {
  white: string;
  black: string;
  startedAt: string | null;
  initialMs: number;
  incrementMs: number;
  sans: readonly string[];
  result: GameResult;
}): string {
  const date = options.startedAt ? new Date(options.startedAt) : new Date();
  const dateText = `${date.getUTCFullYear()}.${String(date.getUTCMonth() + 1).padStart(2, "0")}.${String(date.getUTCDate()).padStart(2, "0")}`;
  const timeControl = options.initialMs > 0
    ? `${Math.floor(options.initialMs / 1000)}+${Math.floor(options.incrementMs / 1000)}`
    : "-";
  const escape = (value: string) => value.replace(/[\r\n]/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const headers = [
    ["Event", "VANTA CHESS · Online"],
    ["Site", "VANTA CHESS"],
    ["Date", dateText],
    ["Round", "-"],
    ["White", options.white],
    ["Black", options.black],
    ["TimeControl", timeControl],
    ["Result", options.result],
    ["Annotator", "VANTA CHESS"],
  ].map(([key, value]) => `[${key} "${escape(value)}"]`);
  const movetext = options.sans.map((san, index) =>
    index % 2 === 0 ? `${Math.floor(index / 2) + 1}. ${san}` : san,
  ).join(" ");
  return `${headers.join("\n")}\n\n${movetext ? `${movetext} ` : ""}${options.result}\n`;
}

interface Services {
  admin: SupabaseClient;
  publicClient: SupabaseClient;
  authClient: SupabaseClient;
}

function services(): Services {
  const url = ENV.get("SUPABASE_URL");
  const serviceKey = ENV.get("SUPABASE_SERVICE_ROLE_KEY") ?? ENV.get("SUPABASE_SECRET_KEY");
  const publicKey = ENV.get("SUPABASE_ANON_KEY") ?? ENV.get("SUPABASE_PUBLISHABLE_KEY");
  if (!url || !serviceKey || !publicKey) throw new Error("Supabase function environment is incomplete.");
  return {
    admin: createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }),
    publicClient: createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } }),
    authClient: createClient(url, publicKey, { auth: { persistSession: false, autoRefreshToken: false } }),
  };
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function failure(status: number, code: string, message: string): Response {
  return jsonResponse({ error: message, code }, status);
}

function uuid(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}

function boundedString(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length >= min && text.length <= max ? text : null;
}

function passwordValue(value: unknown): string | null {
  return typeof value === "string" && value.length >= 8 && value.length <= 72 ? value : null;
}

function timeControlValue(body: Record<string, unknown>): { initialMs: number; incrementMs: number } | null {
  const initialMs = Number(body.initialMs);
  const incrementMs = Number(body.incrementMs);
  const allowed = new Set(["0:0", "60000:0", "180000:0", "180000:2000", "300000:0", "600000:0", "900000:10000", "1800000:0"]);
  if (!Number.isInteger(initialMs) || !Number.isInteger(incrementMs) || !allowed.has(`${initialMs}:${incrementMs}`)) return null;
  return { initialMs, incrementMs };
}

function passwordSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function clientIpBucket(request: Request): Promise<string> {
  const address = request.headers.get("cf-connecting-ip")
    ?? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    ?? "unknown";
  return `ip:${await sha256(address)}`;
}

async function consumeLimit(admin: SupabaseClient, bucket: string, max: number, windowMs: number): Promise<boolean> {
  const { data, error } = await admin.rpc("vanta_consume_rate_limit", {
    p_bucket_key: bucket,
    p_limit: max,
    p_window_ms: windowMs,
  });
  if (error) throw new Error("Rate-limit check failed.");
  return data === true;
}

async function identityFromRequest(request: Request, authClient: SupabaseClient) {
  const authorization = request.headers.get("authorization") ?? "";
  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  if (!token || token.length > 4096) return null;
  const { data, error } = await authClient.auth.getUser(token);
  return error ? null : data.user;
}

async function requireProfile(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin
    .from("profiles")
    .select("id,is_guest,username,username_normalized,display_name,display_name_key,avatar_url,bio,created_at,wins,losses,draws")
    .eq("id", userId)
    .maybeSingle();
  if (error || !data) return null;
  return data;
}

function sessionPayload(session: { access_token: string; refresh_token: string; expires_in?: number; expires_at?: number } | null) {
  if (!session) return null;
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_in: session.expires_in ?? 3600,
    expires_at: session.expires_at ?? undefined,
  };
}

async function signInSession(publicClient: SupabaseClient, email: string, password: string) {
  const { data, error } = await publicClient.auth.signInWithPassword({ email, password });
  if (error || !data.session) return null;
  return sessionPayload(data.session);
}

function isNameConflict(message: string): boolean {
  return /already|duplicate|unique|vanta_name|username|display.name/i.test(message);
}

async function nameIsTaken(admin: SupabaseClient, candidates: readonly string[], exceptUserId?: string): Promise<boolean> {
  const names = [...new Set(candidates.map((name) => name.trim().replace(/\s+/g, " ").toLowerCase()).filter(Boolean))];
  if (!names.length) return false;
  const { data, error } = await admin
    .from("profile_names")
    .select("normalized_name,user_id")
    .in("normalized_name", names);
  if (error) throw new Error("Profile name availability check failed.");
  return (data ?? []).some((entry) => entry.user_id !== exceptUserId);
}

async function createGuest(request: Request, body: Record<string, unknown>, svc: Services): Promise<Response> {
  const displayName = boundedString(body.displayName, 2, 24);
  if (!displayName || !isValidDisplayName(displayName)) return failure(400, "invalid_display_name", "Escolha um nome de exibição com 2 a 24 caracteres.");
  const ip = await clientIpBucket(request);
  if (!await consumeLimit(svc.admin, `guest:${ip}`, 6, 15 * 60 * 1000)) {
    return failure(429, "rate_limited", "Limite de sessões convidadas atingido. Tente novamente mais tarde.");
  }
  if (await nameIsTaken(svc.admin, [displayName])) return failure(409, "name_taken", "Esse nome de exibição já está em uso.");

  const email = `g${crypto.randomUUID().replaceAll("-", "")}${GUEST_EMAIL_DOMAIN}`;
  const password = passwordSecret();
  const { data, error } = await svc.admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { vanta_identity: "guest" },
    user_metadata: { display_name: displayName },
  });
  if (error || !data.user) {
    if (error && isNameConflict(error.message)) return failure(409, "name_taken", "Esse nome de exibição já está em uso.");
    console.error("[vanta-online] guest provisioning failed", error?.status ?? "unknown", error?.message ?? error?.code ?? "no details");
    return failure(503, "guest_unavailable", "Não foi possível iniciar a sessão convidada agora.");
  }
  const session = await signInSession(svc.publicClient, email, password);
  if (!session) {
    await svc.admin.auth.admin.deleteUser(data.user.id).catch(() => undefined);
    return failure(503, "session_unavailable", "A sessão não pôde ser iniciada. Tente novamente.");
  }
  return jsonResponse({ session, identity: "guest" });
}

async function cleanupSmokeGuest(
  svc: Services,
  userId: string,
  profile: { is_guest: boolean; display_name: string; username_normalized?: string | null },
  userAppMetadata: Record<string, unknown>,
): Promise<Response> {
  const { data: games, error: gamesError } = await svc.admin
    .from("games")
    .select("id,is_public,created_by,white_player_id,black_player_id")
    .or(`created_by.eq.${userId},white_player_id.eq.${userId},black_player_id.eq.${userId}`);
  if (gamesError || !games) return failure(503, "cleanup_unavailable", "Não foi possível conferir os dados descartáveis.");

  const typedGames = games as SmokeCleanupGame[];
  const participantIds = [...new Set(typedGames.flatMap((game) =>
    [game.white_player_id, game.black_player_id].filter((id): id is string => !!id)))];
  let participants: SmokeCleanupProfile[] = [];
  if (participantIds.length) {
    const { data, error } = await svc.admin
      .from("profiles")
      .select("id,is_guest,display_name,username_normalized")
      .in("id", participantIds);
    if (error || !data) return failure(503, "cleanup_unavailable", "Não foi possível conferir os jogadores descartáveis.");
    participants = data as SmokeCleanupProfile[];
  }

  const decision = profile.is_guest
    ? smokeCleanupDecision({ userId, profile, userAppMetadata, games: typedGames, participants })
    : smokeAccountCleanupDecision({ userId, profile, userAppMetadata, games: typedGames, participants });
  if (!decision.allowed) {
    return decision.reason === "identity"
      ? failure(403, "cleanup_not_allowed", "Esta sessão não é uma identidade descartável do teste.")
      : failure(409, "cleanup_refused", "A sessão possui dados que não correspondem a esta execução descartável.");
  }
  for (const game of typedGames) {
    let deletion = svc.admin.from("games")
      .delete()
      .eq("id", game.id)
      .eq("created_by", userId)
      .eq("is_public", false);
    deletion = game.white_player_id === null
      ? deletion.is("white_player_id", null)
      : deletion.eq("white_player_id", game.white_player_id);
    deletion = game.black_player_id === null
      ? deletion.is("black_player_id", null)
      : deletion.eq("black_player_id", game.black_player_id);
    const { data: deletedGame, error: deleteGameError } = await deletion.select("id");
    if (deleteGameError || deletedGame?.length !== 1) {
      return failure(503, "cleanup_unavailable", "Não foi possível remover as partidas descartáveis.");
    }
  }

  const { error: deleteUserError } = await svc.admin.auth.admin.deleteUser(userId);
  if (deleteUserError) return failure(503, "cleanup_unavailable", "Não foi possível remover a identidade descartável.");
  return jsonResponse({ cleanup: { identityDeleted: true, gamesDeleted: typedGames.length } });
}

async function registerAccount(request: Request, body: Record<string, unknown>, svc: Services): Promise<Response> {
  const rawUsername = boundedString(body.username, 3, 20);
  const username = rawUsername ? normalizeUsername(rawUsername) : "";
  const displayName = boundedString(body.displayName, 2, 24) ?? rawUsername ?? "";
  const password = passwordValue(body.password);
  if (!rawUsername || !isValidUsername(rawUsername) || !password || !isValidDisplayName(displayName)) {
    return failure(400, "invalid_registration", "Confira o nome de usuário (3–20 caracteres), o nome de exibição e a senha (mínimo 8 caracteres).");
  }
  const ip = await clientIpBucket(request);
  const nameHash = await sha256(username);
  if (!await consumeLimit(svc.admin, `register:${ip}`, 5, 60 * 60 * 1000)
      || !await consumeLimit(svc.admin, `register-name:${nameHash}`, 3, 60 * 60 * 1000)) {
    return failure(429, "rate_limited", "Muitas tentativas de cadastro. Tente novamente mais tarde.");
  }
  if (await nameIsTaken(svc.admin, [username, displayName])) {
    return failure(409, "identity_taken", "Nome de usuário ou de exibição indisponível.");
  }

  const { data, error } = await svc.admin.auth.admin.createUser({
    email: usernameEmail(username),
    password,
    email_confirm: true,
    app_metadata: { vanta_identity: "registered" },
    user_metadata: { username: rawUsername, display_name: displayName },
  });
  if (error || !data.user) {
    if (error && isNameConflict(error.message)) return failure(409, "identity_taken", "Nome de usuário ou de exibição indisponível.");
    console.error("[vanta-online] account provisioning failed", error?.status ?? "unknown", error?.message ?? error?.code ?? "no details");
    return failure(503, "registration_unavailable", "Não foi possível criar a conta agora.");
  }

  const session = await signInSession(svc.publicClient, usernameEmail(username), password);
  if (!session) {
    return jsonResponse({
      accountCreated: true,
      session: null,
      message: "Conta criada. Entre com seu nome de usuário e senha para continuar.",
    }, 201);
  }
  return jsonResponse({ session, identity: "registered" }, 201);
}

async function convertGuest(request: Request, body: Record<string, unknown>, svc: Services, userId: string): Promise<Response> {
  const rawUsername = boundedString(body.username, 3, 20);
  const username = rawUsername ? normalizeUsername(rawUsername) : "";
  const displayName = boundedString(body.displayName, 2, 24) ?? rawUsername ?? "";
  const password = passwordValue(body.password);
  if (!rawUsername || !isValidUsername(rawUsername) || !password || !isValidDisplayName(displayName)) {
    return failure(400, "invalid_registration", "Confira o nome de usuário, o nome de exibição e a senha (mínimo 8 caracteres).");
  }
  const profile = await requireProfile(svc.admin, userId);
  if (!profile || profile.is_guest !== true) return failure(409, "not_guest", "Esta sessão já está vinculada a uma conta permanente.");
  const ip = await clientIpBucket(request);
  if (!await consumeLimit(svc.admin, `upgrade:${ip}`, 4, 60 * 60 * 1000)) {
    return failure(429, "rate_limited", "Muitas tentativas. Tente novamente mais tarde.");
  }
  if (await nameIsTaken(svc.admin, [username, displayName], userId)) {
    return failure(409, "identity_taken", "Nome de usuário ou de exibição indisponível.");
  }

  const { data: existing, error: userLookupError } = await svc.admin.auth.admin.getUserById(userId);
  if (userLookupError || !existing.user) return failure(503, "identity_unavailable", "Não foi possível validar a sessão convidada.");
  const { data, error } = await svc.admin.auth.admin.updateUserById(userId, {
    email: usernameEmail(username),
    password,
    email_confirm: true,
    app_metadata: { ...existing.user.app_metadata, vanta_identity: "registered" },
    user_metadata: { ...existing.user.user_metadata, username: rawUsername, display_name: displayName },
  });
  if (error || !data.user) {
    if (error && isNameConflict(error.message)) return failure(409, "identity_taken", "Nome de usuário ou de exibição indisponível.");
    console.error("[vanta-online] guest conversion failed", error?.status ?? "unknown", error?.message ?? error?.code ?? "no details");
    return failure(503, "conversion_unavailable", "Não foi possível converter a sessão agora.");
  }

  const session = await signInSession(svc.publicClient, usernameEmail(username), password);
  return jsonResponse({ session, identity: "registered", converted: true });
}

function colorCode(value: unknown): "w" | "b" | null {
  if (value === "white") return "w";
  if (value === "black") return "b";
  if (value === "random") return Math.random() < 0.5 ? "w" : "b";
  return null;
}

async function gameSnapshot(admin: SupabaseClient, gameId: string, userId: string) {
  const { data, error } = await admin.rpc("vanta_game_snapshot", { p_game_id: gameId, p_user_id: userId });
  if (error || !data || typeof data !== "object") throw new Error("Game snapshot unavailable.");
  const raw = data as Record<string, unknown>;
  const ids = [raw.white_player_id, raw.black_player_id].filter((value): value is string => typeof value === "string");
  const profileMap = new Map<string, Record<string, unknown>>();
  if (ids.length) {
    const { data: profileRows, error: profileError } = await admin
      .from("profiles")
      .select("id,is_guest,username,display_name,avatar_url,bio,created_at,wins,losses,draws")
      .in("id", ids);
    if (profileError) throw new Error("Player profiles unavailable.");
    for (const profile of profileRows ?? []) profileMap.set(profile.id, profile as Record<string, unknown>);
  }
  const serverNowMs = Date.parse(String(raw.server_now ?? "")) || Date.now();
  const player = (id: unknown, seen: unknown) => {
    if (typeof id !== "string") return null;
    const profile = profileMap.get(id);
    const seenAt = typeof seen === "string" ? Date.parse(seen) : 0;
    return {
      id,
      isGuest: profile?.is_guest === true,
      username: typeof profile?.username === "string" ? profile.username : null,
      name: typeof profile?.display_name === "string" ? profile.display_name : "Jogador",
      avatarUrl: typeof profile?.avatar_url === "string" ? profile.avatar_url : null,
      online: seenAt > 0 && serverNowMs - seenAt <= 30_000,
    };
  };
  const moves = (Array.isArray(raw.moves) ? raw.moves : []).map((item) => {
    const move = item as Record<string, unknown>;
    const ply = Number(move.ply);
    return {
      ply,
      san: String(move.san),
      uci: String(move.uci),
      from: String(move.from),
      to: String(move.to),
      color: (ply % 2 === 1 ? "w" : "b") as "w" | "b",
      piece: String(move.piece),
      ...(typeof move.captured === "string" ? { captured: move.captured } : {}),
      ...(typeof move.promotion === "string" ? { promotion: move.promotion } : {}),
      flags: String(move.flags ?? ""),
      fen: String(move.fen),
      check: String(move.san).includes("+") || String(move.san).includes("#"),
      checkmate: String(move.san).includes("#"),
      actorId: String(move.actor_id),
    };
  });
  return {
    id: String(raw.id),
    isPublic: raw.is_public === true,
    inviteCode: typeof raw.invite_code === "string" ? raw.invite_code : null,
    status: String(raw.status),
    createdBy: String(raw.created_by),
    createdByColor: String(raw.created_by_color),
    whitePlayerId: typeof raw.white_player_id === "string" ? raw.white_player_id : null,
    blackPlayerId: typeof raw.black_player_id === "string" ? raw.black_player_id : null,
    white: player(raw.white_player_id, raw.white_seen_at),
    black: player(raw.black_player_id, raw.black_seen_at),
    startFen: String(raw.start_fen),
    fen: String(raw.fen),
    turn: String(raw.turn),
    ply: Number(raw.ply),
    pgn: String(raw.pgn ?? ""),
    result: String(raw.result),
    termination: typeof raw.termination === "string" ? raw.termination : null,
    initialMs: Number(raw.initial_ms),
    incrementMs: Number(raw.increment_ms),
    whiteMs: Number(raw.white_ms),
    blackMs: Number(raw.black_ms),
    clockRunningColor: typeof raw.clock_running_color === "string" ? raw.clock_running_color : null,
    clockStartedAt: typeof raw.clock_started_at === "string" ? raw.clock_started_at : null,
    drawOfferedBy: typeof raw.draw_offered_by === "string" ? raw.draw_offered_by : null,
    version: Number(raw.version),
    createdAt: String(raw.created_at),
    startedAt: typeof raw.started_at === "string" ? raw.started_at : null,
    endedAt: typeof raw.ended_at === "string" ? raw.ended_at : null,
    serverNowMs,
    moves,
  };
}

async function publicLobbies(admin: SupabaseClient) {
  const { data, error } = await admin
    .from("games")
    .select("id,created_at,created_by,created_by_color,white_player_id,black_player_id,initial_ms,increment_ms,ply")
    .eq("is_public", true)
    .eq("status", "waiting")
    .order("created_at", { ascending: true })
    .limit(30);
  if (error) throw new Error("Public lobby unavailable.");
  const ids = [...new Set((data ?? []).map((game) => game.created_by as string))];
  const profiles = ids.length
    ? await admin.from("profiles").select("id,display_name,is_guest").in("id", ids)
    : { data: [], error: null };
  if (profiles.error) throw new Error("Lobby profiles unavailable.");
  const profileMap = new Map((profiles.data ?? []).map((profile) => [profile.id, profile]));
  return (data ?? []).map((game) => ({
    id: game.id,
    createdAt: game.created_at,
    creatorName: profileMap.get(game.created_by)?.display_name ?? "Jogador",
    creatorIsGuest: profileMap.get(game.created_by)?.is_guest ?? false,
    color: game.created_by_color,
    initialMs: game.initial_ms,
    incrementMs: game.increment_ms,
    ply: game.ply,
  }));
}

function pgnForSnapshot(game: Record<string, unknown>, moveSans: readonly string[], result: GameResult, white: string, black: string) {
  return pgnForGame({
    white,
    black,
    startedAt: typeof game.started_at === "string" ? game.started_at : null,
    initialMs: Number(game.initial_ms),
    incrementMs: Number(game.increment_ms),
    sans: moveSans,
    result,
  });
}

async function startPrivateGame(body: Record<string, unknown>, admin: SupabaseClient, userId: string): Promise<Response> {
  const tc = timeControlValue(body);
  const color = colorCode(body.color);
  if (!tc || !color) return failure(400, "invalid_game_setup", "Controle de tempo ou cor inválidos.");
  const code = Array.from(crypto.getRandomValues(new Uint8Array(9)), (byte) => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[byte % 32]).join("");
  const id = crypto.randomUUID();
  const { data, error } = await admin.from("games").insert({
    id,
    invite_code: code,
    is_public: false,
    status: "waiting",
    created_by: userId,
    created_by_color: color,
    white_player_id: color === "w" ? userId : null,
    black_player_id: color === "b" ? userId : null,
    start_fen: START_FEN,
    fen: START_FEN,
    turn: "w",
    initial_ms: tc.initialMs,
    increment_ms: tc.incrementMs,
    white_ms: tc.initialMs,
    black_ms: tc.initialMs,
  }).select("id").single();
  if (error || !data) {
    console.error("[vanta-online] private game creation failed", error?.code ?? "unknown");
    return failure(503, "game_unavailable", "Não foi possível criar a sala agora.");
  }
  await admin.rpc("vanta_touch_presence", { p_game_id: id, p_user_id: userId });
  const { error: pingError } = await admin.rpc("vanta_presence_ping", { p_user_id: userId, p_away: false });
  if (pingError) console.error("[vanta-online] presence ping failed", pingError.code ?? "unknown");
  return jsonResponse({ game: await gameSnapshot(admin, id, userId) });
}

async function joinGame(admin: SupabaseClient, userId: string, gameId: string, inviteCode: string | null, isPublic: boolean): Promise<Response> {
  const { data, error } = await admin.rpc("vanta_join_game", {
    p_game_id: gameId,
    p_user_id: userId,
    p_invite_code: inviteCode,
    p_public: isPublic,
  });
  if (error) {
    console.error("[vanta-online] join failed", error.code ?? "unknown");
    return failure(503, "join_unavailable", "Não foi possível entrar na partida agora.");
  }
  const result = data as { ok?: boolean; reason?: string };
  if (result?.ok === false) {
    const messages: Record<string, [number, string, string]> = {
      "not-found": [404, "game_not_found", "A sala não existe mais."],
      "self-join": [409, "self_join", "Você já é o criador desta sala."],
      "not-public": [403, "not_public", "Esta não é uma sala pública."],
      "invalid-invite": [404, "invalid_invite", "Código de convite inválido ou expirado."],
      "not-waiting": [409, "game_started", "A sala já começou ou foi encerrada."],
      full: [409, "game_full", "A sala já está completa."],
      "not-owner-or-started": [409, "not_waiting", "A busca já foi encerrada."],
    };
    const [status, code, message] = messages[result.reason ?? ""] ?? [409, "join_rejected", "Não foi possível entrar nessa sala."];
    return failure(status, code, message);
  }
  return jsonResponse({ game: await gameSnapshot(admin, gameId, userId) });
}

async function handleMove(body: Record<string, unknown>, admin: SupabaseClient, userId: string): Promise<Response> {
  const gameId = uuid(body.gameId);
  const idempotencyKey = uuid(body.idempotencyKey);
  const input = body.move as Record<string, unknown> | null;
  const expectedVersion = body.expectedVersion;
  if (!gameId || !idempotencyKey || !input || typeof input !== "object"
      || typeof expectedVersion !== "number" || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) {
    return failure(400, "invalid_move_request", "Lance, versão ou identificador inválido.");
  }
  const from = typeof input.from === "string" ? input.from : "";
  const to = typeof input.to === "string" ? input.to : "";
  const promotion = typeof input.promotion === "string" ? input.promotion : "";
  if (!/^[a-h][1-8]$/.test(from) || !/^[a-h][1-8]$/.test(to) || (promotion && !/^[qrbn]$/.test(promotion))) {
    return failure(400, "invalid_move_request", "Formato de lance inválido.");
  }

  const { data: duplicate, error: duplicateError } = await admin
    .from("game_moves")
    .select("actor_id")
    .eq("game_id", gameId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();
  if (duplicateError) return failure(503, "move_unavailable", "Não foi possível validar o lance.");
  if (duplicate) {
    if (duplicate.actor_id !== userId) return failure(409, "idempotency_conflict", "Identificador de lance já utilizado.");
    return jsonResponse({ game: await gameSnapshot(admin, gameId, userId), duplicate: true });
  }

  const { data: game, error: gameError } = await admin
    .from("games")
    .select("id,status,white_player_id,black_player_id,start_fen,fen,turn,ply,pgn,initial_ms,increment_ms,started_at,version")
    .eq("id", gameId)
    .maybeSingle();
  if (gameError || !game) return failure(404, "game_not_found", "Partida não encontrada.");
  if (userId !== game.white_player_id && userId !== game.black_player_id) return failure(404, "game_not_found", "Partida não encontrada.");
  if (game.status !== "active") return failure(409, "game_over", "Esta partida não está em andamento.");
  if (expectedVersion !== game.version) {
    return jsonResponse({
      error: "A posição mudou em outro dispositivo. O tabuleiro foi atualizado.",
      code: "state_conflict",
      game: await gameSnapshot(admin, gameId, userId),
    }, 409);
  }

  const { data: rows, error: movesError } = await admin
    .from("game_moves")
    .select("ply,uci,fen")
    .eq("game_id", gameId)
    .order("ply", { ascending: true })
    .limit(2000);
  if (movesError || (rows?.length ?? 0) !== game.ply) return failure(503, "history_unavailable", "O histórico da partida não pôde ser validado.");

  let replayed: ReturnType<typeof replayGame>;
  try {
    replayed = replayGame(game.start_fen, (rows ?? []) as StoredMoveForReplay[]);
  } catch {
    console.error("[vanta-online] stored game replay mismatch", gameId);
    return failure(409, "invalid_game_state", "O estado da partida precisa ser sincronizado.");
  }
  if (replayed.chess.fen() !== game.fen || replayed.chess.turn() !== game.turn) {
    console.error("[vanta-online] stored FEN mismatch", gameId);
    return failure(409, "invalid_game_state", "O estado da partida precisa ser sincronizado.");
  }
  const expectedPlayer = replayed.chess.turn() === "w" ? game.white_player_id : game.black_player_id;
  if (expectedPlayer !== userId) return failure(409, "not_your_turn", "Ainda não é sua vez.");

  let applied: ReturnType<Chess["move"]>;
  try {
    applied = replayed.chess.move({
      from: from as ChessSquare,
      to: to as ChessSquare,
      promotion: (promotion as "q" | "r" | "b" | "n" | undefined) || undefined,
    });
  } catch {
    return failure(422, "illegal_move", "Esse lance não é válido nesta posição.");
  }
  const newFen = replayed.chess.fen();
  const outcome = validatedOutcome(replayed.chess);
  const move: ValidatedMove = {
    ply: game.ply + 1,
    san: applied.san,
    uci: `${applied.from}${applied.to}${applied.promotion ?? ""}`,
    from: applied.from,
    to: applied.to,
    color: applied.color,
    piece: applied.piece,
    captured: applied.captured,
    promotion: applied.promotion,
    flags: applied.flags,
    fen: newFen,
    check: applied.san.includes("+") || applied.san.includes("#"),
    checkmate: applied.san.includes("#"),
  };

  const { data: playerRows, error: playersError } = await admin
    .from("profiles")
    .select("id,display_name")
    .in("id", [game.white_player_id, game.black_player_id]);
  if (playersError) return failure(503, "profile_unavailable", "Os jogadores da partida não puderam ser carregados.");
  const names = new Map((playerRows ?? []).map((row) => [row.id, row.display_name]));
  const sans = [...replayed.moves.map((item) => item.san), move.san];
  const result = outcome.result;
  const pgn = pgnForSnapshot(
    { started_at: game.started_at, initial_ms: game.initial_ms, increment_ms: game.increment_ms },
    sans,
    result,
    names.get(game.white_player_id) ?? "Brancas",
    names.get(game.black_player_id) ?? "Pretas",
  );

  const { data: committed, error: commitError } = await admin.rpc("vanta_apply_move", {
    p_game_id: gameId,
    p_user_id: userId,
    p_expected_version: game.version,
    p_expected_ply: game.ply,
    p_expected_fen: game.fen,
    p_idempotency_key: idempotencyKey,
    p_uci: move.uci,
    p_san: move.san,
    p_from: move.from,
    p_to: move.to,
    p_piece: move.piece,
    p_captured: move.captured ?? null,
    p_promotion: move.promotion ?? null,
    p_flags: move.flags,
    p_new_fen: move.fen,
    p_new_pgn: pgn,
    p_result: outcome.result,
    p_termination: outcome.termination,
  });
  if (commitError) {
    console.error("[vanta-online] move commit failed", commitError.code ?? "unknown");
    return failure(503, "move_unavailable", "O lance não pôde ser confirmado. Sincronizando a partida.");
  }
  const commit = committed as { ok?: boolean; reason?: string; duplicate?: boolean };
  if (commit?.ok === false) {
    const messages: Record<string, [number, string, string]> = {
      conflict: [409, "state_conflict", "A posição mudou em outro dispositivo. O tabuleiro foi atualizado."],
      "not-your-turn": [409, "not_your_turn", "Ainda não é sua vez."],
      "not-player": [403, "not_player", "Você não participa desta partida."],
      "game-over": [409, "game_over", "Esta partida já terminou."],
      timeout: [409, "timeout", "O tempo terminou antes da confirmação do lance."],
      "clock-state": [409, "clock_state", "O relógio está sendo sincronizado."],
      "invalid-transition": [409, "invalid_transition", "O lance precisa ser sincronizado."],
    };
    const [status, code, message] = messages[commit.reason ?? ""] ?? [409, "move_rejected", "O servidor rejeitou o lance."];
    if (commit.reason === "timeout") await notifyGameEndIfFinished(admin, gameId, userId);
    return jsonResponse({ error: message, code, game: await gameSnapshot(admin, gameId, userId) }, status);
  }
  if (commit?.duplicate !== true) {
    await notifyOpponentMove(admin, gameId, userId, move.ply, move.san);
    if (outcome.result !== "*") await notifyGameEnd(admin, gameId, userId);
  }
  return jsonResponse({ game: await gameSnapshot(admin, gameId, userId), duplicate: commit?.duplicate === true });
}

async function historyForUser(admin: SupabaseClient, userId: string) {
  const { data, error } = await admin
    .from("games")
    .select("id,white_player_id,black_player_id,result,termination,ply,initial_ms,increment_ms,started_at,ended_at,created_at")
    .eq("status", "finished")
    .or(`white_player_id.eq.${userId},black_player_id.eq.${userId}`)
    .order("ended_at", { ascending: false })
    .limit(25);
  if (error) throw new Error("Online history unavailable.");
  const opponents = [...new Set((data ?? []).flatMap((game) => [game.white_player_id, game.black_player_id]).filter((id) => id !== userId))];
  const { data: profileRows, error: profileError } = opponents.length
    ? await admin.from("profiles").select("id,display_name,is_guest,username,avatar_url").in("id", opponents)
    : { data: [], error: null };
  if (profileError) throw new Error("Online history profiles unavailable.");
  const profileMap = new Map((profileRows ?? []).map((profile) => [profile.id, profile]));
  return (data ?? []).map((game) => {
    const color = game.white_player_id === userId ? "w" : "b";
    const opponentId = color === "w" ? game.black_player_id : game.white_player_id;
    const opponent = profileMap.get(opponentId);
    const won = (game.result === "1-0" && color === "w") || (game.result === "0-1" && color === "b");
    const draw = game.result === "1/2-1/2";
    return {
      id: game.id,
      color,
      result: game.result,
      termination: game.termination,
      plies: game.ply,
      initialMs: game.initial_ms,
      incrementMs: game.increment_ms,
      startedAt: game.started_at,
      endedAt: game.ended_at,
      opponent: opponent?.display_name ?? "Jogador",
      opponentIsGuest: opponent?.is_guest ?? false,
      opponentUsername: opponent?.username ?? null,
      opponentAvatarUrl: opponent?.avatar_url ?? null,
      outcome: draw ? "draw" : won ? "win" : "loss",
    };
  });
}

async function notifyOpponentMove(
  admin: SupabaseClient,
  gameId: string,
  actorId: string,
  ply: number,
  san: string,
): Promise<void> {
  const { error } = await admin.rpc("vanta_notify_move", {
    p_game_id: gameId,
    p_actor_id: actorId,
    p_ply: ply,
    p_san: san,
  });
  // Best-effort after the committed move: never fail the response.
  if (error) console.error("[vanta-online] move notification failed", error.code ?? "unknown");
}

async function notifyGameEnd(admin: SupabaseClient, gameId: string, actorId: string): Promise<void> {
  const { error } = await admin.rpc("vanta_notify_game_end", { p_game_id: gameId, p_actor_id: actorId });
  if (error) console.error("[vanta-online] game-end notification failed", error.code ?? "unknown");
}

async function notifyGameEndIfFinished(admin: SupabaseClient, gameId: string, actorId: string): Promise<void> {
  const { data, error } = await admin.from("games").select("status").eq("id", gameId).maybeSingle();
  if (error || data?.status !== "finished") return;
  await notifyGameEnd(admin, gameId, actorId);
}

async function readLimitedBody(request: Request, maxBytes: number): Promise<string | null> {
  const reader = request.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let byteLength = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      byteLength += value.byteLength;
      if (byteLength > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(byteLength);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

async function route(request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (request.method !== "POST") return failure(405, "method_not_allowed", "Use POST.");
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 16_384) return failure(413, "request_too_large", "Solicitação muito grande.");
  let body: Record<string, unknown>;
  try {
    const rawBody = await readLimitedBody(request, 16_384);
    if (rawBody === null) return failure(413, "request_too_large", "Solicitação muito grande.");
    const parsed = JSON.parse(rawBody) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return failure(400, "invalid_body", "Dados inválidos.");
    body = parsed as Record<string, unknown>;
  } catch {
    return failure(400, "invalid_body", "Dados inválidos.");
  }

  const svc = services();
  const action = typeof body.action === "string" ? body.action : "";
  if (action === "create_guest") return createGuest(request, body, svc);
  if (action === "register") return registerAccount(request, body, svc);

  const user = await identityFromRequest(request, svc.authClient);
  if (!user) return failure(401, "unauthorized", "Entre ou continue como convidado para usar o modo online.");
  const userId = user.id;
  const profile = await requireProfile(svc.admin, userId);
  if (!profile) return failure(403, "profile_missing", "A identidade online não possui um perfil válido.");

  switch (action) {
    case "cleanup_smoke_guest":
      return cleanupSmokeGuest(svc, userId, profile, user.app_metadata);
    case "convert_guest":
      return convertGuest(request, body, svc, userId);
    case "profile":
      return jsonResponse({ profile });
    case "update_profile": {
      const displayName = body.displayName === undefined ? null : boundedString(body.displayName, 2, 24);
      const bio = body.bio === undefined ? null : typeof body.bio === "string" && body.bio.length <= 280 ? body.bio : null;
      const avatarUrl = body.avatarUrl === undefined ? null : body.avatarUrl === null ? null : boundedString(body.avatarUrl, 9, 500);
      if ((body.displayName !== undefined && (!displayName || !isValidDisplayName(displayName)))
          || (body.bio !== undefined && bio === null)
          || (body.avatarUrl !== undefined && body.avatarUrl !== null && (!avatarUrl || !avatarUrl.startsWith("https://")))) {
        return failure(400, "invalid_profile", "Confira o nome, a biografia e o avatar HTTPS.");
      }
      const { error } = await svc.admin.rpc("vanta_update_profile", {
        p_user_id: userId,
        p_display_name: displayName,
        p_bio: bio,
        p_avatar_url: avatarUrl,
      });
      if (error) {
        if (isNameConflict(error.message)) return failure(409, "name_taken", "Esse nome de exibição já está em uso.");
        return failure(400, "profile_update_failed", "Não foi possível atualizar o perfil.");
      }
      return jsonResponse({ profile: await requireProfile(svc.admin, userId) });
    }
    case "history":
      return jsonResponse({ games: await historyForUser(svc.admin, userId) });
    case "ping_presence": {
      const { error } = await svc.admin.rpc("vanta_presence_ping", {
        p_user_id: userId,
        p_away: presenceAway(body.away),
      });
      if (error) return failure(503, "presence_unavailable", "Não foi possível atualizar sua presença.");
      return jsonResponse({ ok: true });
    }
    case "search_users": {
      const term = normalizedSearchTerm(body.query);
      if (!await consumeLimit(svc.admin, `search:${userId}`, 30, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas buscas. Aguarde um minuto antes de tentar novamente.");
      }
      if (!term) return jsonResponse({ users: [] });
      const { data, error } = await svc.admin.rpc("vanta_search_users", { p_user_id: userId, p_query: term });
      if (error || !data || typeof data !== "object") return failure(503, "search_unavailable", "A busca de jogadores não está disponível agora.");
      return jsonResponse({ users: Array.isArray((data as { users?: unknown[] }).users) ? (data as { users: unknown[] }).users : [] });
    }
    case "social_state": {
      const { data, error } = await svc.admin.rpc("vanta_social_state", { p_user_id: userId });
      if (error || !data || typeof data !== "object") return failure(503, "social_unavailable", "Não foi possível carregar seus amigos agora.");
      return jsonResponse(data as Record<string, unknown>);
    }
    case "friend_request_send": {
      const targetId = validUuid(body.userId);
      if (!targetId) return failure(400, "invalid_user", "Jogador inválido.");
      if (!await consumeLimit(svc.admin, `friend:${userId}`, 20, 10 * 60 * 1000)) {
        return failure(429, "rate_limited", "Limite de pedidos de amizade atingido. Tente novamente mais tarde.");
      }
      const { data, error } = await svc.admin.rpc("vanta_friend_request_send", { p_user_id: userId, p_target_id: targetId });
      if (error) return failure(503, "friend_unavailable", "Não foi possível enviar o pedido agora.");
      const result = data as { ok?: boolean; reason?: string; request_id?: string; status?: string };
      if (result?.ok !== true) {
        const messages: Record<string, [number, string, string]> = {
          self: [400, "self_request", "Você não pode adicionar a si mesmo."],
          "not-found": [404, "user_not_found", "Jogador não encontrado."],
          "already-friends": [409, "already_friends", "Vocês já são amigos."],
          duplicate: [409, "request_pending", "Já existe um pedido de amizade pendente."],
        };
        const [status, code, message] = messages[result?.reason ?? ""] ?? [409, "friend_rejected", "Não foi possível enviar o pedido."];
        return failure(status, code, message);
      }
      return jsonResponse({ ok: true, status: result.status, requestId: result.request_id ?? null, autoAccepted: result.status === "accepted" });
    }
    case "friend_request_respond": {
      const requestId = validUuid(body.requestId);
      const decision = body.decision === "accept" || body.decision === "decline" ? body.decision : null;
      if (!requestId || !decision) return failure(400, "invalid_request", "Pedido inválido.");
      const { data, error } = await svc.admin.rpc("vanta_friend_request_respond", {
        p_user_id: userId,
        p_request_id: requestId,
        p_action: decision,
      });
      if (error) return failure(503, "friend_unavailable", "Não foi possível responder ao pedido agora.");
      const result = data as { ok?: boolean; reason?: string; status?: string };
      if (result?.ok !== true) {
        const messages: Record<string, [number, string, string]> = {
          "not-found": [404, "request_not_found", "Pedido não encontrado."],
          "already-responded": [409, "request_closed", "Este pedido já foi respondido."],
          "invalid-action": [400, "invalid_action", "Ação inválida."],
        };
        const [status, code, message] = messages[result?.reason ?? ""] ?? [409, "friend_rejected", "Não foi possível responder ao pedido."];
        return failure(status, code, message);
      }
      return jsonResponse({ ok: true, status: result.status });
    }
    case "friend_request_cancel": {
      const requestId = validUuid(body.requestId);
      if (!requestId) return failure(400, "invalid_request", "Pedido inválido.");
      const { data, error } = await svc.admin.rpc("vanta_friend_request_cancel", { p_user_id: userId, p_request_id: requestId });
      if (error) return failure(503, "friend_unavailable", "Não foi possível cancelar o pedido agora.");
      const result = data as { ok?: boolean; reason?: string; status?: string };
      if (result?.ok !== true) {
        return failure(409, result?.reason === "already-responded" ? "request_closed" : "request_not_found",
          result?.reason === "already-responded" ? "Este pedido já foi respondido." : "Pedido não encontrado.");
      }
      return jsonResponse({ ok: true, status: result.status });
    }
    case "friend_remove": {
      const friendId = validUuid(body.userId);
      if (!friendId) return failure(400, "invalid_user", "Jogador inválido.");
      if (!await consumeLimit(svc.admin, `friendrm:${userId}`, 30, 10 * 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas alterações de amizade. Aguarde antes de tentar novamente.");
      }
      const { data, error } = await svc.admin.rpc("vanta_friend_remove", { p_user_id: userId, p_friend_id: friendId });
      if (error) return failure(503, "friend_unavailable", "Não foi possível remover o amigo agora.");
      const result = data as { ok?: boolean; reason?: string };
      if (result?.ok !== true) return failure(404, "not_friends", "Essa pessoa não está na sua lista de amigos.");
      return jsonResponse({ ok: true });
    }
    case "game_invite_create": {
      const recipientId = validUuid(body.recipientId);
      const tc = timeControlValue(body);
      const color = colorCode(body.color);
      if (!recipientId || !tc || !color) return failure(400, "invalid_invite_request", "Convite inválido.");
      if (!await consumeLimit(svc.admin, `ginvite:${userId}`, 12, 10 * 60 * 1000)) {
        return failure(429, "rate_limited", "Limite de convites de partida atingido. Tente novamente mais tarde.");
      }
      const { data, error } = await svc.admin.rpc("vanta_game_invite_create", {
        p_sender_id: userId,
        p_recipient_id: recipientId,
        p_initial_ms: tc.initialMs,
        p_increment_ms: tc.incrementMs,
        p_color: color,
      });
      if (error) return failure(503, "invite_unavailable", "Não foi possível criar o convite de partida agora.");
      const result = data as { ok?: boolean; reason?: string; invite_id?: string; game_id?: string; expires_at?: string };
      if (result?.ok !== true) {
        const messages: Record<string, [number, string, string]> = {
          self: [400, "self_invite", "Você não pode convidar a si mesmo."],
          "not-found": [404, "user_not_found", "Jogador não encontrado."],
          "not-friends": [403, "not_friends", "Só é possível convidar amigos."],
          duplicate: [409, "invite_pending", "Já existe um convite pendente para esta pessoa."],
          "invalid-time-control": [400, "invalid_game_setup", "Controle de tempo inválido."],
          "invalid-color": [400, "invalid_game_setup", "Cor inválida."],
        };
        const [status, code, message] = messages[result?.reason ?? ""] ?? [409, "invite_rejected", "Não foi possível criar o convite."];
        return failure(status, code, message);
      }
      return jsonResponse({
        invite: {
          id: result.invite_id,
          gameId: result.game_id,
          expiresAt: result.expires_at,
        },
      });
    }
    case "game_invite_respond": {
      const inviteId = validUuid(body.inviteId);
      const inviteDecision = body.decision === "accept" || body.decision === "decline" ? body.decision : null;
      if (!inviteId || !inviteDecision) return failure(400, "invalid_request", "Convite inválido.");
      const { data, error } = await svc.admin.rpc("vanta_game_invite_respond", {
        p_user_id: userId,
        p_invite_id: inviteId,
        p_action: inviteDecision,
      });
      if (error) return failure(503, "invite_unavailable", "Não foi possível responder ao convite agora.");
      const result = data as { ok?: boolean; reason?: string; status?: string; game_id?: string };
      if (result?.ok !== true) {
        const messages: Record<string, [number, string, string]> = {
          "not-found": [404, "invite_not_found", "Convite não encontrado."],
          expired: [409, "invite_expired", "Este convite expirou."],
          "already-responded": [409, "invite_closed", "Este convite já foi respondido."],
          "game-unavailable": [409, "game_unavailable", "A partida deste convite não está mais disponível."],
          "join-failed": [409, "join_failed", "Não foi possível entrar na partida do convite."],
          "invalid-action": [400, "invalid_action", "Ação inválida."],
        };
        const [status, code, message] = messages[result?.reason ?? ""] ?? [409, "invite_rejected", "Não foi possível responder ao convite."];
        return failure(status, code, message);
      }
      if (result.status === "accepted" && result.game_id) {
        try {
          return jsonResponse({ ok: true, status: "accepted", game: await gameSnapshot(svc.admin, result.game_id, userId) });
        } catch {
          return failure(503, "snapshot_unavailable", "A partida foi iniciada, mas o estado não pôde ser carregado.");
        }
      }
      return jsonResponse({ ok: true, status: result.status });
    }
    case "game_invite_cancel": {
      const inviteId = validUuid(body.inviteId);
      if (!inviteId) return failure(400, "invalid_request", "Convite inválido.");
      const { data, error } = await svc.admin.rpc("vanta_game_invite_cancel", { p_user_id: userId, p_invite_id: inviteId });
      if (error) return failure(503, "invite_unavailable", "Não foi possível cancelar o convite agora.");
      const result = data as { ok?: boolean; reason?: string };
      if (result?.ok !== true) {
        return failure(409, result?.reason === "already-responded" ? "invite_closed" : "invite_not_found",
          result?.reason === "already-responded" ? "Este convite já foi respondido." : "Convite não encontrado.");
      }
      return jsonResponse({ ok: true });
    }
    case "my_games": {
      const { data, error } = await svc.admin.rpc("vanta_my_games", { p_user_id: userId });
      if (error || !data || typeof data !== "object") return failure(503, "games_unavailable", "Não foi possível carregar suas partidas agora.");
      const payload = data as { live?: unknown; serverNowMs?: unknown };
      return jsonResponse({
        live: Array.isArray(payload.live) ? payload.live : [],
        serverNowMs: typeof payload.serverNowMs === "number" ? payload.serverNowMs : Date.now(),
      });
    }
    case "notifications": {
      const limit = Number.isInteger(Number(body.limit)) ? Math.max(1, Math.min(Number(body.limit), 100)) : 50;
      const { data, error } = await svc.admin.rpc("vanta_notifications_list", { p_user_id: userId, p_limit: limit });
      if (error || !data || typeof data !== "object") return failure(503, "notifications_unavailable", "Não foi possível carregar suas notificações agora.");
      const payload = data as { notifications?: unknown; unread?: unknown; serverNowMs?: unknown };
      return jsonResponse({
        notifications: Array.isArray(payload.notifications) ? payload.notifications : [],
        unread: typeof payload.unread === "number" ? payload.unread : 0,
        serverNowMs: typeof payload.serverNowMs === "number" ? payload.serverNowMs : Date.now(),
      });
    }
    case "notifications_read": {
      const request = markReadRequest(body);
      if (!request) return failure(400, "invalid_read_request", "Seleção de notificações inválida.");
      const { data, error } = await svc.admin.rpc("vanta_notifications_mark_read", {
        p_user_id: userId,
        p_ids: request.ids,
        p_all: request.all,
      });
      if (error || !data || typeof data !== "object") return failure(503, "notifications_unavailable", "Não foi possível atualizar as notificações agora.");
      const payload = data as { updated?: unknown; unread?: unknown };
      return jsonResponse({
        updated: typeof payload.updated === "number" ? payload.updated : 0,
        unread: typeof payload.unread === "number" ? payload.unread : 0,
      });
    }
    /* ───────────── Chat (global, partida, DM) ─────────────
       The sender is always the authenticated userId from the JWT. The
       conversation kind, membership and moderation rules are resolved by the
       vanta_chat_* SQL functions; nothing here trusts a client-supplied id. */
    case "chat_messages": {
      if (!await consumeLimit(svc.admin, `chat-read:${userId}`, 240, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas leituras de chat. Aguarde um minuto.");
      }
      const kind = validChatKind(body.kind);
      const conversationId = validChatUuid(body.conversationId);
      if (!kind && !conversationId) return failure(400, "invalid_chat", "Conversa inválida.");
      if (body.conversationId !== undefined && body.conversationId !== null && !conversationId) {
        return failure(400, "invalid_chat", "Conversa inválida.");
      }
      const peerId = validChatUuid(body.peerId);
      const gameId = validChatUuid(body.gameId);
      if (kind === "dm" && !conversationId && !peerId) return failure(400, "invalid_chat", "Escolha um amigo para abrir a conversa.");
      if (kind === "game" && !conversationId && !gameId) return failure(400, "invalid_chat", "Partida inválida.");
      if (kind !== "dm" && kind !== "game" && body.peerId != null && !peerId) return failure(400, "invalid_chat", "Jogador inválido.");
      if (kind === "dm" && body.peerId != null && !peerId) return failure(400, "invalid_chat", "Jogador inválido.");
      const before = validChatCursor(body.before);
      if (body.before != null && !before) return failure(400, "invalid_chat", "Página inválida.");
      const beforeId = before ? validChatUuid(body.beforeId) : null;
      const { data, error } = await svc.admin.rpc("vanta_chat_messages", {
        p_user_id: userId,
        p_kind: kind ?? null,
        p_conversation_id: conversationId,
        p_peer_id: peerId,
        p_game_id: gameId,
        p_before: before,
        p_before_id: beforeId,
        p_limit: chatPageLimit(body.limit),
      });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível carregar as mensagens agora.");
      const result = data as { ok?: boolean; reason?: string };
      if (result.ok !== true) {
        const copy = chatErrorCopy(result.reason);
        return failure(copy.status, copy.code, copy.message);
      }
      return jsonResponse(data as Record<string, unknown>);
    }
    case "chat_send": {
      if (!await consumeLimit(svc.admin, `chat-send:${userId}`, 30, 60 * 1000)) {
        return failure(429, "rate_limited", "Você enviou muitas mensagens em pouco tempo. Aguarde um minuto.");
      }
      if (!await consumeLimit(svc.admin, `chat-send-burst:${userId}`, 6, 10 * 1000)) {
        return failure(429, "chat_too_fast", "Aguarde alguns segundos antes de enviar outra mensagem.");
      }
      const normalized = normalizeChatBody(body.body);
      if (!normalized.ok) return failure(400, "invalid_message", "Mensagem inválida: use de 1 a 1000 caracteres.");
      const conversationId = validChatUuid(body.conversationId);
      const clientId = validChatUuid(body.clientId);
      const replyTo = validChatUuid(body.replyToId);
      if (body.conversationId != null && !conversationId) return failure(400, "invalid_chat", "Conversa inválida.");
      if (body.clientId != null && !clientId) return failure(400, "invalid_chat", "Identificador de mensagem inválido.");
      if (body.replyToId != null && !replyTo) return failure(400, "invalid_chat", "Mensagem respondida inválida.");
      let targetConversation = conversationId;
      if (!targetConversation) {
        const kind = validChatKind(body.kind);
        const peerId = validChatUuid(body.peerId);
        const gameId = validChatUuid(body.gameId);
        if (kind === "global") {
          const { data: globalData, error: globalError } = await svc.admin.rpc("vanta_chat_messages", {
            p_user_id: userId, p_kind: "global", p_conversation_id: null, p_peer_id: null, p_game_id: null,
            p_before: null, p_before_id: null, p_limit: 10,
          });
          const globalConv = (globalData as { conversation?: { id?: string } } | null)?.conversation?.id;
          if (globalError || !globalConv) return failure(503, "chat_unavailable", "O chat global não está disponível agora.");
          targetConversation = globalConv;
        } else if (kind === "dm" && peerId) {
          const { data: openData, error: openError } = await svc.admin.rpc("vanta_chat_open_dm", {
            p_user_id: userId, p_peer_id: peerId,
          });
          if (openError) return failure(503, "chat_unavailable", "Não foi possível abrir a conversa agora.");
          const opened = openData as { ok?: boolean; reason?: string; conversation_id?: string };
          if (opened.ok !== true || !opened.conversation_id) {
            const copy = chatErrorCopy(opened.reason);
            return failure(copy.status, copy.code, copy.message);
          }
          targetConversation = opened.conversation_id;
        } else if (kind === "game" && gameId) {
          const { data: gameData, error: gameError } = await svc.admin.rpc("vanta_chat_messages", {
            p_user_id: userId, p_kind: "game", p_conversation_id: null, p_peer_id: null, p_game_id: gameId,
            p_before: null, p_before_id: null, p_limit: 10,
          });
          const gameConv = (gameData as { ok?: boolean; reason?: string; conversation?: { id?: string } } | null);
          if (gameError) return failure(503, "chat_unavailable", "Não foi possível abrir o chat da partida agora.");
          if (gameConv?.ok === true && gameConv.conversation?.id) targetConversation = gameConv.conversation.id;
          else {
            const copy = chatErrorCopy(gameConv?.reason);
            return failure(copy.status, copy.code, copy.message);
          }
        } else {
          return failure(400, "invalid_chat", "Conversa inválida.");
        }
      }
      const { data, error } = await svc.admin.rpc("vanta_chat_send", {
        p_user_id: userId,
        p_conversation_id: targetConversation,
        p_body: normalized.body,
        p_client_id: clientId,
        p_reply_to: replyTo,
      });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "A mensagem não pôde ser enviada agora.");
      const result = data as { ok?: boolean; reason?: string; duplicate?: boolean; message?: unknown };
      if (result.ok !== true) {
        const copy = chatErrorCopy(result.reason);
        return failure(copy.status, copy.code, copy.message);
      }
      return jsonResponse({ ok: true, duplicate: result.duplicate === true, message: result.message });
    }
    case "chat_mark_read": {
      const conversationId = validChatUuid(body.conversationId);
      if (!conversationId) return failure(400, "invalid_chat", "Conversa inválida.");
      const messageId = validChatUuid(body.messageId);
      if (body.messageId != null && !messageId) return failure(400, "invalid_chat", "Mensagem inválida.");
      const { data, error } = await svc.admin.rpc("vanta_chat_mark_read", {
        p_user_id: userId, p_conversation_id: conversationId, p_message_id: messageId,
      });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível marcar a conversa como lida.");
      const result = data as { ok?: boolean; reason?: string; unread?: number; lastReadAt?: string };
      if (result.ok !== true) {
        const copy = chatErrorCopy(result.reason);
        return failure(copy.status, copy.code, copy.message);
      }
      return jsonResponse({ ok: true, unread: typeof result.unread === "number" ? result.unread : 0, lastReadAt: result.lastReadAt ?? null });
    }
    case "chat_delete_message": {
      if (!await consumeLimit(svc.admin, `chat-moderate:${userId}`, 30, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas ações de moderação. Aguarde um minuto.");
      }
      const messageId = validChatUuid(body.messageId);
      if (!messageId) return failure(400, "invalid_chat", "Mensagem inválida.");
      const { data, error } = await svc.admin.rpc("vanta_chat_delete_message", { p_user_id: userId, p_message_id: messageId });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível apagar a mensagem agora.");
      const result = data as { ok?: boolean; reason?: string; message?: unknown };
      if (result.ok !== true) {
        const copy = chatErrorCopy(result.reason);
        return failure(copy.status, copy.code, copy.message);
      }
      return jsonResponse({ ok: true, message: result.message });
    }
    case "chat_edit_message": {
      if (!await consumeLimit(svc.admin, `chat-moderate:${userId}`, 30, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas ações de chat. Aguarde um minuto.");
      }
      const messageId = validChatUuid(body.messageId);
      if (!messageId) return failure(400, "invalid_chat", "Mensagem inválida.");
      const normalized = normalizeChatBody(body.body);
      if (!normalized.ok) return failure(400, "invalid_message", "Mensagem inválida: use de 1 a 1000 caracteres.");
      const { data, error } = await svc.admin.rpc("vanta_chat_edit_message", {
        p_user_id: userId, p_message_id: messageId, p_body: normalized.body,
      });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível editar a mensagem agora.");
      const result = data as { ok?: boolean; reason?: string; message?: unknown };
      if (result.ok !== true) {
        const copy = chatErrorCopy(result.reason);
        return failure(copy.status, copy.code, copy.message);
      }
      return jsonResponse({ ok: true, message: result.message });
    }
    case "chat_report_message": {
      if (!await consumeLimit(svc.admin, `chat-report:${userId}`, 10, 10 * 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas denúncias. Aguarde antes de denunciar novamente.");
      }
      const messageId = validChatUuid(body.messageId);
      const reason = validReportReason(body.reason);
      const detail = validReportDetail(body.detail);
      if (!messageId || !reason) return failure(400, "invalid_report", "Escolha uma mensagem e um motivo válido para a denúncia.");
      if (!detail.ok) return failure(400, "invalid_report", "Detalhe da denúncia inválido (máximo de 300 caracteres).");
      const { data, error } = await svc.admin.rpc("vanta_chat_report_message", {
        p_user_id: userId, p_message_id: messageId, p_reason: reason, p_detail: detail.detail,
      });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível registrar a denúncia agora.");
      const result = data as { ok?: boolean; reason?: string; report_id?: string };
      if (result.ok !== true) {
        const copy = chatErrorCopy(result.reason);
        return failure(copy.status, copy.code, copy.message);
      }
      return jsonResponse({ ok: true, reportId: result.report_id ?? null });
    }
    case "chat_set_block": {
      if (!await consumeLimit(svc.admin, `chat-block:${userId}`, 30, 10 * 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas alterações de bloqueio. Aguarde alguns minutos.");
      }
      const targetId = validChatUuid(body.userId);
      if (!targetId) return failure(400, "invalid_user", "Jogador inválido.");
      const blocked = body.blocked === true;
      const { data, error } = await svc.admin.rpc("vanta_chat_set_block", {
        p_user_id: userId, p_target_id: targetId, p_blocked: blocked,
      });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível atualizar o bloqueio agora.");
      const result = data as { ok?: boolean; reason?: string; blocked?: boolean };
      if (result.ok !== true) {
        const copy = chatErrorCopy(result.reason);
        return failure(copy.status, copy.code, copy.message);
      }
      return jsonResponse({ ok: true, blocked: result.blocked === true });
    }
    case "chat_block_list": {
      const { data, error } = await svc.admin.rpc("vanta_chat_block_list", { p_user_id: userId });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível carregar seus bloqueios agora.");
      const payload = data as { blocked?: unknown };
      return jsonResponse({ blocked: Array.isArray(payload.blocked) ? payload.blocked : [] });
    }
    case "chat_dm_list": {
      if (!await consumeLimit(svc.admin, `chat-dm-list:${userId}`, 120, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas atualizações da lista de conversas. Aguarde um minuto.");
      }
      const { data, error } = await svc.admin.rpc("vanta_chat_dm_list", { p_user_id: userId });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível carregar suas conversas agora.");
      const payload = data as { conversations?: unknown; serverNowMs?: unknown };
      return jsonResponse({
        conversations: Array.isArray(payload.conversations) ? payload.conversations : [],
        serverNowMs: typeof payload.serverNowMs === "number" ? payload.serverNowMs : Date.now(),
      });
    }
    case "chat_open_dm": {
      if (!await consumeLimit(svc.admin, `chat-open:${userId}`, 60, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas aberturas de conversa. Aguarde um minuto.");
      }
      const peerId = validChatUuid(body.peerId);
      if (!peerId) return failure(400, "invalid_user", "Jogador inválido.");
      const { data, error } = await svc.admin.rpc("vanta_chat_open_dm", { p_user_id: userId, p_peer_id: peerId });
      if (error || !data || typeof data !== "object") return failure(503, "chat_unavailable", "Não foi possível abrir a conversa agora.");
      const result = data as { ok?: boolean; reason?: string; conversation_id?: string };
      if (result.ok !== true) {
        const copy = chatErrorCopy(result.reason);
        return failure(copy.status, copy.code, copy.message);
      }
      return jsonResponse({ ok: true, conversationId: result.conversation_id });
    }
    case "list_public":
      return jsonResponse({ games: await publicLobbies(svc.admin) });
    case "match_public": {
      const tc = timeControlValue(body);
      const preference = body.color === "white" || body.color === "black" ? body.color : body.color === "random" ? "any" : null;
      if (!tc || !preference) return failure(400, "invalid_game_setup", "Controle de tempo ou cor inválidos.");
      if (!await consumeLimit(svc.admin, `match:${userId}`, 30, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas buscas públicas. Aguarde um minuto antes de tentar novamente.");
      }
      const { data, error } = await svc.admin.rpc("vanta_match_public", {
        p_user_id: userId,
        p_initial_ms: tc.initialMs,
        p_increment_ms: tc.incrementMs,
        p_preferred_color: preference,
      });
      if (error || !data || typeof data !== "object") return failure(503, "matchmaking_unavailable", "A busca pública não está disponível agora.");
      const gameId = uuid((data as Record<string, unknown>).game_id);
      if (!gameId) return failure(503, "matchmaking_unavailable", "A busca pública não retornou uma sala válida.");
      return jsonResponse({ game: await gameSnapshot(svc.admin, gameId, userId), created: (data as Record<string, unknown>).created === true });
    }
    case "create_private":
      if (!await consumeLimit(svc.admin, `private:${userId}`, 10, 60 * 60 * 1000)) {
        return failure(429, "rate_limited", "Limite de convites atingido. Tente novamente mais tarde.");
      }
      return startPrivateGame(body, svc.admin, userId);
    case "join_public": {
      const gameId = uuid(body.gameId);
      if (!gameId) return failure(400, "invalid_game_id", "Sala inválida.");
      return joinGame(svc.admin, userId, gameId, null, true);
    }
    case "join_invite": {
      const code = typeof body.code === "string" ? body.code.trim().toUpperCase() : "";
      if (!/^[A-HJ-NP-Z2-9]{9}$/.test(code)) return failure(400, "invalid_invite", "Código de convite inválido.");
      const ip = await clientIpBucket(request);
      if (!await consumeLimit(svc.admin, `invite:${ip}`, 40, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas tentativas de convite. Aguarde um minuto.");
      }
      const { data, error } = await svc.admin.from("games").select("id").eq("invite_code", code).eq("is_public", false).maybeSingle();
      if (error || !data) return failure(404, "invalid_invite", "Código de convite inválido ou expirado.");
      return joinGame(svc.admin, userId, data.id, code, false);
    }
    case "cancel_waiting": {
      const gameId = uuid(body.gameId);
      if (!gameId) return failure(400, "invalid_game_id", "Sala inválida.");
      const { data, error } = await svc.admin.rpc("vanta_cancel_waiting", { p_game_id: gameId, p_user_id: userId });
      if (error) return failure(503, "cancel_unavailable", "Não foi possível encerrar a busca.");
      if ((data as { ok?: boolean })?.ok !== true) return failure(409, "not_waiting", "A sala já começou ou não pertence a você.");
      return jsonResponse({ ok: true });
    }
    case "get_game": {
      const gameId = uuid(body.gameId);
      if (!gameId) return failure(400, "invalid_game_id", "Partida inválida.");
      if (!await consumeLimit(svc.admin, `snapshot:${userId}`, 120, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas sincronizações. Aguarde um minuto.");
      }
      try {
        const snapshot = await gameSnapshot(svc.admin, gameId, userId);
        if (snapshot.status === "finished") await notifyGameEndIfFinished(svc.admin, gameId, userId);
        return jsonResponse({ game: snapshot });
      } catch {
        return failure(404, "game_not_found", "Partida não encontrada para esta sessão.");
      }
    }
    case "heartbeat": {
      const gameId = uuid(body.gameId);
      if (!gameId) return failure(400, "invalid_game_id", "Partida inválida.");
      if (!await consumeLimit(svc.admin, `presence:${userId}`, 60, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitas atualizações de presença. Aguarde um minuto.");
      }
      const away = presenceAway(body.away);
      const { data, error } = away
        ? await svc.admin.rpc("vanta_mark_absent", { p_game_id: gameId, p_user_id: userId })
        : await svc.admin.rpc("vanta_touch_presence", { p_game_id: gameId, p_user_id: userId });
      if (error || data !== true) return failure(404, "game_not_found", "Partida não encontrada para esta sessão.");
      const { error: pingError } = await svc.admin.rpc("vanta_presence_ping", { p_user_id: userId, p_away: away });
      if (pingError) console.error("[vanta-online] presence ping failed", pingError.code ?? "unknown");
      try {
        const snapshot = await gameSnapshot(svc.admin, gameId, userId);
        if (snapshot.status === "finished") await notifyGameEndIfFinished(svc.admin, gameId, userId);
        return jsonResponse({ game: snapshot });
      } catch {
        return failure(404, "game_not_found", "Partida não encontrada para esta sessão.");
      }
    }
    case "make_move":
      if (!await consumeLimit(svc.admin, `move:${userId}`, 120, 60 * 1000)) {
        return failure(429, "rate_limited", "Muitos lances recebidos. Aguarde um minuto.");
      }
      return handleMove(body, svc.admin, userId);
    case "draw": {
      const gameId = uuid(body.gameId);
      const drawAction = body.drawAction;
      if (!gameId || !["offer", "accept", "decline", "cancel"].includes(String(drawAction))) return failure(400, "invalid_draw_action", "Ação de empate inválida.");
      const { data, error } = await svc.admin.rpc("vanta_draw_action", { p_game_id: gameId, p_user_id: userId, p_action: drawAction });
      if (error) return failure(503, "draw_unavailable", "A ação de empate não pôde ser confirmada.");
      const response = data as { ok?: boolean; reason?: string };
      if (response?.ok === false) {
        const messages: Record<string, string> = {
          "no-opponent-offer": "Não há uma oferta do adversário para responder.",
          "respond-to-opponent-offer": "Responda à oferta de empate do adversário.",
          "game-over": "Esta partida já terminou.",
          "not-player": "Você não participa desta partida.",
          timeout: "O tempo terminou antes de confirmar o empate.",
        };
        return failure(409, response.reason ?? "draw_rejected", messages[response.reason ?? ""] ?? "A oferta de empate foi rejeitada.");
      }
      if (drawAction === "accept") await notifyGameEndIfFinished(svc.admin, gameId, userId);
      return jsonResponse({ game: await gameSnapshot(svc.admin, gameId, userId) });
    }
    case "resign": {
      const gameId = uuid(body.gameId);
      const termination = body.termination === "abandoned" ? "abandoned" : "resignation";
      if (!gameId) return failure(400, "invalid_game_id", "Partida inválida.");
      const { data, error } = await svc.admin.rpc("vanta_resign_game", { p_game_id: gameId, p_user_id: userId, p_termination: termination });
      if (error) return failure(503, "resign_unavailable", "Não foi possível encerrar a partida.");
      const response = data as { ok?: boolean; reason?: string };
      if (response?.ok === false) return failure(409, response.reason ?? "resign_rejected", response.reason === "timeout" ? "O tempo terminou antes do abandono." : "A partida já terminou.");
      await notifyGameEndIfFinished(svc.admin, gameId, userId);
      return jsonResponse({ game: await gameSnapshot(svc.admin, gameId, userId) });
    }
    default:
      return failure(404, "unknown_action", "Ação online desconhecida.");
  }
}

export async function handleRequest(request: Request): Promise<Response> {
  try {
    return await route(request);
  } catch (error) {
    console.error("[vanta-online] request failed", error instanceof Error ? error.message : "unknown error");
    return failure(500, "internal_error", "O serviço online não pôde concluir a solicitação.");
  }
}

if (typeof Deno !== "undefined") Deno.serve(handleRequest);
