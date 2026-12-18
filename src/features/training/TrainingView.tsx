"use client";
import { useEffect, useMemo, useState } from "react";
import { Board } from "@/components/board/Board";
import { Workspace } from "@/components/layout/Workspace";
import type { MoveInput } from "@/core/chess/types";
import { attempt, band, bands, legalMap, puzzles, solutionMoves, startPuzzle, type Puzzle } from "./engine";
import { defaultOptions, filterPuzzles, makeQueue, parseHistory, STORAGE_KEY, summarize, type Entry, type Options, type Result } from "./session";

type Status = "playing" | "solved" | "givenup" | "timeout";
type Exercise = { puzzle: Puzzle; fen: string; index: number; status: Status; message: string; hint: boolean; hinted: boolean; errors: number; started: number; ended: number; recorded: boolean; queued: boolean };
function exercise(puzzle: Puzzle, now: number): Exercise { return { puzzle, fen: startPuzzle(puzzle).fen(), index: 1, status: "playing", message: "Encontre o melhor lance.", hint: false, hinted: false, errors: 0, started: now, ended: 0, recorded: false, queued: false }; }
function formatTime(ms: number) { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
const times = [{ value: 0, label: "Sem limite" }, { value: 60, label: "1 minuto" }, { value: 180, label: "3 minutos" }, { value: 300, label: "5 minutos" }, { value: 600, label: "10 minutos" }];
export function TrainingView() {
  const [options, setOptions] = useState<Options>(defaultOptions);
  const [active, setActive] = useState<Options>(defaultOptions);
  const [items, setItems] = useState<Exercise[]>([]);
  const [position, setPosition] = useState(0);
  const [sessionStart, setSessionStart] = useState(0);
  const [now, setNow] = useState(0);
  const [history, setHistory] = useState<Entry[]>([]);
  const [legacy, setLegacy] = useState<{id: string; result: string; date: string}[]>([]);
  const [storageError, setStorageError] = useState(false);
  const [finished, setFinished] = useState(false);
  const current = items[position];
  const available = useMemo(() => filterPuzzles(puzzles, options), [options]);
  const themes = useMemo(() => Array.from(new Set(puzzles.flatMap(p => p.themes.split(" ")))).sort(), []);
  const legal = useMemo(() => current ? legalMap(current.fen) : new Map<string, string[]>(), [current]);
  const stats = useMemo(() => summarize(history), [history]);
  useEffect(() => { const id = setTimeout(() => { try { setHistory(parseHistory(localStorage.getItem(STORAGE_KEY))); try { const old: unknown = JSON.parse(localStorage.getItem("vanta.training.history.v1") ?? "[]"); if (Array.isArray(old)) setLegacy(old.filter(e => e && typeof e.id === "string" && typeof e.result === "string" && typeof e.date === "string")); } catch { /* Unreadable legacy data stays untouched. */ } } catch { setStorageError(true); } }, 0); return () => clearTimeout(id); }, []);
  useEffect(() => { if (!current || finished) return; const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, [current, finished]);
  const totalExpired = !!(current && active.total && now >= sessionStart + active.total * 1000);
  const puzzleExpired = !!(current && current.status === "playing" && active.perPuzzle && now >= current.started + active.perPuzzle * 1000);
  function save(entry: Entry) { const next = [entry, ...history]; setHistory(next); try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); setStorageError(false); } catch { setStorageError(true); } }
  function change(updated: Exercise) { setItems(prev => prev.map((item, i) => i === position ? updated : item)); }
  function finishExercise(item: Exercise, result: Result, time: number) {
    if (item.recorded) return;
    const updated: Exercise = { ...item, status: result === "resolvido" ? "solved" : result === "desistiu" ? "givenup" : "timeout", ended: time, recorded: true, hint: false, message: result === "resolvido" ? "Resolvido!" : result === "desistiu" ? "Você desistiu deste problema." : "Tempo esgotado." };
    save({ id: item.puzzle.id, result, date: new Date(time).toISOString(), errors: item.errors, elapsedMs: Math.max(0, time - item.started), rating: item.puzzle.rating, themes: item.puzzle.themes.split(" "), hinted: item.hinted });
    change(updated);
  }
  // A timer callback records the result exactly once, rather than persisting during render.
  useEffect(() => { if (!current || finished || (!totalExpired && !puzzleExpired)) return; const id = setTimeout(() => { if (current.status === "playing") finishExercise(current, "tempo esgotado", Math.min(Date.now(), active.total ? sessionStart + active.total * 1000 : Infinity, active.perPuzzle ? current.started + active.perPuzzle * 1000 : Infinity)); if (totalExpired) setFinished(true); }, 0); return () => clearTimeout(id); });
  function begin() { const selected = makeQueue(available, options); if (!selected.length) return; const time = Date.now(); setActive({ ...options, difficulties: [...options.difficulties], themes: [...options.themes] }); setItems(selected.map(p => exercise(p, time))); setPosition(0); setSessionStart(time); setNow(time); setFinished(false); }
  function move(m: MoveInput) {
    if (!current || current.status !== "playing" || finished) return;
    const time = Date.now();
    if ((active.total && time >= sessionStart + active.total * 1000) || (active.perPuzzle && time >= current.started + active.perPuzzle * 1000)) { finishExercise(current, "tempo esgotado", time); if (active.total && time >= sessionStart + active.total * 1000) setFinished(true); return; }
    const result = attempt(current.puzzle, current.fen, current.index, m);
    if (result.kind === "illegal") { change({ ...current, message: "Lance ilegal." }); return; }
    if (result.kind === "wrong") { change({ ...current, errors: current.errors + 1, message: "Lance legal, mas não corresponde à linha publicada nem a um mate imediato comprovado. Tente novamente." }); return; }
    const updated = { ...current, fen: result.fen, index: result.index, hint: false, message: `Correto: ${result.san}${result.reply ? `. Resposta: ${result.reply}` : ""}.` };
    if (result.kind === "solved") finishExercise(updated, "resolvido", time); else change(updated);
  }
  function next() {
    if (!current || current.status === "playing" || finished) return;
    let nextItems = [...items];
    if (active.retryWrong && !current.queued && (current.errors > 0 || current.status !== "solved")) { nextItems[position] = { ...current, queued: true }; nextItems.push(exercise(current.puzzle, Date.now())); }
    let nextPosition = position + 1;
    if (nextPosition >= nextItems.length && active.count === null) { const pool = filterPuzzles(puzzles, active); const round = makeQueue(pool, { ...active, count: pool.length }); nextItems = [...nextItems, ...round.map(p => exercise(p, Date.now()))]; }
    if (nextPosition >= nextItems.length) { setItems(nextItems); setFinished(true); return; }
    if (!nextItems[nextPosition].recorded) nextItems[nextPosition] = { ...nextItems[nextPosition], started: Date.now() };
    setItems(nextItems); setPosition(nextPosition); setNow(Date.now());
  }
  const set = <K extends keyof Options>(key: K, value: Options[K]) => setOptions(prev => ({ ...prev, [key]: value }));
  const toggle = <T,>(list: T[], value: T) => list.includes(value) ? list.filter(x => x !== value) : [...list, value];
  if (!current || finished) return <div className="page"><p className="text-faint">TREINO</p><h1 className="display text-4xl mt-2">{finished ? "Sessão concluída" : "Solução de problemas"}</h1><p className="mt-3 text-faint">Pratique com posições reais da base Lichess. {finished && "Confira seu progresso ou inicie outra sessão."}</p><div className="mt-6 flex flex-col gap-4 max-w-2xl">
    <fieldset><legend>Dificuldades (selecione uma ou mais)</legend><div className="flex flex-wrap gap-3 mt-2">{bands.map((b,i) => <label key={b}><input type="checkbox" checked={options.difficulties.includes(i)} onChange={() => set("difficulties", toggle(options.difficulties,i))} /> {b} <span className="text-faint text-sm">({["<1200", "1200–1599", "1600–1999", "2000+"][i]})</span></label>)}</div></fieldset>
    <fieldset><legend>Temas (todos os selecionados devem estar presentes)</legend><div className="training-themes mt-2">{themes.map(t => <label key={t}><input type="checkbox" checked={options.themes.includes(t)} onChange={() => set("themes",toggle(options.themes,t))} /> {t}</label>)}</div></fieldset>
    <label>Quantidade <input className="input mt-1" type="number" min="1" max="1000" value={options.count ?? 5} disabled={options.count === null} onChange={e => set("count", Math.max(1, Math.min(1000, Math.floor(Number(e.target.value) || 1))))} /></label><label><input type="checkbox" checked={options.count === null} onChange={e => set("count", e.target.checked ? null : 5)} /> Quantidade indeterminada</label>
    <details><summary className="cursor-pointer">Configurações avançadas</summary><div className="flex flex-col gap-3 mt-3"><label>Tempo por problema <select className="input mt-1" value={options.perPuzzle} onChange={e => set("perPuzzle",Number(e.target.value))}>{times.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label><label>Tempo total <select className="input mt-1" value={options.total} onChange={e => set("total",Number(e.target.value))}>{times.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
    {([ ["retryWrong", "Repetir problemas com erro ou desistência"], ["hints", "Permitir dicas"], ["reveal", "Permitir revelar solução"], ["shuffle", "Misturar ordem"], ["repeat", "Permitir repetição para completar a quantidade"] ] as const).map(([key,label]) => <label key={key}><input type="checkbox" checked={options[key]} onChange={e => set(key,e.target.checked)} /> {label}</label>)}<p className="text-faint text-sm">Quantidade indeterminada percorre o conjunto novamente quando ele termina. Repetições de erros são adicionadas ao fim da fila. O tempo total continua enquanto a sessão estiver aberta.</p></div></details>
    <p className="text-faint text-sm">{available.length} problemas correspondem aos filtros{options.count !== null && !options.repeat ? `; até ${Math.min(options.count,available.length)} na sessão inicial` : ""}.</p><button className="btn btn-primary" onClick={begin} disabled={!available.length}>Começar</button>
    <p className="text-faint text-sm">Progresso salvo somente neste navegador, sem sincronização. <a href="https://database.lichess.org/" className="underline">Puzzles Lichess, CC0</a>. A base fornece uma linha; outras boas soluções não são necessariamente reconhecidas.</p>{storageError && <p role="alert">Não foi possível salvar o progresso neste navegador.</p>}
    <h2 className="text-lg">Progresso e histórico</h2><p>Resolvidos: {stats.solved} · Erros de lance: {stats.errors} · Precisão: {stats.accuracy.toFixed(1)}% · Melhor sequência: {stats.best} · Tempo médio: {formatTime(stats.averageMs)}</p><p className="text-faint text-sm">Precisão e sequência contam problemas resolvidos sem erros nem dica; tempo médio inclui tentativas concluídas, desistências e tempo esgotado.</p>
    <div><h3>Por dificuldade</h3>{bands.map((b,i) => {const s = summarize(history.filter(e => band(e.rating) === i)); return <p key={b} className="text-sm">{b}: {s.solved}/{s.attempts} resolvidos · {s.accuracy.toFixed(1)}% sem ajuda ou erro</p>;})}</div><div><h3>Por tema</h3>{Array.from(new Set(history.flatMap(e => e.themes))).sort().map(t => {const s = summarize(history.filter(e => e.themes.includes(t))); return <p key={t} className="text-sm">{t}: {s.solved}/{s.attempts} · {s.accuracy.toFixed(1)}%</p>;})}</div>
    <h3>Histórico recente</h3>{history.length ? <ul>{history.slice(0,30).map((h,i) => <li key={`${h.date}-${i}`} className="text-sm text-faint">{h.id} · {h.result} · {h.errors} erro(s){h.hinted ? " · dica" : ""} · {formatTime(h.elapsedMs)} · {new Date(h.date).toLocaleString("pt-BR")}</li>)}</ul> : <p className="text-faint text-sm">Nenhuma tentativa registrada nesta versão.</p>}{legacy.length > 0 && <details><summary>Histórico anterior ({legacy.length})</summary><p className="text-sm text-faint">Registros antigos não incluem erros nem duração e não entram nas métricas.</p><ul>{legacy.map((h,i) => <li key={i} className="text-sm">{h.id} · {h.result} · {h.date}</li>)}</ul></details>}
  </div></div>;
  const initial = startPuzzle(current.puzzle); const solution = current.puzzle.moves.split(" ");
  return <Workspace board={<Board fen={current.fen} orientation={initial.turn()} legalMoves={legal} movableColor={current.status === "playing" ? initial.turn() : null} onMove={move} onInvalid={() => change({ ...current, message: "Lance ilegal." })} label="Tabuleiro de treino" arrows={current.hint && current.status === "playing" ? [{from: solution[current.index].slice(0,2),to: solution[current.index].slice(2,4)}] : []} />} panel={<div className="overflow-y-auto flex flex-col gap-4"><div><p className="text-faint text-sm">TREINO · {position+1}/{active.count === null ? "∞" : items.length}</p><h1 className="display text-3xl">Solução de problemas</h1><p className="text-faint text-sm mt-2">{bands[band(current.puzzle.rating)]} · rating {current.puzzle.rating} · jogam {initial.turn() === "w" ? "as brancas" : "as pretas"}</p></div><p aria-live="polite">{current.message}</p><p className="text-sm">Erros: {current.errors}</p>{active.perPuzzle > 0 && current.status === "playing" && <p>Tempo do problema: {formatTime(current.started + active.perPuzzle * 1000 - now)}</p>}{active.total > 0 && <p>Tempo total: {formatTime(sessionStart + active.total * 1000 - now)}</p>}
    <div className="flex flex-wrap gap-2">{active.hints && <button className="btn btn-outline btn-sm" disabled={current.status !== "playing"} onClick={() => change({ ...current, hint: true, hinted: true })}>Dica</button>}<button className="btn btn-outline btn-sm" disabled={current.status !== "playing"} onClick={() => finishExercise(current,"desistiu",Date.now())}>Desistir</button>{active.reveal && <button className="btn btn-outline btn-sm" disabled={current.status !== "playing"} onClick={() => finishExercise(current,"desistiu",Date.now())}>Revelar solução</button>}<button className="btn btn-outline btn-sm" onClick={() => { const reset = exercise(current.puzzle, Date.now()); change({ ...reset, errors: current.status === "playing" ? current.errors : 0, hinted: current.status === "playing" && current.hinted }); }}>Reiniciar</button><button className="btn btn-outline btn-sm" disabled={position === 0} onClick={() => setPosition(position-1)}>Voltar</button><button className="btn btn-primary btn-sm" disabled={current.status === "playing"} onClick={next}>{active.count !== null && position+1 >= items.length && !(active.retryWrong && !current.queued && (current.errors > 0 || current.status !== "solved")) ? "Concluir sessão" : "Próximo"}</button><button className="btn btn-ghost btn-sm" onClick={() => setFinished(true)}>Encerrar sessão</button></div>
    {active.reveal && current.status !== "playing" && <div className="text-sm"><p>Linha publicada: {solutionMoves(current.puzzle).join(" · ")}</p><p className="text-faint mt-2">Temas: {current.puzzle.themes}. A fonte não fornece explicação textual nem todas as defesas; captura, promoção e xeque são calculados pelas regras.</p><a className="underline" href={`https://lichess.org/training/${current.puzzle.id}`}>Ver problema no Lichess ↗</a></div>}</div>} />;
}
