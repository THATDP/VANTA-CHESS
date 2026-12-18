"use client";
import { useEffect, useMemo, useState } from "react";
import { Board } from "@/components/board/Board";
import { Workspace } from "@/components/layout/Workspace";
import type { MoveInput } from "@/core/chess/types";
import { attempt, band, bands, legalMap, puzzles, startPuzzle, type Puzzle } from "./engine";

type Entry = { id: string; result: "resolvido" | "desistiu" | "tempo esgotado"; date: string };
const KEY = "vanta.training.history.v1";
function readHistory(): Entry[] { try { const x = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(x) ? x.filter((e) => e && typeof e.id === "string" && typeof e.result === "string" && typeof e.date === "string").slice(0, 100) : []; } catch { return []; } }
export function TrainingView() {
  const [difficulty, setDifficulty] = useState(0);
  const [theme, setTheme] = useState("todos");
  const [count, setCount] = useState(5);
  const [seconds, setSeconds] = useState(0);
  const [session, setSession] = useState<Puzzle[]>([]);
  const [position, setPosition] = useState(0);
  const [fen, setFen] = useState("");
  const [index, setIndex] = useState(1);
  const [status, setStatus] = useState<"playing" | "solved" | "givenup" | "timeout">("playing");
  const [message, setMessage] = useState("");
  const [hint, setHint] = useState(false);
  const [history, setHistory] = useState<Entry[]>([]);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(0);
  const puzzle = session[position];
  const available = puzzles.filter(p => band(p.rating) === difficulty && (theme === "todos" || p.themes.split(" ").includes(theme)));
  const themes = Array.from(new Set(puzzles.flatMap(p => p.themes.split(" ")))).sort();
  const legal = useMemo(() => fen ? legalMap(fen) : new Map<string, string[]>(), [fen]);
  useEffect(() => { const timer = setTimeout(() => setHistory(readHistory()), 0); return () => clearTimeout(timer); }, []);
  useEffect(() => { if (!deadline || status !== "playing" || !puzzle) return; const timer = setInterval(() => { const time = Date.now(); setNow(time); if (time >= deadline) { clearInterval(timer); setStatus("timeout"); setMessage("Tempo esgotado."); record(puzzle.id, "tempo esgotado"); } }, 250); return () => clearInterval(timer); }, [deadline, status, puzzle]);
  function record(id: string, result: Entry["result"]) { setHistory(prev => { const next = [{id, result, date: new Date().toISOString()}, ...prev].slice(0,100); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* Storage can be unavailable. */ } return next; }); }
  function load(p: Puzzle) { const chess = startPuzzle(p); setFen(chess.fen()); setIndex(1); setStatus("playing"); setMessage("Encontre o melhor lance."); setHint(false); const time = Date.now(); setNow(time); setDeadline(seconds ? time + seconds * 1000 : 0); }
  function begin() { const list = [...available].sort(() => Math.random() - 0.5).slice(0,count); if (!list.length) return; setSession(list); setPosition(0); load(list[0]); }
  function move(m: MoveInput) { if (!puzzle || status !== "playing") return; if (deadline && Date.now() >= deadline) { setStatus("timeout"); setMessage("Tempo esgotado."); record(puzzle.id, "tempo esgotado"); return; } const result = attempt(puzzle, fen, index, m); if (result.kind === "wrong" || result.kind === "illegal") { setMessage("Esse lance não corresponde à linha da solução. Tente novamente."); return; } setFen(result.fen); setIndex(result.index); setHint(false); setMessage(result.kind === "solved" ? `Resolvido! ${result.san}${result.reply ? `, ${result.reply}` : ""}.` : `Correto: ${result.san}. Resposta: ${result.reply}.`); if (result.kind === "solved") { setStatus("solved"); record(puzzle.id, "resolvido"); } }
  if (!puzzle) return <div className="page"><p className="text-faint">TREINO</p><h1 className="display text-4xl mt-2">Solução de problemas</h1><p className="mt-3 text-faint">Pratique com posições reais da base Lichess. Escolha uma dificuldade e comece uma sessão.</p><div className="mt-6 flex flex-col gap-4 max-w-md">
    <label>Dificuldade <select className="input mt-1" value={difficulty} onChange={e => setDifficulty(Number(e.target.value))}>{bands.map((b,i) => <option key={b} value={i}>{b} ({["abaixo de 1200", "1200–1599", "1600–1999", "2000+"][i]})</option>)}</select></label>
    <label>Tema <select className="input mt-1" value={theme} onChange={e => setTheme(e.target.value)}><option value="todos">Todos</option>{themes.map(t => <option key={t}>{t}</option>)}</select></label>
    <label>Quantidade <input className="input mt-1" type="number" min="1" max="99" value={count} onChange={e => setCount(Math.max(1, Math.min(99, Number(e.target.value) || 1)))} /></label>
    <label>Tempo por problema <select className="input mt-1" value={seconds} onChange={e => setSeconds(Number(e.target.value))}><option value="0">Sem limite</option><option value="60">1 minuto</option><option value="180">3 minutos</option><option value="300">5 minutos</option></select></label>
    <p className="text-faint text-sm">{available.length} disponíveis; a sessão terá até {Math.min(count,available.length)} problemas.</p><button className="btn btn-primary" onClick={begin} disabled={!available.length}>Começar</button>
    <p className="text-faint text-sm">Progresso salvo apenas neste navegador, sem sincronização. Puzzles: <a href="https://database.lichess.org/" className="underline">Lichess, CC0</a>. Outras linhas equivalentes só são aceitas quando resultam em mate imediato.</p>
    <h2 className="text-lg">Histórico recente</h2>{history.length ? <ul>{history.slice(0,10).map((h,i) => <li key={i} className="text-sm text-faint">{h.id} · {h.result} · {new Date(h.date).toLocaleDateString("pt-BR")}</li>)}</ul> : <p className="text-faint text-sm">Nenhuma tentativa registrada.</p>}
  </div></div>;
  const initial = startPuzzle(puzzle); const solution = puzzle.moves.split(" ");
  return <Workspace board={<Board fen={fen} orientation={initial.turn()} legalMoves={legal} movableColor={status === "playing" ? initial.turn() : null} onMove={move} label="Tabuleiro de treino" arrows={hint && status === "playing" ? [{from: solution[index].slice(0,2),to: solution[index].slice(2,4)}] : []} />} panel={<div className="overflow-y-auto flex flex-col gap-4"><div><p className="text-faint text-sm">TREINO · {position+1}/{session.length}</p><h1 className="display text-3xl">Solução de problemas</h1><p className="text-faint text-sm mt-2">{bands[band(puzzle.rating)]} · rating {puzzle.rating} · jogam {initial.turn() === "w" ? "as brancas" : "as pretas"}</p></div><p aria-live="polite">{message}</p>{deadline > 0 && status === "playing" && <p>Tempo: {Math.max(0,Math.ceil((deadline-now)/1000))} s</p>}<div className="flex flex-wrap gap-2"><button className="btn btn-outline btn-sm" disabled={status !== "playing"} onClick={() => setHint(true)}>Dica</button><button className="btn btn-outline btn-sm" disabled={status !== "playing"} onClick={() => {setStatus("givenup"); setMessage("Solução revelada abaixo."); record(puzzle.id,"desistiu");}}>Desistir</button><button className="btn btn-outline btn-sm" onClick={() => load(puzzle)}>Reiniciar</button><button className="btn btn-primary btn-sm" onClick={() => {if (position+1 < session.length) {setPosition(position+1); load(session[position+1]);} else setSession([]);}}>{position+1 < session.length ? "Próximo" : "Finalizar"}</button><button className="btn btn-ghost btn-sm" onClick={() => setSession([])}>Configurar</button></div>{status !== "playing" && <div className="text-sm"><p>Linha publicada: {solution.slice(1).join(" ")}</p><p className="text-faint mt-2">Temas: {puzzle.themes}. A linha mostra a continuação principal, não uma análise de todas as defesas.</p><a className="underline" href={`https://lichess.org/training/${puzzle.id}`}>Ver problema no Lichess ↗</a></div>}</div>} />;
}
