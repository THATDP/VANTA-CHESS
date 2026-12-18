"use client";
import { useEffect, useMemo, useState } from "react";
import { Board } from "@/components/board/Board";
import { Workspace } from "@/components/layout/Workspace";
import type { MoveInput } from "@/core/chess/types";
import { attempt, alternativeLine, band, legalMap, puzzles, solutionMoves, solutionFacts, startPuzzle, type Puzzle } from "./engine";
import { defaultOptions, filterPuzzles, makeQueue, parseHistory, STORAGE_KEY, SESSION_KEY, SESSIONS_KEY, parseSnapshot, parseSessions, type Entry, type Options, type Result, type Exercise, type SessionRecord } from "./session";

import { TrainingDashboard, difficultyLabels, formatTime } from "./TrainingDashboard";

function exercise(puzzle: Puzzle, now: number): Exercise { return { attemptId: crypto.randomUUID(), puzzle, fen: startPuzzle(puzzle).fen(), index: 1, status: "playing", message: "Encontre o melhor lance.", hint: false, hinted: false, errors: 0, started: now, ended: 0, recorded: false, queued: false, visited: false }; }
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
  const [endReason, setEndReason] = useState<"completed" | "abandoned">("completed");
  const [sessionId, setSessionId] = useState("");
  const [sessionRecords, setSessionRecords] = useState<SessionRecord[]>([]);
  const [loaded, setLoaded] = useState(false);
  // Starting from the custom form (below the fold) must show the whole board.
  // Likewise, completion returns to the dashboard header instead of a stale scroll offset.
  useEffect(() => { document.querySelector(".app-main")?.scrollTo({ top: 0 }); }, [sessionId, finished]);
  const current = items[position];
  const available = useMemo(() => filterPuzzles(puzzles, options), [options]);
  const themes = useMemo(() => Array.from(new Set(puzzles.flatMap(p => p.themes.split(" ")))).sort(), []);
  const legal = useMemo(() => current ? legalMap(current.fen) : new Map<string, string[]>(), [current]);
  useEffect(() => { const id = setTimeout(() => {
    try {
      const savedHistory = parseHistory(localStorage.getItem(STORAGE_KEY));
      setHistory(savedHistory);
      const savedSessions = parseSessions(localStorage.getItem(SESSIONS_KEY));
      const snapshot = parseSnapshot(localStorage.getItem(SESSION_KEY), puzzles);
      if (snapshot) {
        const restored = snapshot.items.map(item => {
          const saved = savedHistory.find(e => e.attemptId === item.attemptId);
          return saved && !item.recorded ? { ...item, status: saved.result === "resolvido" ? "solved" as const : saved.result === "desistiu" ? "givenup" as const : "timeout" as const, recorded: true, ended: Date.parse(saved.date), fen: saved.finalFen ?? item.fen, index: saved.finalIndex ?? item.index, hint: false, message: "Resultado recuperado após a retomada." } : item;
        });
        setOptions(snapshot.options); setActive(snapshot.active); setItems(restored); setPosition(snapshot.position); setSessionStart(snapshot.sessionStart); setSessionId(snapshot.sessionId); setNow(Date.now());
        const existing = savedSessions.find(x => x.id === snapshot.sessionId);
        if (existing) { existing.status = "active"; existing.resumes += 1; }
        else savedSessions.unshift({id: snapshot.sessionId, status: "active", resumes: 1});
        localStorage.setItem(SESSIONS_KEY, JSON.stringify(savedSessions));
      }
      setSessionRecords(savedSessions);
      try { const old: unknown = JSON.parse(localStorage.getItem("vanta.training.history.v1") ?? "[]"); if (Array.isArray(old)) setLegacy(old.filter(e => e && typeof e.id === "string" && typeof e.result === "string" && typeof e.date === "string")); } catch { /* Preserve unreadable legacy data. */ }
    } catch { setStorageError(true); }
    setLoaded(true);
  }, 0); return () => clearTimeout(id); }, []);
  useEffect(() => {
    if (!loaded) return;
    try {
      if (!finished && items.length && sessionId) localStorage.setItem(SESSION_KEY, JSON.stringify({version: 1, sessionId, options, active, items, position, sessionStart}));
      else localStorage.removeItem(SESSION_KEY);
    } catch { const id = setTimeout(() => setStorageError(true), 0); return () => clearTimeout(id); }
  }, [loaded, finished, items, position, options, active, sessionId, sessionStart]);
  function recordSession(id: string, status: SessionRecord["status"]) {
    const prior = status === "active" ? sessionRecords.map(r => r.id !== id && r.status === "active" ? {...r, status: "abandoned" as const} : r) : sessionRecords;
    const next = prior.some(r => r.id === id) ? prior.map(r => r.id === id ? {...r, status} : r) : [{id, status, resumes: 0}, ...prior];
    setSessionRecords(next);
    try { localStorage.setItem(SESSIONS_KEY, JSON.stringify(next)); if (status !== "active") localStorage.removeItem(SESSION_KEY); } catch { setStorageError(true); }
  }
  function endSession(status: "completed" | "abandoned") { if (sessionId) recordSession(sessionId, status); setEndReason(status); setFinished(true); }
  useEffect(() => { if (!current || finished) return; const id = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(id); }, [current, finished]);
  const totalExpired = !!(current && active.total && now >= sessionStart + active.total * 1000);
  const puzzleExpired = !!(current && current.status === "playing" && active.perPuzzle && now >= current.started + active.perPuzzle * 1000);
  function save(entry: Entry) { const next = entry.attemptId && history.some(e => e.attemptId === entry.attemptId) ? history : [entry, ...history]; setHistory(next); try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); setStorageError(false); } catch { setStorageError(true); } }
  function change(updated: Exercise) { setItems(prev => prev.map((item, i) => i === position ? updated : item)); }
  function finishExercise(item: Exercise, result: Result, time: number) {
    if (item.recorded) return;
    const updated: Exercise = { ...item, status: result === "resolvido" ? "solved" : result === "desistiu" ? "givenup" : "timeout", ended: time, recorded: true, hint: false, message: result === "resolvido" ? "Resolvido!" : result === "desistiu" ? "Você desistiu deste problema." : "Tempo esgotado." };
    save({ id: item.puzzle.id, result, date: new Date(time).toISOString(), errors: item.errors, elapsedMs: Math.max(0, time - item.started), rating: item.puzzle.rating, themes: item.puzzle.themes.split(" "), hinted: item.hinted, attemptId: item.attemptId, finalFen: item.fen, finalIndex: item.index });
    change(updated);
  }
  // A timer callback records the result exactly once, rather than persisting during render.
  useEffect(() => { if (!current || finished || (!totalExpired && !puzzleExpired)) return; const id = setTimeout(() => { if (current.status === "playing") finishExercise(current, "tempo esgotado", Math.min(Date.now(), active.total ? sessionStart + active.total * 1000 : Infinity, active.perPuzzle ? current.started + active.perPuzzle * 1000 : Infinity)); if (totalExpired) endSession("completed"); }, 0); return () => clearTimeout(id); });
  function begin(preset?: Options) { const chosen = preset ?? options; const selected = makeQueue(preset ? filterPuzzles(puzzles, chosen) : available, chosen); if (!selected.length) return; const time = Date.now(); const id = crypto.randomUUID(); setSessionId(id); recordSession(id, "active"); setActive({ ...chosen, difficulties: [...chosen.difficulties], themes: [...chosen.themes] }); setItems(selected.map((p, i) => ({ ...exercise(p, time), visited: i === 0 }))); setPosition(0); setSessionStart(time); setNow(time); setFinished(false); }
  function move(m: MoveInput) {
    if (!current || current.status !== "playing" || finished) return;
    const time = Date.now();
    if ((active.total && time >= sessionStart + active.total * 1000) || (active.perPuzzle && time >= current.started + active.perPuzzle * 1000)) { finishExercise(current, "tempo esgotado", time); if (active.total && time >= sessionStart + active.total * 1000) endSession("completed"); return; }
    const result = attempt(current.puzzle, current.fen, current.index, m, current.alternative);
    if (result.kind === "illegal") { change({ ...current, message: "Lance ilegal." }); return; }
    if (result.kind === "wrong") { change({ ...current, errors: current.errors + 1, message: "Lance legal, mas não corresponde à linha publicada nem a uma alternativa comprovada. Tente novamente." }); return; }
    const updated = { ...current, fen: result.fen, index: result.index, alternative: result.kind === "alternative", alternativeHint: result.kind === "alternative" ? result.hint : undefined, alternativeOriginFen: result.kind === "alternative" ? current.fen : undefined, alternativeMove: result.kind === "alternative" ? m.from + m.to + (m.promotion ?? "") : undefined, alternativeIndex: result.kind === "alternative" ? current.index : undefined, hint: false, message: `Correto: ${result.san}${result.reply ? `. Resposta: ${result.reply}` : ""}.` };
    if (result.kind === "solved") finishExercise(updated, "resolvido", time); else change(updated);
  }
  function next() {
    if (!current || current.status === "playing" || finished) return;
    let nextItems = [...items];
    if (active.retryWrong && !current.queued && (current.errors > 0 || current.status !== "solved")) { nextItems[position] = { ...current, queued: true }; nextItems.push(exercise(current.puzzle, Date.now())); }
    let nextPosition = position + 1;
    if (nextPosition >= nextItems.length && active.count === null) { const pool = filterPuzzles(puzzles, active); const round = makeQueue(pool, { ...active, count: pool.length }); nextItems = [...nextItems, ...round.map(p => exercise(p, Date.now()))]; }
    if (nextPosition >= nextItems.length) { setItems(nextItems); endSession("completed"); return; }
    if (!nextItems[nextPosition].visited) nextItems[nextPosition] = { ...nextItems[nextPosition], started: Date.now(), visited: true };
    setItems(nextItems); setPosition(nextPosition); setNow(Date.now());
  }
  if (!loaded) return <div className="page" role="status">Carregando treino…</div>;
  if (!current || finished) return <TrainingDashboard options={options} setOptions={setOptions} available={available.length} themes={themes} history={history} legacy={legacy} sessions={sessionRecords} storageError={storageError} finished={finished} endReason={endReason} onBegin={begin} />;
  const initial = startPuzzle(current.puzzle); const solution = current.puzzle.moves.split(" "); const hintMove = current.alternative ? current.alternativeHint : solution[current.index];
  return <Workspace board={<Board fen={current.fen} orientation={initial.turn()} legalMoves={legal} movableColor={current.status === "playing" ? initial.turn() : null} onMove={move} onInvalid={() => change({ ...current, message: "Lance ilegal." })} label="Tabuleiro de treino" arrows={current.hint && current.status === "playing" && hintMove ? [{from: hintMove.slice(0,2),to: hintMove.slice(2,4)}] : []} />} panel={<div className="training-exercise overflow-y-auto flex flex-col gap-4"><div><p className="eyebrow">TREINO · {position+1}/{active.count === null ? "∞" : items.length}</p><h1 className="display text-3xl">Solução de problemas</h1><p className="text-faint text-sm mt-2">{difficultyLabels[band(current.puzzle.rating)]} · rating {current.puzzle.rating} · jogam {initial.turn() === "w" ? "as brancas" : "as pretas"}</p></div><p className="training-feedback" data-status={current.status} aria-live="polite">{current.message}</p>{storageError && <p role="alert">Não foi possível salvar a sessão ou o progresso neste navegador.</p>}<p className="text-sm">Erros: {current.errors}</p>{active.perPuzzle > 0 && current.status === "playing" && <p>Tempo do problema: {formatTime(current.started + active.perPuzzle * 1000 - now)}</p>}{active.total > 0 && <p>Tempo total: {formatTime(sessionStart + active.total * 1000 - now)}</p>}
    <div className="training-exercise-actions">{active.hints && <button className="btn btn-outline btn-sm" disabled={current.status !== "playing"} onClick={() => change({ ...current, hint: true, hinted: true })}>Dica</button>}<button className="btn btn-outline btn-sm" disabled={current.status !== "playing"} onClick={() => finishExercise(current,"desistiu",Date.now())}>Desistir</button>{active.reveal && <button className="btn btn-outline btn-sm" disabled={current.status !== "playing"} onClick={() => finishExercise(current,"desistiu",Date.now())}>Revelar solução</button>}<button className="btn btn-outline btn-sm" onClick={() => { const reset = exercise(current.puzzle, Date.now()); change({ ...reset, visited: true, started: current.status === "playing" ? current.started : reset.started, errors: current.status === "playing" ? current.errors : 0, hinted: current.status === "playing" && current.hinted }); }}>Reiniciar</button><button className="btn btn-outline btn-sm" disabled={position === 0} onClick={() => setPosition(position-1)}>Voltar</button><button className="btn btn-primary btn-sm" disabled={current.status === "playing"} onClick={next}>{active.count !== null && position+1 >= items.length && !(active.retryWrong && !current.queued && (current.errors > 0 || current.status !== "solved")) ? "Concluir sessão" : "Próximo"}</button><button className="btn btn-ghost btn-sm" onClick={() => endSession("abandoned")}>Encerrar sessão</button></div>
    {active.reveal && current.status !== "playing" && <div className="training-solution text-sm"><p>Linha publicada pela fonte: {solutionMoves(current.puzzle).join(" · ")}</p>{current.alternative && current.alternativeOriginFen && current.alternativeMove && <p>Alternativa calculada e comprovada: {alternativeLine(current.puzzle,current.alternativeOriginFen,current.alternativeIndex ?? 1,current.alternativeMove) ?? "não disponível"} (mate forçado em duas jogadas após verificar todas as defesas legais).</p>}<p className="mt-2">Consequências calculadas pelas regras:</p><ul>{solutionFacts(current.puzzle).map((fact,i) => <li key={i}>{fact}</li>)}</ul><p className="text-faint mt-2">Temas: {current.puzzle.themes}. A fonte não fornece explicação textual nem todas as defesas; captura, promoção e xeque são calculados pelas regras.</p><a className="underline" href={`https://lichess.org/training/${current.puzzle.id}`}>Ver problema no Lichess ↗</a></div>}</div>} />;
}
