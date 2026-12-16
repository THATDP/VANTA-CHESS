"use client";

import { useCallback, useRef, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { Modal } from "@/components/ui/controls";
import { OnlineAvatar } from "./OnlineAvatar";
import { ChatPanel } from "./chat/ChatPanel";
import { loadChatBlocks, setChatBlock, type ChatBlockEntry } from "@/online/chat";
import type { OnlineProfile, SocialProfile } from "@/online/types";

export function OnlineGlobalChat({
  profile,
  onOpenProfile,
}: {
  profile: OnlineProfile;
  onOpenProfile?: (profile: SocialProfile) => void;
}) {
  const sectionRef = useRef<HTMLElement>(null);
  const [blocks, setBlocks] = useState<ChatBlockEntry[] | null>(null);
  const [blocksOpen, setBlocksOpen] = useState(false);
  const [blocksBusy, setBlocksBusy] = useState<string | null>(null);
  const [blocksError, setBlocksError] = useState<string | null>(null);

  const openBlocks = useCallback(async () => {
    setBlocksOpen(true);
    setBlocksError(null);
    try {
      setBlocks(await loadChatBlocks());
    } catch (cause) {
      setBlocksError(cause instanceof Error ? cause.message : "Não foi possível carregar seus bloqueios.");
    }
  }, []);

  const unblock = useCallback(async (userId: string) => {
    setBlocksBusy(userId);
    setBlocksError(null);
    try {
      await setChatBlock(userId, false);
      setBlocks((previous) => (previous ?? []).filter((entry) => entry.profile.id !== userId));
    } catch (cause) {
      setBlocksError(cause instanceof Error ? cause.message : "Não foi possível desbloquear.");
    } finally {
      setBlocksBusy(null);
    }
  }, []);

  return (
    <section
      ref={sectionRef}
      id="online-chat"
      className="rounded-2xl border border-line bg-raised p-4 sm:p-5"
      aria-labelledby="online-chat-title"
    >
      <div className="mb-3 flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Comunidade</p>
          <h2 id="online-chat-title" className="display mt-1 text-[1.8rem] leading-tight">Chat global</h2>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void openBlocks()}>
            <Icon name="close" size={14} /> Bloqueados
          </button>
          <Icon name="chat" size={22} className="mt-1 text-accent" />
        </div>
      </div>
      <p className="mb-3 text-xs leading-relaxed text-faint">
        Sala pública para todos os jogadores online. Mensagens ficam salvas no histórico; cada pessoa só pode apagar as próprias.
      </p>
      <div className="chat-shell chat-shell-desktop global-chat-shell">
        <ChatPanel
          profile={profile}
          target={{ kind: "global" }}
          title="Chat global"
          subtitle="Visível para todos os jogadores"
          onOpenProfile={onOpenProfile}
          className="min-h-0 flex-1"
        />
      </div>

      <Modal
        open={blocksOpen}
        onClose={() => setBlocksOpen(false)}
        title="Jogadores bloqueados"
      >
        {blocksError && <p className="mb-2 text-xs text-danger" role="alert">{blocksError}</p>}
        {!blocks ? (
          <p className="flex items-center gap-2 text-sm text-faint"><span className="spinner" /> Carregando…</p>
        ) : blocks.length === 0 ? (
          <p className="text-sm text-faint">Você não bloqueou ninguém.</p>
        ) : (
          <div className="divide-y divide-line">
            {blocks.map((entry) => (
              <div key={entry.profile.id} className="flex items-center gap-3 py-2.5">
                <OnlineAvatar size="sm" name={entry.profile.displayName} avatarUrl={entry.profile.avatarUrl} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{entry.profile.displayName}</p>
                  <p className="truncate text-xs text-faint">{entry.profile.username ? `@${entry.profile.username}` : "Jogador"}</p>
                </div>
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  disabled={blocksBusy === entry.profile.id}
                  onClick={() => void unblock(entry.profile.id)}
                >
                  {blocksBusy === entry.profile.id ? <span className="spinner" /> : null} Desbloquear
                </button>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </section>
  );
}
