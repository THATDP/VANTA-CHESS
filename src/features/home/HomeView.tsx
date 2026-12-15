"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Board } from "@/components/board/Board";
import { Icon, type IconName } from "@/components/ui/Icon";
import { describeOutcome } from "@/play/helpers";
import { useController, useGameState } from "@/play/session";
import { getLevel } from "@/engine/levels";
import { gameRepository, type StoredGame } from "@/storage/games";

// Posição final de “A Ópera” (Morphy, 1858) antes do mate — usada como vitrine.
const SHOWCASE_FEN = "4kb1r/p2rqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 1 17";
const NO_MOVES = new Map<string, string[]>();

const FEATURES: { icon: IconName; title: string; text: string; href: string }[] = [
  { icon: "cpu", title: "Stockfish no seu navegador", text: "Oito níveis de dificuldade, rodando em um Web Worker — sem servidor e sem travar a interface.", href: "/play" },
  { icon: "analysis", title: "Análise com dados reais", text: "Avaliação em centipeões, mate forçado, linhas principais e revisão de cada lance da partida.", href: "/analysis" },
  { icon: "palette", title: "Personalização profunda", text: "Dezesseis conjuntos de peças, vinte tabuleiros, cores livres e temas Dark, Light, AMOLED e Personalizado.", href: "/customize" },
  { icon: "history", title: "Histórico que fica com você", text: "Partidas salvas localmente em IndexedDB, com reprodução, exportação e importação de PGN.", href: "/history" },
];

export function HomeView() {
  const ctrl = useController();
  const state = useGameState(ctrl);
  const [recent, setRecent] = useState<StoredGame[]>([]);

  useEffect(() => {
    let alive = true;
    gameRepository
      .all()
      .then((g) => alive && setRecent(g.slice(0, 3)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const resume = state && state.status === "playing" && state.moves.length > 0 ? state : null;
  const board = useMemo(
    () => (
      <Board fen={SHOWCASE_FEN} orientation="w" legalMoves={NO_MOVES} movableColor={null} onMove={() => undefined} label="Posição de destaque" />
    ),
    [],
  );

  return (
    <div className="page !max-w-6xl">
      <section className="grid items-center gap-10 py-4 lg:grid-cols-[1.05fr_1fr] lg:py-10">
        <div>
          <p className="eyebrow">VANTA CHESS</p>
          <h1 className="display mt-3 text-[3.25rem] leading-[0.98] sm:text-[4.5rem]">
            Chess,
            <br />
            <span className="italic text-accent">your way.</span>
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-dim">
            Jogue contra o Stockfish, desafie um amigo no mesmo dispositivo e analise cada posição — em um tabuleiro que se parece com você.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {resume ? (
              <Link href="/play" className="btn btn-primary btn-lg">
                <Icon name="play" size={18} /> Continuar partida
              </Link>
            ) : (
              <Link href="/play" className="btn btn-primary btn-lg">
                <Icon name="play" size={18} /> Jogar agora
              </Link>
            )}
            <Link href="/analysis" className="btn btn-outline btn-lg">
              <Icon name="analysis" size={18} /> Analisar uma posição
            </Link>
          </div>
          {resume && (
            <p className="mt-4 text-sm text-faint">
              Em andamento: {resume.config.mode === "engine" ? `contra Stockfish ${getLevel(resume.config.engineLevel).name}` : "dois jogadores"} · {resume.moves.length} lances
            </p>
          )}
        </div>
        <div className="mx-auto w-full" style={{ ["--bs" as string]: "min(88vw, 60dvh, 30rem)" }}>
          <div className="mx-auto" style={{ width: "var(--bs)" }}>{board}</div>
          <p className="mt-3 text-center text-xs text-faint">Morphy × Duque de Brunswick e Conde Isouard, Paris, 1858</p>
        </div>
      </section>

      {recent.length > 0 && (
        <section className="mt-10">
          <div className="mb-2 flex items-end justify-between">
            <h2 className="display text-2xl">Partidas recentes</h2>
            <Link href="/history" className="text-sm text-dim hover:text-ink">Ver tudo →</Link>
          </div>
          <ul className="divide-y divide-line/70 border-y border-line/70">
            {recent.map((g) => (
              <li key={g.id}>
                <Link href={`/analysis?game=${encodeURIComponent(g.id)}`} className="flex items-center justify-between gap-4 py-3 text-sm hover:text-accent">
                  <span className="truncate font-medium">{g.white} × {g.black}</span>
                  <span className="flex-none text-xs text-faint">
                    {g.result} · {g.plies} lances
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-14 grid gap-x-10 gap-y-8 sm:grid-cols-2">
        {FEATURES.map((f) => (
          <Link key={f.title} href={f.href} className="group flex gap-4">
            <span className="mt-0.5 grid h-10 w-10 flex-none place-items-center rounded-xl bg-elev text-accent transition-colors group-hover:bg-accent group-hover:text-accent-ink">
              <Icon name={f.icon} size={20} />
            </span>
            <span>
              <span className="block font-medium">{f.title}</span>
              <span className="mt-1 block text-sm leading-relaxed text-dim">{f.text}</span>
            </span>
          </Link>
        ))}
      </section>
      {state?.outcome && <span className="sr-only">{describeOutcome(state.outcome, state.config).headline}</span>}
    </div>
  );
}
