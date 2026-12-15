"use client";

import { FormEvent, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { convertGuest, loadProfile, setOnlineSession, updateProfile } from "@/online/client";
import type { OnlineProfile } from "@/online/types";
import { displayNameError, passwordError, usernameError } from "@/online/username";

export function OnlineProfileCard({
  profile,
  onProfileChanged,
  onSignOut,
}: {
  profile: OnlineProfile;
  onProfileChanged: (profile: OnlineProfile) => void;
  onSignOut: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [converting, setConverting] = useState(false);
  const [displayName, setDisplayName] = useState(profile.display_name);
  const [bio, setBio] = useState(profile.bio);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [convertName, setConvertName] = useState(profile.display_name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const nameIssue = displayNameError(displayName);
    if (nameIssue) return setError(nameIssue);
    if (bio.length > 280) return setError("A biografia pode ter até 280 caracteres.");
    setBusy(true);
    try {
      const next = await updateProfile({ displayName: displayName.trim().replace(/\s+/g, " "), bio });
      onProfileChanged(next);
      setEditing(false);
      setNotice("Perfil atualizado.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível atualizar o perfil.");
    } finally {
      setBusy(false);
    }
  };

  const upgrade = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const userIssue = usernameError(username);
    if (userIssue) return setError(userIssue);
    const nameIssue = displayNameError(convertName || username);
    if (nameIssue) return setError(nameIssue);
    const passIssue = passwordError(password);
    if (passIssue) return setError(passIssue);
    setBusy(true);
    try {
      const result = await convertGuest({
        username: username.trim(),
        displayName: (convertName.trim() || username.trim()).replace(/\s+/g, " "),
        password,
      });
      if (result.session) await setOnlineSession(result.session);
      const next = await loadProfile();
      onProfileChanged(next);
      setPassword("");
      setConverting(false);
      setNotice("Conta criada; sua identidade e seu perfil foram mantidos.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível converter a sessão convidada.");
    } finally {
      setBusy(false);
    }
  };

  const created = new Date(profile.created_at).toLocaleDateString("pt-BR", { year: "numeric", month: "short", day: "numeric" });

  return (
    <section className="rounded-2xl border border-line bg-raised p-4" aria-labelledby="online-profile-title">
      <div className="flex items-start gap-3">
        <div className="online-avatar" aria-hidden="true">
          {profile.avatar_url ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={profile.avatar_url} alt="" referrerPolicy="no-referrer" />
          ) : profile.display_name.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="online-profile-title" className="truncate text-sm font-semibold">{profile.display_name}</h2>
            <span className="chip">{profile.is_guest ? "Convidado" : "Conta"}</span>
          </div>
          <p className="mt-0.5 truncate text-xs text-faint">
            {profile.username ? `@${profile.username}` : "Identidade de sessão"} · desde {created}
          </p>
        </div>
      </div>
      {profile.bio && <p className="mt-3 text-sm leading-relaxed text-dim">{profile.bio}</p>}

      <div className="mt-4 grid grid-cols-3 divide-x divide-line border-y border-line py-2 text-center">
        <div><div className="num text-base">{profile.wins}</div><div className="text-[0.6875rem] text-faint">Vitórias</div></div>
        <div><div className="num text-base">{profile.draws}</div><div className="text-[0.6875rem] text-faint">Empates</div></div>
        <div><div className="num text-base">{profile.losses}</div><div className="text-[0.6875rem] text-faint">Derrotas</div></div>
      </div>

      {error && <p className="mt-3 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-xs" role="alert">{error}</p>}
      {notice && <p className="mt-3 rounded-lg border border-ok/40 bg-ok/10 px-3 py-2 text-xs" role="status">{notice}</p>}

      {editing && (
        <form className="mt-4 flex flex-col gap-3" onSubmit={(event) => void saveProfile(event)}>
          <label className="flex flex-col gap-1 text-xs text-dim">
            <span>Nome de exibição</span>
            <input className="input" value={displayName} maxLength={24} onChange={(event) => setDisplayName(event.target.value)} required />
          </label>
          <label className="flex flex-col gap-1 text-xs text-dim">
            <span>Biografia</span>
            <textarea className="input min-h-20" value={bio} maxLength={280} onChange={(event) => setBio(event.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost btn-sm flex-1" onClick={() => setEditing(false)}>Cancelar</button>
            <button type="submit" className="btn btn-primary btn-sm flex-1" disabled={busy}>{busy ? "Salvando…" : "Salvar perfil"}</button>
          </div>
        </form>
      )}

      {converting && profile.is_guest && (
        <form className="mt-4 flex flex-col gap-3 border-t border-line pt-4" onSubmit={(event) => void upgrade(event)}>
          <p className="text-sm font-medium">Vincular conta permanente</p>
          <label className="flex flex-col gap-1 text-xs text-dim">
            <span>Nome de usuário</span>
            <input className="input" value={username} maxLength={20} autoCapitalize="none" autoCorrect="off" onChange={(event) => setUsername(event.target.value)} required />
          </label>
          <label className="flex flex-col gap-1 text-xs text-dim">
            <span>Nome de exibição</span>
            <input className="input" value={convertName} maxLength={24} onChange={(event) => setConvertName(event.target.value)} required />
          </label>
          <label className="flex flex-col gap-1 text-xs text-dim">
            <span>Senha (mínimo 8 caracteres)</span>
            <input className="input" type="password" value={password} maxLength={72} autoComplete="new-password" onChange={(event) => setPassword(event.target.value)} required />
          </label>
          <div className="flex gap-2">
            <button type="button" className="btn btn-ghost btn-sm flex-1" onClick={() => setConverting(false)}>Cancelar</button>
            <button type="submit" className="btn btn-primary btn-sm flex-1" disabled={busy}>{busy ? "Vinculando…" : "Criar conta"}</button>
          </div>
          <p className="text-xs leading-relaxed text-faint">A identidade desta sessão e as partidas já concluídas permanecem associadas ao mesmo perfil.</p>
        </form>
      )}

      {!editing && !converting && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline btn-sm flex-1" onClick={() => { setError(null); setNotice(null); setEditing(true); }}>
            <Icon name="settings" size={15} /> Editar perfil
          </button>
          {profile.is_guest && (
            <button type="button" className="btn btn-outline btn-sm flex-1" onClick={() => { setError(null); setNotice(null); setConverting(true); }}>
              <Icon name="plus" size={15} /> Criar conta
            </button>
          )}
          <button type="button" className="btn btn-ghost btn-sm w-full" onClick={onSignOut}>Sair</button>
        </div>
      )}
    </section>
  );
}
