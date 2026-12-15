"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Board } from "@/components/board/Board";
import { MoveTable } from "@/components/game/MoveTable";
import { useUi } from "@/components/providers/AppProviders";
import { EmptyState, Modal, Segmented } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";
import { parsePgn } from "@/core/chess/pgn";
import { findKing, legalTargets, turnOf } from "@/core/chess/position";
import type { MoveRecord } from "@/core/chess/types";
import { importPgnToHistory, exportAllPgn } from "@/storage/backup";
import { TERMINATION_LABEL, gameRepository, type StoredGame } from "@/storage/games";
import { useSettings } from "@/settings/store";
import { copyText, downloadText, formatDuration, pickFile } from "@/utils/files";
import { getLevel } from "@/engine/levels";

type Filter = "all" | "engine" | "local" | "imported";

const MODE_LABEL: Record<StoredGame["mode"], string> = {
  engine: "Contra o computador",
  local: "Dois jogadores",
  imported: "Importada",
};

function outcomeFor(g: StoredGame): { label: string; tone: string } {
  if (g.result === "1/2-1/2") return { label: "Empate", tone: "text-dim" };
  if (g.result === "*") return { label: "Inconcluída", tone: "text-faint" };
  const whiteWon = g.result === "1-0";
  if (g.mode === "engine" && g.playerColor)
    return (g.playerColor === "w") === whiteWon
      ? { label: "Vitória", tone: "text-ok" }
      : { label: "Derrota", tone: "text-danger" };
  return { label: whiteWon ? "Brancas vencem" : "Pretas vencem", tone: "text-ink" };
}

export function HistoryView() {
  const ui = useUi();
  const [games, setGames] = useState<StoredGame[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [replay, setReplay] = useState<StoredGame | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setGames(await gameRepository.all());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao ler o histórico.");
      setGames([]);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    gameRepository
      .all()
      .then((g) => alive && setGames(g))
      .catch((e: unknown) => {
        if (!alive) return;
        setError(e instanceof Error ? e.message : "Falha ao ler o histórico.");
        setGames([]);
      });
    return () => {
      alive = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (games ?? []).filter(
      (g) =>
        (filter === "all" || g.mode === filter) &&
        (!q || `${g.white} ${g.black} ${g.pgn.slice(0, 400)}`.toLowerCase().includes(q)),
    );
  }, [games, filter, query]);

  const stats = useMemo(() => {
    const s = { total: games?.length ?? 0, win: 0, draw: 0, loss: 0 };
    for (const g of games ?? []) {
      if (g.mode !== "engine" || !g.playerColor) continue;
      if (g.result === "1/2-1/2") s.draw += 1;
      else if ((g.result === "1-0") === (g.playerColor === "w")) s.win += 1;
      else s.loss += 1;
    }
    return s;
  }, [games]);

  const remove = async (g: StoredGame) => {
    const ok = await ui.confirm({
      title: "Excluir partida?",
      message: `${g.white} × ${g.black} será removida permanentemente deste navegador.`,
      confirmLabel: "Excluir",
      danger: true,
    });
    if (!ok) return;
    try {
      await gameRepository.remove(g.id);
      setGames((cur) => (cur ? cur.filter((x) => x.id !== g.id) : cur));
      ui.toast("Partida excluída");
    } catch {
      ui.toast("Não foi possível excluir a partida.", "error");
    }
  };

  const doImport = async () => {
    const f = await pickFile(".pgn,.txt,text/plain");
    if (!f) return;
    setBusy(true);
    try {
      const n = await importPgnToHistory(await f.text());
      if (n === 0) ui.toast("Nenhuma partida válida encontrada no arquivo.", "error");
      else ui.toast(`${n} ${n === 1 ? "partida importada" : "partidas importadas"}.`, "success");
      await load();
    } catch {
      ui.toast("Falha ao importar o PGN.", "error");
    } finally {
      setBusy(false);
    }
  };

  const doExportAll = async () => {
    try {
      const { text, count } = await exportAllPgn();
      if (count === 0) return ui.toast("Não há partidas para exportar.", "error");
      downloadText("vanta-chess-historico.pgn", text, "application/x-chess-pgn");
      ui.toast(`${count} partidas exportadas.`, "success");
    } catch {
      ui.toast("Falha ao exportar.", "error");
    }
  };

  return (
    <div className="page">
      <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Biblioteca</p>
          <h1 className="display mt-1 text-[2.75rem] leading-none">Histórico</h1>
          <p className="mt-2 text-sm text-dim">
            Salvo localmente neste navegador (IndexedDB). Nada sai do seu dispositivo.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void doImport()} disabled={busy}>
            <Icon name="upload" size={16} /> Importar PGN
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void doExportAll()}>
            <Icon name="download" size={16} /> Exportar tudo
          </button>
        </div>
      </header>

      {games && games.length > 0 && (
        <div className="mb-6 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
          {[
            ["Partidas", stats.total, ""],
            ["Vitórias", stats.win, "text-ok"],
            ["Empates", stats.draw, ""],
            ["Derrotas", stats.loss, "text-danger"],
          ].map(([l, v, c]) => (
            <div key={l as string}>
              <div className="eyebrow">{l}</div>
              <div className={`display text-4xl ${c}`}>{v}</div>
            </div>
          ))}
        </div>
      )}

      {games === null ? (
        <div className="flex justify-center py-20">
          <span className="spinner" />
        </div>
      ) : error ? (
        <EmptyState
          icon="alert"
          title="Não foi possível abrir o histórico"
          text={`${error} Verifique se o navegador permite armazenamento local (modo privado pode bloquear).`}
          action={
            <button type="button" className="btn btn-outline" onClick={() => void load()}>
              Tentar novamente
            </button>
          }
        />
      ) : games.length === 0 ? (
        <EmptyState
          icon="history"
          title="Nenhuma partida ainda"
          text="As partidas que você terminar aparecem aqui automaticamente. Você também pode importar um arquivo PGN."
          action={
            <Link href="/play" className="btn btn-primary">
              <Icon name="play" size={18} /> Jogar agora
            </Link>
          }
        />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <Segmented
              label="Filtrar por modo"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "Todas" },
                { value: "engine", label: "Computador" },
                { value: "local", label: "Local" },
                { value: "imported", label: "Importadas" },
              ]}
            />
            <input
              className="input !w-56"
              type="search"
              placeholder="Buscar por jogador…"
              aria-label="Buscar partidas"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {filtered.length === 0 ? (
            <p className="py-12 text-center text-sm text-faint">Nenhuma partida corresponde ao filtro.</p>
          ) : (
            <ul className="divide-y divide-line/70 border-y border-line/70">
              {filtered.map((g) => {
                const o = outcomeFor(g);
                return (
                  <li key={g.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
                    <div className="w-24 flex-none">
                      <div className={`text-sm font-semibold ${o.tone}`}>{o.label}</div>
                      <div className="num text-xs text-faint">{g.result}</div>
                    </div>
                    <div className="min-w-0 flex-1 basis-56">
                      <div className="truncate text-sm font-medium">
                        {g.white} <span className="text-faint">×</span> {g.black}
                      </div>
                      <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-faint">
                        <span>{new Date(g.createdAt).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" })}</span>
                        <span>
                          {MODE_LABEL[g.mode]}
                          {g.engineLevel ? ` · ${getLevel(g.engineLevel).name}` : ""}
                        </span>
                        <span>{g.plies} lances</span>
                        {g.durationMs > 0 && <span>{formatDuration(g.durationMs)}</span>}
                        {g.timeControl && g.timeControl !== "-" && <span>{g.timeControl}</span>}
                        <span>{TERMINATION_LABEL[g.termination]}</span>
                      </div>
                    </div>
                    <div className="flex flex-none items-center gap-1">
                      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setReplay(g)} title="Reproduzir a partida">
                        <Icon name="play" size={16} /> <span className="hidden sm:inline">Reproduzir</span>
                      </button>
                      <Link href={`/analysis?game=${encodeURIComponent(g.id)}`} className="btn btn-ghost btn-sm" title="Abrir na análise">
                        <Icon name="analysis" size={16} /> <span className="hidden sm:inline">Analisar</span>
                      </Link>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm btn-icon"
                        onClick={() => downloadText(`vanta-${g.white}-${g.black}.pgn`.replace(/[^\w.-]+/g, "_"), g.pgn, "application/x-chess-pgn")}
                        aria-label="Exportar PGN"
                        title="Exportar PGN"
                      >
                        <Icon name="download" size={16} />
                      </button>
                      <button type="button" className="btn btn-ghost btn-sm btn-icon text-danger" onClick={() => void remove(g)} aria-label="Excluir partida" title="Excluir">
                        <Icon name="trash" size={16} />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}

      {replay && <ReplayModal game={replay} onClose={() => setReplay(null)} />}
    </div>
  );
}

function ReplayModal({ game, onClose }: { game: StoredGame; onClose: () => void }) {
  const settings = useSettings();
  const ui = useUi();
  const parsed = useMemo(() => parsePgn(game.pgn)[0], [game.pgn]);
  const moves: MoveRecord[] = useMemo(() => parsed?.moves ?? [], [parsed]);
  const [ply, setPly] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [flip, setFlip] = useState(game.playerColor === "b");

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setPly((p) => {
        if (p >= moves.length) {
          setPlaying(false);
          return p;
        }
        return p + 1;
      });
    }, 900);
    return () => clearInterval(id);
  }, [playing, moves.length]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") setPly((p) => Math.max(0, p - 1));
      if (e.key === "ArrowRight") setPly((p) => Math.min(moves.length, p + 1));
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((v) => !v);
      }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [moves.length]);

  const fen = ply === 0 ? game.startFen : moves[ply - 1].fen;
  const shown = ply > 0 ? moves[ply - 1] : null;
  const legal = useMemo(() => new Map<string, string[]>(), []);
  void legalTargets;

  return (
    <Modal open onClose={onClose} title={`${game.white} × ${game.black}`} width="44rem">
      {!parsed ? (
        <p className="text-sm text-danger">Não foi possível ler os lances desta partida.</p>
      ) : (
        <div className="flex flex-col gap-4 md:flex-row">
          <div className="mx-auto" style={{ ["--bs" as string]: "min(78vw, 50dvh, 22rem)" }}>
            <Board
              fen={fen}
              orientation={flip ? "b" : "w"}
              legalMoves={legal}
              movableColor={null}
              onMove={() => undefined}
              lastMove={shown ? { from: shown.from, to: shown.to } : null}
              checkSquare={shown?.check ? findKing(fen, turnOf(fen)) : null}
              label="Reprodução da partida"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <div className="h-44 rounded-xl bg-bg p-1 md:h-64">
              <MoveTable startFen={game.startFen} moves={moves} current={ply} onSelect={setPly} notation={settings.gameplay.notation} />
            </div>
            <div className="flex items-center justify-between">
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setPly(0)} aria-label="Início"><Icon name="first" /></button>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setPly((p) => Math.max(0, p - 1))} aria-label="Anterior"><Icon name="left" /></button>
              <button type="button" className="btn btn-primary btn-icon" onClick={() => { if (ply >= moves.length) setPly(0); setPlaying((v) => !v); }} aria-label={playing ? "Pausar" : "Reproduzir"}>
                <Icon name={playing ? "pause" : "play"} size={18} />
              </button>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setPly((p) => Math.min(moves.length, p + 1))} aria-label="Próximo"><Icon name="right" /></button>
              <button type="button" className="btn btn-ghost btn-icon" onClick={() => setPly(moves.length)} aria-label="Fim"><Icon name="last" /></button>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setFlip((f) => !f)}><Icon name="flip" size={16} /> Girar</button>
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={async () => ui.toast((await copyText(game.pgn)) ? "PGN copiado" : "Falha ao copiar")}
              >
                <Icon name="copy" size={16} /> PGN
              </button>
              <Link href={`/analysis?game=${encodeURIComponent(game.id)}`} className="btn btn-primary btn-sm ml-auto">
                <Icon name="analysis" size={16} /> Analisar
              </Link>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
