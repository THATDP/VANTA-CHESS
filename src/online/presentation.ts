import type { Color } from "@/core/chess/types";
import type {
  GameInviteEntry,
  LiveGameSummary,
  OnlineNotification,
  PresenceStatus,
} from "./types";

const TERMINATION_LABEL: Record<string, string> = {
  checkmate: "Xeque-mate",
  stalemate: "Afogamento",
  "insufficient-material": "Material insuficiente",
  "threefold-repetition": "Tripla repetição",
  "fifty-move": "Regra dos 50 lances",
  resignation: "Abandono",
  timeout: "Tempo esgotado",
  abandoned: "Abandono",
  agreement: "Acordo",
};

export function terminationLabel(value: string | null | undefined): string {
  if (!value) return "Partida encerrada";
  return TERMINATION_LABEL[value] ?? value;
}

export function timeControlLabel(initialMs: number, incrementMs: number): string {
  if (initialMs <= 0) return "Sem relógio";
  const base = initialMs % 60_000 === 0 ? `${initialMs / 60_000} min` : `${Math.floor(initialMs / 1000)} s`;
  return incrementMs > 0 ? `${base} + ${Math.floor(incrementMs / 1000)} s` : base;
}

export function presenceLabel(presence: PresenceStatus | null | undefined): string {
  if (presence === "online") return "Online";
  if (presence === "away") return "Ausente";
  return "Offline";
}

export function colorLabel(color: Color): string {
  return color === "w" ? "Brancas" : "Pretas";
}

/** Relative elapsed time in PT-BR: "agora", "há 2 min", "há 1 h", "há 3 d". */
export function relativeTime(iso: string | null | undefined, nowMs: number): string {
  if (!iso) return "—";
  const value = Date.parse(iso);
  if (Number.isNaN(value)) return "—";
  const diff = Math.max(0, nowMs - value);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  return `há ${days} d`;
}

export function dayLabel(iso: string, nowMs: number): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Anteriores";
  const now = new Date(nowMs);
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (diffDays <= 0) return "Hoje";
  if (diffDays === 1) return "Ontem";
  return date.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
}

export interface NotificationGroup {
  label: string;
  items: OnlineNotification[];
}

export function groupNotificationsByDay(items: readonly OnlineNotification[], nowMs: number): NotificationGroup[] {
  const groups: NotificationGroup[] = [];
  for (const item of items) {
    const label = dayLabel(item.createdAt, nowMs);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}

export interface NotificationCopy {
  title: string;
  body: string;
  tone: "friend" | "invite" | "game" | "result" | "chat";
}

export function notificationCopy(notification: OnlineNotification): NotificationCopy {
  const actor = notification.actor?.displayName ?? "Jogador";
  const meta = notification.metadata ?? {};
  const san = typeof meta.san === "string" ? meta.san : null;
  const termination = typeof meta.termination === "string" ? meta.termination : null;
  switch (notification.kind) {
    case "friend_request_received":
      return { title: "Pedido de amizade", body: `${actor} quer adicionar você como amigo.`, tone: "friend" };
    case "friend_request_accepted":
      return { title: "Pedido aceito", body: `${actor} aceitou seu pedido de amizade.`, tone: "friend" };
    case "invite_received": {
      const tc = typeof meta.initialMs === "number"
        ? timeControlLabel(meta.initialMs, typeof meta.incrementMs === "number" ? meta.incrementMs : 0)
        : null;
      return {
        title: "Convite de partida",
        body: tc ? `${actor} convidou você para uma partida (${tc}).` : `${actor} convidou você para uma partida.`,
        tone: "invite",
      };
    }
    case "invite_accepted":
      return { title: "Convite aceito", body: `${actor} aceitou seu convite. A partida começou.`, tone: "invite" };
    case "invite_declined":
      return { title: "Convite recusado", body: `${actor} recusou seu convite de partida.`, tone: "invite" };
    case "invite_expired":
      return { title: "Convite expirado", body: `O convite de partida para ${actor} expirou.`, tone: "invite" };
    case "opponent_moved":
      return {
        title: "Lance do adversário",
        body: san ? `${actor} jogou ${san}. É a sua vez.` : `${actor} fez um lance. É a sua vez.`,
        tone: "game",
      };
    case "opponent_left":
      return { title: "Adversário abandonou", body: `${actor} abandonou a partida.`, tone: "result" };
    case "game_finished":
      return {
        title: "Partida encerrada",
        body: `${actor} encerrou a partida (${terminationLabel(termination)}).`,
        tone: "result",
      };
    case "game_cancelled": {
      const reason = typeof meta.reason === "string" ? meta.reason : null;
      return {
        title: reason === "expired" ? "Convite expirado" : "Convite cancelado",
        body: reason === "expired"
          ? `O convite de partida com ${actor} expirou.`
          : `${actor} cancelou o convite de partida.`,
        tone: "invite",
      };
    }
    case "dm_message": {
      const preview = typeof meta.preview === "string" ? meta.preview : "";
      return {
        title: `Mensagem de ${actor}`,
        body: preview ? `${actor}: ${preview}` : `${actor} enviou uma mensagem direta.`,
        tone: "chat",
      };
    }
    case "mention_received": {
      const preview = typeof meta.preview === "string" ? meta.preview : "";
      return {
        title: `${actor} mencionou você`,
        body: preview ? `${actor} no chat global: ${preview}` : `${actor} mencionou você no chat global.`,
        tone: "chat",
      };
    }
    default:
      return { title: "Notificação", body: `${actor}`, tone: "game" };
  }
}

/** Where clicking a notification should take the user. */
export type NotificationTarget =
  | { kind: "game"; gameId: string }
  | { kind: "social"; inviteId?: string }
  | { kind: "dm"; peerId: string | null }
  | { kind: "global-chat" }
  | { kind: "none" };

export function notificationTarget(notification: OnlineNotification): NotificationTarget {
  switch (notification.kind) {
    case "dm_message":
    case "mention_received": {
      const meta = notification.metadata ?? {};
      if (notification.kind === "dm_message") {
        return { kind: "dm", peerId: notification.actor?.id ?? null };
      }
      const peer = typeof meta.peerId === "string" ? meta.peerId : null;
      return notification.conversationId ? { kind: "global-chat" } : { kind: "dm", peerId: peer };
    }
    case "opponent_moved":
    case "opponent_left":
    case "game_finished":
    case "invite_accepted":
      return notification.gameId ? { kind: "game", gameId: notification.gameId } : { kind: "none" };
    case "invite_received":
    case "invite_declined":
    case "invite_expired":
    case "game_cancelled":
      return { kind: "social", inviteId: notification.inviteId ?? undefined };
    case "friend_request_received":
    case "friend_request_accepted":
      return { kind: "social" };
    default:
      return { kind: "none" };
  }
}

export function inviteIsLive(invite: GameInviteEntry, nowMs: number): boolean {
  const expiry = Date.parse(invite.expiresAt);
  return Number.isNaN(expiry) || expiry > nowMs;
}

export function liveGameStatusLabel(game: LiveGameSummary): string {
  if (game.status === "waiting") {
    return game.opponent ? "Aguardando início" : "Aguardando adversário";
  }
  if (game.status !== "active") return "Encerrada";
  return game.turn === game.myColor ? "Sua vez" : "Vez do adversário";
}

export function describeLastMove(game: LiveGameSummary, userId: string): string | null {
  if (!game.lastMove) return null;
  const mine = game.lastMove.actorId === userId;
  const number = Math.ceil(game.lastMove.ply / 2);
  const prefix = game.lastMove.ply % 2 === 1 ? `${number}.` : `${number}...`;
  return `${prefix} ${game.lastMove.san} · ${mine ? "seu lance" : "adversário"}`;
}
