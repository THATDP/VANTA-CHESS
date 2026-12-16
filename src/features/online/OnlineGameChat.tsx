"use client";

import { useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import type { OnlineProfile } from "@/online/types";
import { ChatPanel } from "./chat/ChatPanel";

/**
 * Per-game chat: participants only, separate Realtime channel from the move
 * sync, bounded panel so the board is never pushed or resized.
 */
export function OnlineGameChat({
  gameId,
  profile,
  opponentName,
  statusLabel,
}: {
  gameId: string;
  profile: OnlineProfile;
  opponentName: string | null;
  statusLabel: "waiting" | "active" | "finished" | "cancelled";
}) {
  const [open, setOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const shellRef = useRef<HTMLDivElement>(null);

  const unavailable = statusLabel === "waiting" || statusLabel === "cancelled";
  // Unread only counts while the panel is collapsed; opening clears it in the
  // same event as the toggle instead of an effect.
  const toggle = () => {
    setOpen((value) => {
      if (!value) setUnread(0);
      return !value;
    });
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="game-chat-toggle-row">
        <button
          type="button"
          className="game-chat-toggle"
          aria-expanded={open}
          aria-controls="online-game-chat-panel"
          onClick={toggle}
        >
          <Icon name="chat" size={16} />
          Chat da partida
          {!open && unread > 0 && <span className="chat-unread-pill">{unread > 99 ? "99+" : unread}</span>}
        </button>
        <span className="text-[0.6875rem] text-faint">
          {unavailable ? (statusLabel === "waiting" ? "Disponível quando o adversário entrar" : "Partida encerrada") : opponentName ? `Só você e ${opponentName}` : "Somente participantes"}
        </span>
      </div>
      {open && (
        <div ref={shellRef} id="online-game-chat-panel" className="game-chat-shell" data-open="true">
          <ChatPanel
            profile={profile}
            target={{ kind: "game", gameId }}
            title="Chat da partida"
            subtitle={unavailable ? undefined : opponentName ? `Participantes: você e ${opponentName}` : "Somente participantes"}
            compact
            disabledReason={unavailable ? (statusLabel === "waiting" ? "O chat fica disponível quando a partida começar." : "Esta partida foi encerrada antes de começar.") : null}
            placeholder="Mensagem para o adversário…"
            onController={(controller) => {
              if (!open) setUnread(controller.unread);
            }}
          />
        </div>
      )}
    </div>
  );
}
