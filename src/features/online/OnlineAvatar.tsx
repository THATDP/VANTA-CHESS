"use client";

export function OnlineAvatar({
  name,
  avatarUrl,
  size = "md",
  presence,
}: {
  name: string;
  avatarUrl: string | null;
  size?: "sm" | "md";
  presence?: "online" | "away" | "offline" | null;
}) {
  const initial = (name.trim().slice(0, 1) || "?").toUpperCase();
  return (
    <span
      className={`online-avatar${size === "sm" ? " online-avatar-sm" : ""}`}
      aria-hidden="true"
    >
      {avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={avatarUrl} alt="" referrerPolicy="no-referrer" />
      ) : initial}
      {presence && (
        <span
          className={`online-presence-dot is-${presence}`}
          title={presence === "online" ? "Online" : presence === "away" ? "Ausente" : "Offline"}
        />
      )}
    </span>
  );
}
