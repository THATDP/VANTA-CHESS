"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { Icon, LogoMark } from "@/components/ui/Icon";
import { loadProfile, onlineAction } from "@/online/client";
import { ensureHubStarted, refreshHub, refreshMyGames } from "@/online/hub";
import { supabase } from "@/online/supabase";
import type { OnlineGame, OnlineProfile } from "@/online/types";
import { OnlineAuthPanel } from "./OnlineAuthPanel";
import { OnlineGameView } from "./OnlineGameView";
import { OnlineLobby } from "./OnlineLobby";

function initialQueryValue(name: string): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get(name);
}

export function OnlineView() {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<OnlineProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [gameId, setGameId] = useState<string | null>(() => initialQueryValue("game"));
  const [inviteCode, setInviteCode] = useState<string | null>(() => initialQueryValue("invite")?.toUpperCase() ?? null);
  const [joiningInvite, setJoiningInvite] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [socialFocus, setSocialFocus] = useState<"friends" | "invites" | undefined>(() => {
    const panel = initialQueryValue("panel");
    return panel === "friends" || panel === "invites" ? panel : undefined;
  });
  const inviteAttempted = useRef(false);

  useEffect(() => {
    let mounted = true;
    const setCurrentProfile = async (next: Session | null) => {
      if (!mounted) return;
      setSession(next);
      setProfileError(null);
      if (!next?.user) {
        setProfile(null);
        setAuthLoading(false);
        return;
      }
      setAuthLoading(true);
      try {
        const current = await loadProfile();
        if (mounted) setProfile(current);
      } catch (cause) {
        if (mounted) {
          setProfile(null);
          setProfileError(cause instanceof Error ? cause.message : "Não foi possível carregar seu perfil online.");
        }
      } finally {
        if (mounted) setAuthLoading(false);
      }
    };

    void supabase.auth.getSession().then(({ data, error }) => {
      if (error) {
        if (mounted) {
          setProfileError(error.message);
          setAuthLoading(false);
        }
        return;
      }
      void setCurrentProfile(data.session);
    });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      // Keep function calls outside the auth callback to avoid holding the auth lock.
      window.setTimeout(() => void setCurrentProfile(nextSession), 0);
    });
    return () => {
      mounted = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const openGame = useCallback((id: string) => {
    setGameId(id);
    setInviteCode(null);
    setInviteError(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("invite");
    url.searchParams.delete("panel");
    url.searchParams.set("game", id);
    window.history.replaceState({}, "", url.toString());
  }, []);

  useEffect(() => {
    ensureHubStarted();
    const onOpenGame = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (typeof id === "string" && id) openGame(id);
    };
    const onOpenSocial = (event: Event) => {
      const panel = (event as CustomEvent<string>).detail;
      if (panel === "friends" || panel === "invites") setSocialFocus(panel);
    };
    window.addEventListener("vanta:open-game", onOpenGame);
    window.addEventListener("vanta:open-social", onOpenSocial);
    return () => {
      window.removeEventListener("vanta:open-game", onOpenGame);
      window.removeEventListener("vanta:open-social", onOpenSocial);
    };
  }, [openGame]);

  const exitGame = useCallback(() => {
    setGameId(null);
    const url = new URL(window.location.href);
    url.searchParams.delete("game");
    url.searchParams.delete("invite");
    url.searchParams.delete("panel");
    window.history.replaceState({}, "", url.toString());
    refreshHub({ social: false, notifications: true, games: true });
    void refreshMyGames();
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setProfile(null);
    setGameId(null);
    setInviteCode(null);
    setInviteError(null);
    inviteAttempted.current = false;
    const url = new URL(window.location.href);
    url.searchParams.delete("game");
    url.searchParams.delete("invite");
    window.history.replaceState({}, "", url.toString());
  }, []);

  useEffect(() => {
    if (!session?.user || !profile || !inviteCode || gameId || inviteAttempted.current) return;
    inviteAttempted.current = true;
    setJoiningInvite(true);
    setInviteError(null);
    void onlineAction<{ game: OnlineGame }>("join_invite", { code: inviteCode })
      .then(({ game }) => openGame(game.id))
      .catch((cause: unknown) => setInviteError(cause instanceof Error ? cause.message : "Não foi possível entrar pelo convite."))
      .finally(() => setJoiningInvite(false));
  }, [gameId, inviteCode, openGame, profile, session]);

  if (authLoading && !profileError) {
    return (
      <div className="grid min-h-[70dvh] place-items-center text-ink">
        <div className="flex flex-col items-center gap-4"><LogoMark size={38} /><span className="spinner" /><span className="text-sm text-faint">Verificando sessão online…</span></div>
      </div>
    );
  }

  if (!session?.user) return <OnlineAuthPanel />;

  if (profileError || !profile) {
    return (
      <div className="page online-page">
        <p className="eyebrow">VANTA CHESS · ONLINE</p>
        <h1 className="display mt-2 text-3xl">Perfil indisponível</h1>
        <p className="mt-3 max-w-lg text-sm leading-relaxed text-dim">{profileError ?? "A sessão está ativa, mas o perfil online não foi carregado."}</p>
        <div className="mt-5 flex gap-2">
          <button type="button" className="btn btn-outline" onClick={() => { setProfileError(null); setAuthLoading(true); void loadProfile().then(setProfile).catch((cause: unknown) => setProfileError(cause instanceof Error ? cause.message : "Falha ao carregar perfil.")).finally(() => setAuthLoading(false)); }}>
            <Icon name="refresh" size={16} /> Tentar novamente
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => void signOut()}>Sair</button>
        </div>
      </div>
    );
  }

  if (joiningInvite) {
    return <div className="grid min-h-[60dvh] place-items-center"><div className="flex items-center gap-3 text-sm text-dim"><span className="spinner" /> Entrando na sala do convite…</div></div>;
  }

  return (
    <>
      {inviteError && !gameId && (
        <div className="mx-auto mt-4 max-w-4xl px-4">
          <div className="flex items-start justify-between gap-3 rounded-xl border border-danger/40 bg-danger/10 px-4 py-3 text-sm" role="alert">
            <span>{inviteError}</span>
            <button type="button" className="btn btn-ghost btn-sm -mt-1" onClick={() => {
              setInviteError(null);
              setInviteCode(null);
              const url = new URL(window.location.href);
              url.searchParams.delete("invite");
              window.history.replaceState({}, "", url.toString());
            }}>Fechar</button>
          </div>
        </div>
      )}
      {gameId ? (
        <OnlineGameView key={gameId} gameId={gameId} userId={profile.id} profile={profile} onExit={exitGame} />
      ) : (
        <OnlineLobby
          key={profile.id}
          profile={profile}
          onProfileChanged={setProfile}
          onSignOut={() => void signOut()}
          onOpenGame={openGame}
          focus={socialFocus}
        />
      )}
    </>
  );
}
