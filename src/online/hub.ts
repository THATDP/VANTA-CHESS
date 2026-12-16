"use client";

import { useSyncExternalStore } from "react";
import {
  loadMyGames,
  loadNotifications,
  loadSocialState,
  markNotificationsRead,
  onlineAction,
} from "./client";
import { publicAssetPath } from "@/utils/publicPath";
import { supabase } from "./supabase";
import type {
  LiveGameSummary,
  OnlineNotification,
  PresenceStatus,
  SocialState,
} from "./types";

export const BROWSER_NOTIFY_KEY = "vanta.online.browser-notify.v1";

export interface HubSnapshot {
  status: "signed-out" | "connecting" | "ready" | "error";
  userId: string | null;
  social: SocialState | null;
  notifications: OnlineNotification[];
  unread: number;
  myGames: LiveGameSummary[];
  myGamesAt: number;
  socialLoading: boolean;
  notificationsLoading: boolean;
  myGamesLoading: boolean;
  error: string | null;
}

const INITIAL: HubSnapshot = {
  status: "signed-out",
  userId: null,
  social: null,
  notifications: [],
  unread: 0,
  myGames: [],
  myGamesAt: 0,
  socialLoading: true,
  notificationsLoading: true,
  myGamesLoading: true,
  error: null,
};

let snapshot: HubSnapshot = INITIAL;
const listeners = new Set<() => void>();
let started = false;
let channel: ReturnType<typeof supabase.channel> | null = null;
let subscribedUserId: string | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let initializedFor: string | null = null;
let liveToast: ((notification: OnlineNotification) => void) | null = null;

function emit(next: Partial<HubSnapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

export function subscribeHub(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getHubSnapshot(): HubSnapshot {
  return snapshot;
}

export function useHub(): HubSnapshot {
  return useSyncExternalStore(subscribeHub, getHubSnapshot, () => INITIAL);
}

/** AppShell registers a UI callback (toast + optional browser notification). */
export function setNotificationPresenter(presenter: ((notification: OnlineNotification) => void) | null) {
  liveToast = presenter;
}

export function browserNotifyEnabled(): boolean {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return false;
  return localStorage.getItem(BROWSER_NOTIFY_KEY) === "1";
}

export function setBrowserNotifyEnabled(enabled: boolean) {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  if (enabled) localStorage.setItem(BROWSER_NOTIFY_KEY, "1");
  else localStorage.removeItem(BROWSER_NOTIFY_KEY);
}

export function browserNotifyPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  return Notification.permission;
}

/**
 * Asks the browser for notification permission. Must only be called from an
 * explicit user gesture (button click) — never on load.
 */
export async function requestBrowserNotifyPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || typeof Notification === "undefined") return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    const result = await Notification.requestPermission();
    if (result === "granted") setBrowserNotifyEnabled(true);
    return result;
  } catch {
    return Notification.permission;
  }
}

function notifyBrowser(notification: OnlineNotification, title: string, body: string) {
  if (typeof window === "undefined" || typeof Notification === "undefined") return;
  if (Notification.permission !== "granted" || !browserNotifyEnabled()) return;
  if (!document.hidden) return;
  try {
    const native = new Notification(title, { body, tag: notification.id });
    native.onclick = () => {
      window.focus();
      if (notification.gameId) openOnlineGame(notification.gameId);
    };
  } catch {
    /* Browser notifications are an optional enhancement; never fatal. */
  }
}

export type Navigate = (href: string) => void;

/**
 * Navigate to a game from anywhere in the app, reusing OnlineView's URL state.
 * Inside /online the open game is swapped in place; from other pages the
 * caller-provided Next router performs the client-side navigation.
 */
export function openOnlineGame(gameId: string, navigate?: Navigate) {
  if (typeof window === "undefined") return;
  if (window.location.pathname.includes("/online")) {
    window.dispatchEvent(new CustomEvent("vanta:open-game", { detail: gameId }));
    return;
  }
  const href = `/online/?game=${encodeURIComponent(gameId)}`;
  if (navigate) navigate(href);
  else window.location.assign(publicAssetPath(href));
}

/** Opens the DMs section focused on a specific friend from anywhere in the app. */
export function openOnlineDm(peerId: string | null | undefined, navigate?: Navigate) {
  if (typeof window === "undefined" || !peerId) return;
  if (window.location.pathname.includes("/online")) {
    window.dispatchEvent(new CustomEvent("vanta:open-dm", { detail: peerId }));
    return;
  }
  const href = `/online/?dm=${encodeURIComponent(peerId)}`;
  if (navigate) navigate(href);
  else window.location.assign(publicAssetPath(href));
}

/** Opens the Online area scrolled to the global chat. */
export function openOnlineGlobalChat(navigate?: Navigate) {
  if (typeof window === "undefined") return;
  if (window.location.pathname.includes("/online")) {
    window.dispatchEvent(new CustomEvent("vanta:open-chat"));
    return;
  }
  const href = "/online/?panel=chat";
  if (navigate) navigate(href);
  else window.location.assign(publicAssetPath(href));
}

export function openOnlineSocial(panel?: "friends" | "invites", navigate?: Navigate) {
  if (typeof window === "undefined") return;
  if (window.location.pathname.includes("/online")) {
    window.dispatchEvent(new CustomEvent("vanta:open-social", { detail: panel ?? "friends" }));
    return;
  }
  const href = `/online/?panel=${panel ?? "friends"}`;
  if (navigate) navigate(href);
  else window.location.assign(publicAssetPath(href));
}

export async function refreshSocial(): Promise<void> {
  if (!snapshot.userId) return;
  if (!snapshot.social) emit({ socialLoading: true });
  try {
    const social = await loadSocialState();
    emit({ social, socialLoading: false, error: null });
  } catch (cause) {
    emit({
      socialLoading: false,
      error: cause instanceof Error ? cause.message : "Não foi possível carregar seus amigos.",
    });
  }
}

export async function refreshNotifications(): Promise<void> {
  if (!snapshot.userId) return;
  if (snapshot.notifications.length === 0) emit({ notificationsLoading: true });
  try {
    const list = await loadNotifications(50);
    emit({
      notifications: list.notifications,
      unread: list.unread,
      notificationsLoading: false,
    });
  } catch {
    emit({ notificationsLoading: false });
  }
}

export async function refreshMyGames(): Promise<void> {
  if (!snapshot.userId) return;
  if (snapshot.myGames.length === 0) emit({ myGamesLoading: true });
  try {
    const result = await loadMyGames();
    emit({ myGames: result.live, myGamesAt: Date.now(), myGamesLoading: false });
  } catch {
    emit({ myGamesLoading: false });
  }
}

/** Debounced refresh of every hub slice; realtime events coalesce here. */
export function refreshHub(slices: { social?: boolean; notifications?: boolean; games?: boolean } = {}) {
  if (!snapshot.userId) return;
  const wants = {
    social: slices.social ?? true,
    notifications: slices.notifications ?? true,
    games: slices.games ?? true,
  };
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    if (wants.social) void refreshSocial();
    if (wants.notifications) void refreshNotifications();
    if (wants.games) void refreshMyGames();
  }, 250);
}

export async function markNotificationRead(id: string): Promise<void> {
  if (!snapshot.userId) return;
  const target = snapshot.notifications.find((item) => item.id === id);
  if (!target || target.readAt) return;
  const now = new Date().toISOString();
  emit({
    notifications: snapshot.notifications.map((item) => (item.id === id ? { ...item, readAt: now } : item)),
    unread: Math.max(0, snapshot.unread - 1),
  });
  try {
    const result = await markNotificationsRead({ ids: [id] });
    emit({ unread: result.unread });
  } catch {
    void refreshNotifications();
  }
}

export async function markAllNotificationsRead(): Promise<void> {
  if (!snapshot.userId || snapshot.unread === 0) return;
  const now = new Date().toISOString();
  emit({
    notifications: snapshot.notifications.map((item) => (item.readAt ? item : { ...item, readAt: now })),
    unread: 0,
  });
  try {
    await markNotificationsRead({ all: true });
  } finally {
    void refreshNotifications();
  }
}

export async function markGameNotificationsRead(gameId: string): Promise<void> {
  if (!snapshot.userId) return;
  const unread = snapshot.notifications.filter((item) => item.gameId === gameId && !item.readAt);
  if (unread.length === 0) return;
  const ids = new Set(unread.map((item) => item.id));
  const now = new Date().toISOString();
  emit({
    notifications: snapshot.notifications.map((item) => (ids.has(item.id) ? { ...item, readAt: now } : item)),
    unread: Math.max(0, snapshot.unread - unread.length),
  });
  try {
    const result = await markNotificationsRead({ ids: [...ids] });
    emit({ unread: result.unread });
  } catch {
    void refreshNotifications();
  }
}

export function setPresenceFromEvent(userId: string, lastSeenAt: string, away: boolean) {
  if (!snapshot.social) return;
  const seenAt = Date.parse(lastSeenAt);
  const status: PresenceStatus = !seenAt || Date.now() - seenAt > 45_000
    ? "offline"
    : away ? "away" : "online";
  const friends = snapshot.social.friends.map((friend) =>
    friend.profile.id === userId ? { ...friend, presence: status } : friend,
  );
  emit({ social: { ...snapshot.social, friends } });
}

function teardownChannel() {
  if (channel) {
    void supabase.removeChannel(channel);
    channel = null;
  }
  subscribedUserId = null;
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (refreshTimer) {
    clearTimeout(refreshTimer);
    refreshTimer = null;
  }
}

function setupChannel(userId: string) {
  if (channel && subscribedUserId === userId) return;
  teardownChannel();
  subscribedUserId = userId;
  const gameFilterByWhite = `white_player_id=eq.${userId}`;
  const gameFilterByBlack = `black_player_id=eq.${userId}`;
  channel = supabase
    .channel(`vanta-hub-${userId}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
      (payload) => handleIncomingNotification(payload.new as Partial<OnlineNotification>),
    )
    .on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "notifications", filter: `user_id=eq.${userId}` },
      () => refreshHub({ social: false, notifications: true, games: false }),
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "friendships" },
      () => refreshHub({ social: true, notifications: false, games: false }),
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "friend_requests" },
      () => refreshHub({ social: true, notifications: false, games: false }),
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "game_invites" },
      () => refreshHub({ social: true, notifications: true, games: true }),
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "user_presence" },
      (payload) => {
        const row = (payload.new ?? {}) as { user_id?: string; last_seen_at?: string; away?: boolean };
        if (row.user_id && row.last_seen_at) setPresenceFromEvent(row.user_id, row.last_seen_at, row.away === true);
      },
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "games", filter: gameFilterByWhite },
      () => refreshHub({ social: false, notifications: false, games: true }),
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "games", filter: gameFilterByBlack },
      () => refreshHub({ social: false, notifications: false, games: true }),
    )
    .subscribe();
  pollTimer = setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    void refreshNotifications();
    void refreshMyGames();
    void refreshSocial();
  }, 60_000);
}

const presentedNotificationIds = new Set<string>();

function handleIncomingNotification(raw: Partial<OnlineNotification>) {
  if (!raw || typeof raw.id !== "string" || typeof raw.kind !== "string") return;
  const incoming = raw as OnlineNotification;
  const known = snapshot.notifications.some((item) => item.id === incoming.id);
  if (!known) {
    // The realtime row is partial (no actor profile or derived ids); insert it
    // so the badge updates immediately, then present the authoritative copy
    // from the refreshed list exactly once.
    emit({
      notifications: [incoming, ...snapshot.notifications].slice(0, 50),
      unread: snapshot.unread + (incoming.readAt ? 0 : 1),
    });
  }
  void refreshNotifications().then(() => {
    if (presentedNotificationIds.has(incoming.id)) return;
    const authoritative = snapshot.notifications.find((item) => item.id === incoming.id);
    if (!authoritative) return;
    presentedNotificationIds.add(incoming.id);
    while (presentedNotificationIds.size > 200) {
      const oldest = presentedNotificationIds.values().next().value;
      if (oldest === undefined) break;
      presentedNotificationIds.delete(oldest);
    }
    liveToast?.(authoritative);
  });
}

async function handleSession(userId: string | null) {
  if (userId === initializedFor && (userId === null || snapshot.status !== "signed-out")) return;
  initializedFor = userId;
  if (!userId) {
    teardownChannel();
    emit({ ...INITIAL });
    return;
  }
  emit({
    status: "connecting",
    userId,
    social: null,
    notifications: [],
    unread: 0,
    myGames: [],
    myGamesAt: 0,
    socialLoading: true,
    notificationsLoading: true,
    myGamesLoading: true,
    error: null,
  });
  setupChannel(userId);
  await Promise.all([refreshSocial(), refreshNotifications(), refreshMyGames()]);
  emit({ status: "ready" });
  // A friend request/notification may have arrived between sign-in and the
  // realtime subscription acknowledgement; re-read once after subscribing.
  void refreshHub();
}

/** Starts session tracking and realtime once per page; safe to call repeatedly. */
export function ensureHubStarted(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  void supabase.auth.getSession().then(({ data }) => {
    void handleSession(data.session?.user?.id ?? null);
  });
  supabase.auth.onAuthStateChange((_event, session) => {
    window.setTimeout(() => void handleSession(session?.user?.id ?? null), 0);
  });
  const onVisible = () => {
    if (document.hidden) {
      if (snapshot.userId) {
        void onlineAction("ping_presence", { away: true }).catch(() => undefined);
      }
      return;
    }
    if (snapshot.userId) {
      void onlineAction("ping_presence", { away: false }).catch(() => undefined);
      refreshHub();
    }
  };
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", () => refreshHub());
  const ping = setInterval(() => {
    if (!snapshot.userId || document.hidden) return;
    void onlineAction("ping_presence", { away: false }).catch(() => undefined);
  }, 45_000);
  window.addEventListener("beforeunload", () => {
    clearInterval(ping);
  });
}

export function presentBrowserNotification(notification: OnlineNotification, title: string, body: string) {
  notifyBrowser(notification, title, body);
}

/** Test seam: reset module state between unit tests. */
export function __resetHubForTests() {
  teardownChannel();
  started = false;
  initializedFor = null;
  liveToast = null;
  presentedNotificationIds.clear();
  snapshot = INITIAL;
  for (const listener of listeners) listener();
}
