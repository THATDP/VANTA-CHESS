"use client";

import { FormEvent, useState } from "react";
import { Icon } from "@/components/ui/Icon";
import { registerUsername, setOnlineSession, startGuest } from "@/online/client";
import { supabase } from "@/online/supabase";
import { displayNameError, passwordError, usernameAuthAddress, usernameError } from "@/online/username";

type AccessMode = "guest" | "login" | "register";

export function OnlineAuthPanel() {
  const [mode, setMode] = useState<AccessMode>("guest");
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const changeMode = (next: AccessMode) => {
    setMode(next);
    setError(null);
    setNotice(null);
  };

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (mode === "guest") {
      const issue = displayNameError(displayName);
      if (issue) return setError(issue);
    } else {
      const userIssue = usernameError(username);
      if (userIssue) return setError(userIssue);
      if (mode === "register") {
        const nameIssue = displayNameError(displayName || username);
        if (nameIssue) return setError(nameIssue);
        const passIssue = passwordError(password);
        if (passIssue) return setError(passIssue);
      } else if (!password) {
        return setError("Informe sua senha.");
      }
    }

    setBusy(true);
    try {
      if (mode === "guest") {
        const result = await startGuest(displayName.trim().replace(/\s+/g, " "));
        if (!result.session) throw new Error("A sessão convidada não foi criada.");
        await setOnlineSession(result.session);
      } else if (mode === "register") {
        const result = await registerUsername({
          username: username.trim(),
          displayName: (displayName.trim() || username.trim()).replace(/\s+/g, " "),
          password,
        });
        if (!result.session) {
          setMode("login");
          setPassword("");
          setNotice(result.message ?? "Conta criada. Entre com seu nome de usuário e senha.");
        } else {
          await setOnlineSession(result.session);
        }
      } else {
        const { error: authError } = await supabase.auth.signInWithPassword({
          email: usernameAuthAddress(username),
          password,
        });
        if (authError) {
          const tooMany = /too many|rate limit|request rate/i.test(authError.message);
          throw new Error(tooMany ? "Muitas tentativas. Aguarde antes de tentar novamente." : "Nome de usuário ou senha inválidos.");
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível iniciar a sessão online.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page online-auth-page">
      <div className="grid items-center gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(20rem,28rem)] lg:gap-14">
        <section>
          <p className="eyebrow">VANTA CHESS · ONLINE</p>
          <h1 className="display mt-3 text-[2.75rem] leading-[0.98] sm:text-[3.5rem]">
            O tabuleiro,<br /><span className="italic text-accent">além da tela.</span>
          </h1>
          <p className="mt-5 max-w-xl text-base leading-relaxed text-dim">
            Entre como convidado para jogar já, ou use uma conta para manter seu perfil e o histórico online. O modo individual continua disponível sem conexão.
          </p>
          <div className="mt-7 grid max-w-xl gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-raised p-4">
              <div className="flex items-center gap-2 text-sm font-medium"><Icon name="users" size={18} className="text-accent" /> Partidas reais</div>
              <p className="mt-2 text-sm leading-relaxed text-dim">Salas públicas, convites privados e lances validados pelo servidor.</p>
            </div>
            <div className="rounded-xl border border-line bg-raised p-4">
              <div className="flex items-center gap-2 text-sm font-medium"><Icon name="history" size={18} className="text-accent" /> Perfil e histórico</div>
              <p className="mt-2 text-sm leading-relaxed text-dim">Sua identidade online é separada das partidas locais deste navegador.</p>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-raised p-5 shadow-sm sm:p-6" aria-labelledby="online-access-title">
          <p className="eyebrow">Acesso</p>
          <h2 id="online-access-title" className="display mt-1 text-[1.9rem] leading-tight">Entrar no online</h2>
          <div className="seg mt-5 grid w-full grid-cols-3" role="group" aria-label="Tipo de acesso">
            {([
              ["guest", "Convidado"],
              ["login", "Entrar"],
              ["register", "Criar conta"],
            ] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={mode === value} onClick={() => changeMode(value)}>
                {label}
              </button>
            ))}
          </div>

          <form className="mt-5 flex flex-col gap-4" onSubmit={(event) => void onSubmit(event)}>
            {mode !== "login" ? (
              <label className="flex flex-col gap-1.5 text-sm text-dim">
                <span>Nome de exibição</span>
                <input
                  className="input"
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder={mode === "guest" ? "Como você quer aparecer?" : "Seu nome no tabuleiro"}
                  maxLength={24}
                  autoComplete="nickname"
                  required
                />
              </label>
            ) : null}

            {mode !== "guest" && (
              <label className="flex flex-col gap-1.5 text-sm text-dim">
                <span>Nome de usuário</span>
                <input
                  className="input"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  placeholder="ex.: vanta_player"
                  minLength={3}
                  maxLength={20}
                  autoCapitalize="none"
                  autoCorrect="off"
                  autoComplete={mode === "register" ? "username" : "username"}
                  required
                />
              </label>
            )}

            {mode !== "guest" && (
              <label className="flex flex-col gap-1.5 text-sm text-dim">
                <span>Senha</span>
                <input
                  className="input"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  minLength={mode === "register" ? 8 : undefined}
                  maxLength={72}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  required
                />
              </label>
            )}

            {error && <p className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-ink" role="alert">{error}</p>}
            {notice && <p className="rounded-lg border border-ok/40 bg-ok/10 px-3 py-2 text-sm text-ink" role="status">{notice}</p>}

            <button type="submit" className="btn btn-primary btn-lg mt-1 w-full" disabled={busy}>
              {busy ? <span className="spinner" /> : <Icon name={mode === "guest" ? "play" : "users"} size={18} />}
              {busy ? "Conectando…" : mode === "guest" ? "Continuar como convidado" : mode === "login" ? "Entrar" : "Criar conta"}
            </button>
          </form>

          <p className="mt-4 text-xs leading-relaxed text-faint">
            {mode === "guest"
              ? "A sessão convidada recebe uma identidade própria. Você pode vinculá-la a uma conta depois sem perder o perfil online."
              : "O acesso usa apenas nome de usuário e senha; nenhum e-mail é solicitado."}
          </p>
          {mode === "login" && (
            <p className="mt-2 text-xs leading-relaxed text-faint">
              Recuperação de senha ainda não está disponível: o projeto não tem um serviço de e-mail seguro configurado.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
