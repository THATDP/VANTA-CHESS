/**
 * Pure validation helpers for the VANTA chat actions. Kept free of Supabase
 * imports so they can be unit tested in Node and bundled into the Edge
 * Function. Mirrors the rules enforced by the `vanta_chat_*` SQL functions:
 * the database is the final authority, these checks reject bad input earlier.
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// Control characters other than newline and tab.
const DISALLOWED_CONTROL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export const CHAT_BODY_MAX = 1000;
export const CHAT_REPORT_DETAIL_MAX = 300;

export type ChatKind = "global" | "dm" | "game";
export const CHAT_KINDS: readonly ChatKind[] = ["global", "dm", "game"];

export type ChatBodyResult =
  | { ok: true; body: string }
  | { ok: false; reason: "invalid-message" };

/** Normalizes line endings and validates a message body (1..1000 chars). */
export function normalizeChatBody(input: unknown): ChatBodyResult {
  if (typeof input !== "string") return { ok: false, reason: "invalid-message" };
  const body = input.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (body.length < 1 || body.length > CHAT_BODY_MAX) return { ok: false, reason: "invalid-message" };
  if (DISALLOWED_CONTROL_RE.test(body)) return { ok: false, reason: "invalid-message" };
  return { ok: true, body };
}

export function validChatUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value : null;
}

export function validChatKind(value: unknown): ChatKind | null {
  return typeof value === "string" && (CHAT_KINDS as readonly string[]).includes(value)
    ? (value as ChatKind)
    : null;
}

export type ChatReportReason = "spam" | "abuse" | "harassment" | "other";
const REPORT_REASONS: readonly ChatReportReason[] = ["spam", "abuse", "harassment", "other"];

export function validReportReason(value: unknown): ChatReportReason | null {
  return typeof value === "string" && (REPORT_REASONS as readonly string[]).includes(value)
    ? (value as ChatReportReason)
    : null;
}

export function validReportDetail(value: unknown): { ok: true; detail: string | null } | { ok: false } {
  if (value === undefined || value === null) return { ok: true, detail: null };
  if (typeof value !== "string") return { ok: false };
  const detail = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!detail) return { ok: true, detail: null };
  if (detail.length > CHAT_REPORT_DETAIL_MAX) return { ok: false };
  if (/[\u0000-\u001f\u007f]/.test(detail)) return { ok: false };
  return { ok: true, detail };
}

/** Clamps a page size to the same 10..80 window used by vanta_chat_messages. */
export function chatPageLimit(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 40;
  return Math.max(10, Math.min(80, Math.trunc(parsed)));
}

/** Validates the cursor timestamp for older-message pagination. */
export function validChatCursor(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || value.length > 64) return null;
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

export interface ChatErrorCopy {
  status: number;
  code: string;
  message: string;
}

/** Maps a `vanta_chat_*` result reason to an HTTP error the client can show. */
export function chatErrorCopy(reason: string | undefined): ChatErrorCopy {
  switch (reason) {
    case "invalid-message":
      return { status: 400, code: "invalid_message", message: "Mensagem inválida: use de 1 a 1000 caracteres." };
    case "invalid":
      return { status: 400, code: "invalid_request", message: "Destinatário ou conversa inválidos." };
    case "invalid-reason":
      return { status: 400, code: "invalid_report", message: "Escolha um motivo válido para a denúncia." };
    case "invalid-detail":
      return { status: 400, code: "invalid_report", message: "Detalhe da denúncia inválido (máximo de 300 caracteres)." };
    case "not-found":
      return { status: 404, code: "chat_not_found", message: "Conversa ou mensagem não encontrada." };
    case "forbidden":
      return { status: 403, code: "chat_forbidden", message: "Você não tem acesso a esta conversa." };
    case "not-friends":
      return { status: 403, code: "not_friends", message: "Só é possível conversar por mensagem direta com amigos." };
    case "blocked":
      return { status: 403, code: "chat_blocked", message: "Conversa indisponível: há um bloqueio entre vocês." };
    case "too-fast":
      return { status: 429, code: "chat_too_fast", message: "Aguarde um instante antes de enviar outra mensagem." };
    case "restricted":
      return { status: 403, code: "chat_restricted", message: "O envio de mensagens está temporariamente restrito nesta conta." };
    case "deleted":
      return { status: 409, code: "message_deleted", message: "Esta mensagem foi apagada e não pode ser editada." };
    case "too-old":
      return { status: 409, code: "message_too_old", message: "Só é possível editar mensagens enviadas nas últimas 24 horas." };
    case "own-message":
      return { status: 400, code: "own_message", message: "Você não pode denunciar sua própria mensagem." };
    default:
      return { status: 409, code: "chat_rejected", message: "A ação de chat não pôde ser concluída." };
  }
}
