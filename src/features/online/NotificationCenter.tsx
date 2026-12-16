"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import {
  browserNotifyEnabled,
  browserNotifyPermission,
  markAllNotificationsRead,
  markNotificationRead,
  openOnlineDm,
  openOnlineGame,
  openOnlineGlobalChat,
  openOnlineSocial,
  refreshNotifications,
  requestBrowserNotifyPermission,
  setBrowserNotifyEnabled,
  useHub,
} from "@/online/hub";
import {
  groupNotificationsByDay,
  notificationCopy,
  notificationTarget,
  relativeTime,
} from "@/online/presentation";
import type { NotificationKind, OnlineNotification } from "@/online/types";

const ICONS: Record<NotificationKind, IconName> = {
  friend_request_received: "userPlus",
  friend_request_accepted: "users",
  invite_received: "mail",
  invite_accepted: "check",
  invite_declined: "close",
  invite_expired: "pause",
  opponent_moved: "play",
  opponent_left: "flag",
  game_finished: "flag",
  game_cancelled: "close",
  dm_message: "chat",
  mention_received: "chat",
};

export function NotificationBell({
  variant = "topbar",
  onOpenChange,
  showLabel = true,
}: {
  variant?: "topbar" | "rail";
  onOpenChange?: (open: boolean) => void;
  /** Rail only: mirrors the rail expanded state so the text label collapses with it. */
  showLabel?: boolean;
}) {
  const hub = useHub();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const signedIn = hub.status !== "signed-out";

  useEffect(() => {
    onOpenChange?.(open);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && containerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!signedIn) return null;

  const badge = hub.unread > 99 ? "99+" : hub.unread > 0 ? String(hub.unread) : null;
  const label = badge ? `Notificações (${hub.unread} não lidas)` : "Notificações";

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) void refreshNotifications();
  };

  return (
    <div ref={containerRef} className={variant === "topbar" ? "relative" : undefined}>
      {variant === "topbar" ? (
        <button
          ref={buttonRef}
          type="button"
          className="bell-button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={label}
          onClick={toggle}
        >
          <Icon name="bell" size={19} />
          {badge && <span className="bell-badge" aria-hidden="true">{badge}</span>}
        </button>
      ) : (
        <button
          ref={buttonRef}
          type="button"
          className="rail-item"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={label}
          onClick={toggle}
        >
          <span className="relative inline-flex">
            <Icon name="bell" />
            {badge && <span className="bell-badge !-right-2 !-top-1.5" aria-hidden="true">{badge}</span>}
          </span>
          {showLabel && <span>Notificações</span>}
        </button>
      )}
      {open && (
        <NotificationPanel
          variant={variant}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function NotificationPanel({
  variant,
  onClose,
}: {
  variant: "topbar" | "rail";
  onClose: () => void;
}) {
  const hub = useHub();
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [browserPermission, setBrowserPermission] = useState(() => browserNotifyPermission());
  const [browserEnabled, setBrowserEnabled] = useState(() => browserNotifyEnabled());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const groups = groupNotificationsByDay(hub.notifications, now);

  const onSelect = useCallback((notification: OnlineNotification) => {
    void markNotificationRead(notification.id);
    const target = notificationTarget(notification);
    onClose();
    if (target.kind === "game") openOnlineGame(target.gameId, router.push);
    else if (target.kind === "social") openOnlineSocial("invites", router.push);
    else if (target.kind === "dm") openOnlineDm(target.peerId, router.push);
    else if (target.kind === "global-chat") openOnlineGlobalChat(router.push);
  }, [onClose, router]);

  const enableBrowser = async () => {
    const permission = await requestBrowserNotifyPermission();
    setBrowserPermission(permission);
    setBrowserEnabled(permission === "granted" && browserNotifyEnabled());
  };

  const toggleBrowser = () => {
    const next = !browserEnabled;
    setBrowserNotifyEnabled(next);
    setBrowserEnabled(next && browserNotifyPermission() === "granted");
  };

  return (
    <div
      className={`notification-panel${variant === "rail" ? " notification-panel-rail" : ""}`}
      role="dialog"
      aria-label="Central de notificações"
    >
      <div className="notification-panel-head">
        <div className="min-w-0">
          <p className="eyebrow">Central</p>
          <h2 className="display text-xl leading-tight">Notificações</h2>
        </div>
        <div className="flex items-center gap-1">
          {hub.unread > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void markAllNotificationsRead()}
            >
              <Icon name="check" size={15} /> Marcar todas
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onClose} aria-label="Fechar notificações">
            <Icon name="close" size={17} />
          </button>
        </div>
      </div>

      <div className="notification-list">
        {hub.notificationsLoading && hub.notifications.length === 0 ? (
          <div className="notification-empty">
            <span className="spinner" />
            Carregando notificações…
          </div>
        ) : hub.notifications.length === 0 ? (
          <div className="notification-empty">
            <Icon name="bell" size={22} />
            <p>Nenhuma notificação ainda.</p>
            <p>Pedidos de amizade, convites e lances do adversário aparecerão aqui.</p>
          </div>
        ) : (
          groups.map((group) => (
            <div key={group.label}>
              <div className="notification-day">{group.label}</div>
              {group.items.map((notification) => {
                const copy = notificationCopy(notification);
                return (
                  <button
                    key={notification.id}
                    type="button"
                    className="notification-item"
                    data-unread={notification.readAt === null}
                    data-tone={copy.tone}
                    onClick={() => onSelect(notification)}
                  >
                    <span className="notification-icon" aria-hidden="true">
                      <Icon name={ICONS[notification.kind]} size={16} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="notification-title block">{copy.title}</span>
                      <span className="notification-body block">{copy.body}</span>
                      <span className="notification-time block">{relativeTime(notification.createdAt, now)}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </div>

      <div className="flex flex-col gap-1.5 border-t border-line px-3.5 py-2.5 text-xs text-faint">
        {browserPermission === "unsupported" ? (
          <span>Notificações do navegador não são suportadas neste ambiente.</span>
        ) : browserPermission === "denied" ? (
          <span>Notificações do navegador estão bloqueadas nas configurações do site.</span>
        ) : browserPermission === "granted" ? (
          <label className="flex items-center justify-between gap-2 text-dim">
            <span>Notificações do navegador quando a aba está em segundo plano</span>
            <button
              type="button"
              role="switch"
              aria-checked={browserEnabled}
              aria-label="Notificações do navegador"
              className="switch"
              onClick={toggleBrowser}
            />
          </label>
        ) : (
          <button type="button" className="btn btn-outline btn-sm self-start" onClick={() => void enableBrowser()}>
            <Icon name="bell" size={14} /> Ativar notificações do navegador
          </button>
        )}
        <span className="leading-relaxed">Avisos do navegador só aparecem com o site aberto; não há envio em segundo plano.</span>
      </div>
    </div>
  );
}

/** Small transient banner shown by AppShell when a realtime notification arrives. */
export function OnlineBanner({
  notification,
  onDismiss,
}: {
  notification: OnlineNotification;
  onDismiss: () => void;
}) {
  const router = useRouter();
  const copy = notificationCopy(notification);
  const target = notificationTarget(notification);
  const open = () => {
    onDismiss();
    if (target.kind === "game") openOnlineGame(target.gameId, router.push);
    else if (target.kind === "social") openOnlineSocial("invites", router.push);
    else if (target.kind === "dm") openOnlineDm(target.peerId, router.push);
    else if (target.kind === "global-chat") openOnlineGlobalChat(router.push);
  };
  return (
    <div className="online-banner" role="status">
      <span className="notification-icon" aria-hidden="true">
        <Icon name={ICONS[notification.kind]} size={16} />
      </span>
      <button type="button" className="min-w-0 flex-1 text-left" onClick={open}>
        <span className="block font-semibold">{copy.title}</span>
        <span className="block text-xs text-dim">{copy.body}</span>
      </button>
      <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={onDismiss} aria-label="Dispensar aviso">
        <Icon name="close" size={15} />
      </button>
    </div>
  );
}
