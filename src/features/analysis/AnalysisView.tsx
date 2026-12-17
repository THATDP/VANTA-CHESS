"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ROOT,
  addMove,
  addUci,
  createTree,
  lastOfLine,
  mainline,
  pathTo,
  promoteVariation,
  removeNode,
  treeFromMoves,
  treeToPgn,
  type MoveTree,
} from "@/analysis/tree";
import { playSound, soundForMove } from "@/audio/sound";
import { Board } from "@/components/board/Board";
import { EngineLines, EngineStatusChip } from "@/components/game/EngineLines";
import { EvalBar } from "@/components/game/EvalBar";
import { EvalGraph } from "@/components/game/EvalGraph";
import { Workspace } from "@/components/layout/Workspace";
import { useUi } from "@/components/providers/AppProviders";
import { Modal, Switch } from "@/components/ui/controls";
import { Icon, type IconName } from "@/components/ui/Icon";
import { formatMove } from "@/core/chess/notation";
import { pgnDate, parsePgn, type PgnHeaders } from "@/core/chess/pgn";
import {
  START_FEN,
  findKing,
  isValidFen,
  legalTargets,
  turnOf,
  uciLineToSan,
} from "@/core/chess/position";
import type { Color, GameResult, MoveInput } from "@/core/chess/types";
import { opposite } from "@/core/chess/types";
import { engine } from "@/engine/client";
import {
  QUALITY_LABEL,
  describeScore,
  formatScore,
  judgeMove,
  moveAccuracy,
  type MoveJudgement,
} from "@/engine/eval";
import { evaluatePosition, getCachedEval, terminalScore, type PositionEval } from "@/engine/review";
import {
  reviewGame,
  buildRetryPrompts,
  graphQuality,
  verdictLabel,
  type GameReview,
  type RetryPrompt,
  type ReviewMove,
  type ReviewVerdict,
} from "@/analysis/gameReview";
import { GameReviewPanel } from "./GameReviewPanel";
import { RetryTrainer } from "./RetryTrainer";
import { DetailedMoveTable, type DetailCell, type DetailRow } from "./DetailedMoveTable";
import type { Score } from "@/engine/uci";
import { outcomeOfFen } from "@/core/chess/position";
import { useAnalysis, useEngineSnapshot } from "@/hooks/useAnalysis";
import { useNavKeys, useShortcut } from "@/hooks/useShortcuts";
import { setSection, useSettings } from "@/settings/store";
import type { AnalysisFocus, AnalysisMode } from "@/settings/types";
import { gameRepository, storedFromParsed, type StoredGame } from "@/storage/games";
import { copyText, downloadText, pickFile } from "@/utils/files";
import { takeHandoff } from "@/utils/handoff";
import { TreeMoveList } from "./TreeMoveList";

interface Source {
  title: string;
  headers: PgnHeaders;
  result: GameResult;
  orientation: Color;
  savedId?: string;
  /** FEN before the first move (standard start unless imported otherwise). */
  startFen?: string;
}

const FREE_SOURCE: Source = {
  title: "Posição livre",
  headers: { Event: "Análise VANTA CHESS", Site: "VANTA CHESS" },
  result: "*",
  orientation: "w",
};

const FOCUS_OPTIONS: { id: AnalysisFocus; label: string; icon: IconName; hint: string }[] = [
  { id: "balanced", label: "Equilibrado", icon: "sidebar", hint: "Tabuleiro, gráfico, tabela e motor em distribuição equilibrada" },
  { id: "graph", label: "Gráfico", icon: "analysis", hint: "Gráfico ampliado, momentos críticos em destaque e navegação por clique" },
  { id: "moves", label: "Lances", icon: "list", hint: "Tabela expandida com classificações, avaliações e diferenças" },
  { id: "board", label: "Tabuleiro", icon: "board", hint: "Tabuleiro maior com variações e linhas do motor em destaque" },
];

function looksLikeFen(t: string): boolean {
  const s = t.trim();
  return !s.includes("[") && s.split("/").length === 8 && s.split(/\s+/).length >= 2;
}

export function AnalysisView() {
  const settings = useSettings();
  const ui = useUi();
  const params = useSearchParams();
  const engineSnap = useEngineSnapshot();
  const es = settings.engine;
  // Preferências persistidas: tipo de análise e modo de foco (infra de settings).
  const mode: AnalysisMode = settings.analysis.mode;
  const focus: AnalysisFocus = settings.analysis.focus;
  const setMode = (next: AnalysisMode) => setSection("analysis", { mode: next });
  const setFocus = (next: AnalysisFocus) => setSection("analysis", { focus: next });

  const [tree, setTree] = useState<MoveTree>(() => createTree());
  const [nodeId, setNodeId] = useState(ROOT);
  const [source, setSource] = useState<Source>(FREE_SOURCE);
  const [flip, setFlip] = useState(false);
  const [engineOn, setEngineOn] = useState(es.autoAnalyze);
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [autoplay, setAutoplay] = useState(false);
  const [evals, setEvals] = useState<Record<number, PositionEval>>({});
  const [review, setReview] = useState<{ running: boolean; done: number; total: number } | null>(null);
  const [gameReview, setGameReview] = useState<GameReview | null>(null);
  const [retryIndex, setRetryIndex] = useState<number | null>(null);
  const reviewSignal = useRef({ cancelled: false });

  const node = tree.nodes[nodeId] ?? tree.nodes[ROOT];
  const fen = node.fen;
  const legal = useMemo(() => legalTargets(fen), [fen]);
  const path = useMemo(() => pathTo(tree, node.id), [tree, node.id]);
  // mainline inclui a posição inicial; aqui os índices representam apenas lances.
  const main = useMemo(() => mainline(tree).slice(1), [tree]);
  const mainSignature = [tree.nodes[ROOT].fen, ...main.map((id) => `${id}:${tree.nodes[id].fen}`)].join("|");
  const reviewedLine = useRef(mainSignature);
  useEffect(() => {
    if (reviewedLine.current === mainSignature) return;
    reviewedLine.current = mainSignature;
    reviewSignal.current.cancelled = true;
    setEvals({});
    setReview(null);
    setGameReview(null);
    setRetryIndex(null);
  }, [mainSignature]);
  const orientation: Color = flip ? opposite(source.orientation) : source.orientation;

  const analysis = useAnalysis(
    fen,
    engineOn,
    { depth: es.analysisDepth, movetime: es.analysisMoveTime, multiPv: es.multiPv, hashMb: es.hashMb },
    retry,
  );
  const terminalOutcome = analysis.terminal ? outcomeOfFen(fen) : null;
  const cached = getCachedEval(fen, es.multiPv);
  const topLine = analysis.lines[0] ?? cached?.lines[0];
  const currentScore: Score | null = terminalOutcome
    ? terminalScore(terminalOutcome)
    : (topLine?.score ?? evals[node.id]?.score ?? null);

  /* ─────── carregar partidas ─────── */
  const loadGame = useCallback(
    (p: { startFen: string; moves: import("@/core/chess/types").MoveRecord[]; headers: PgnHeaders; result: GameResult; title: string; orientation?: Color; savedId?: string }) => {
      reviewSignal.current.cancelled = true;
      const t = treeFromMoves(p.startFen, p.moves);
      setTree(t);
      setNodeId(ROOT);
      setEvals({});
      setReview(null);
      setGameReview(null);
      setRetryIndex(null);
      setFlip(false);
      setSource({ title: p.title, headers: p.headers, result: p.result, orientation: p.orientation ?? "w", savedId: p.savedId, startFen: p.startFen });
    },
    [],
  );

  const gameParam = params.get("game");
  const fromHandoff = params.get("from") === "handoff";
  useEffect(() => {
    let alive = true;
    const run = async () => {
      if (gameParam) {
        setLoading(true);
        try {
          const g = await gameRepository.get(gameParam);
          if (!alive) return;
          if (!g) {
            ui.toast("Partida não encontrada no histórico.", "error");
            return;
          }
          const parsed = parsePgn(g.pgn)[0];
          if (!parsed) throw new Error("PGN inválido");
          loadGame({
            ...parsed,
            title: `${g.white} × ${g.black}`,
            orientation: g.playerColor ?? "w",
            savedId: g.id,
          });
        } catch {
          if (alive) ui.toast("Não foi possível abrir a partida.", "error");
        } finally {
          if (alive) setLoading(false);
        }
      } else if (fromHandoff) {
        const pgn = takeHandoff();
        if (!pgn || !alive) return;
        const parsed = parsePgn(pgn)[0];
        if (parsed) {
          loadGame({
            ...parsed,
            title: `${parsed.headers.White ?? "Brancas"} × ${parsed.headers.Black ?? "Pretas"}`,
            orientation: "w",
          });
          setNodeId(lastOfLine(treeFromMoves(parsed.startFen, parsed.moves), ROOT));
        }
      }
    };
    void run();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameParam, fromHandoff]);

  /* ─────── navegação ─────── */
  const goTo = useCallback(
    (id: number, silent = false) => {
      const n = tree.nodes[id];
      if (!n) return;
      setNodeId(id);
      if (!silent && n.move) playSound(soundForMove(n.move));
    },
    [tree],
  );
  const stepBack = () => node.parent !== null && goTo(node.parent);
  const stepForward = () => node.children[0] !== undefined && goTo(node.children[0]);

  useNavKeys({
    prev: stepBack,
    next: stepForward,
    first: () => goTo(ROOT, true),
    last: () => goTo(lastOfLine(tree, node.id), true),
    toggle: () => setAutoplay((a) => !a),
  });
  useShortcut("flip", () => setFlip((f) => !f));
  useShortcut("toggleEngine", () => setEngineOn((e) => !e));

  useEffect(() => {
    if (!autoplay) return;
    const id = setInterval(() => {
      setNodeId((cur) => {
        const next = tree.nodes[cur]?.children[0];
        if (next === undefined) {
          setAutoplay(false);
          return cur;
        }
        const m = tree.nodes[next].move;
        if (m) playSound(soundForMove(m));
        return next;
      });
    }, 900);
    return () => clearInterval(id);
  }, [autoplay, tree]);

  const onMove = useCallback(
    (input: MoveInput) => {
      const r = addMove(tree, node.id, input);
      if (!r) return playSound("error");
      setTree(r.tree);
      setNodeId(r.id);
      const m = r.tree.nodes[r.id].move;
      if (m) playSound(soundForMove(m));
    },
    [tree, node.id],
  );

  const playUci = useCallback(
    (uci: string) => {
      const r = addUci(tree, node.id, uci);
      if (!r) return;
      setTree(r.tree);
      setNodeId(r.id);
      const m = r.tree.nodes[r.id].move;
      if (m) playSound(soundForMove(m));
    },
    [tree, node.id],
  );

  /* ─────── revisão da partida ─────── */
  const startReview = async () => {
    if (main.length < 1) return;
    const sig = { cancelled: false };
    reviewSignal.current.cancelled = true;
    reviewSignal.current = sig;
    setEngineOn(false);
    setReview({ running: true, done: 0, total: main.length + 1 });
    setGameReview(null);
    setRetryIndex(null);
    const collected: Record<number, PositionEval> = {};
    try {
      // The root of the tree is the position before the first mainline move.
      const rootEval = await evaluatePosition(
        tree.nodes[ROOT].fen,
        { depth: es.reviewDepth, movetime: 2000, hashMb: es.hashMb },
        sig,
      );
      if (rootEval && !sig.cancelled) {
        collected[ROOT] = rootEval;
        setEvals((prev) => ({ ...prev, [ROOT]: rootEval }));
        setReview({ running: true, done: 1, total: main.length + 1 });
      }
      for (let i = 0; i < main.length; i++) {
        if (sig.cancelled) break;
        const id = main[i];
        const ev = await evaluatePosition(
          tree.nodes[id].fen,
          { depth: es.reviewDepth, movetime: 2000, hashMb: es.hashMb },
          sig,
        );
        if (!ev || sig.cancelled) break;
        collected[id] = ev;
        setEvals((prev) => ({ ...prev, [id]: ev }));
        setReview({ running: true, done: i + 2, total: main.length + 1 });
      }
      if (!sig.cancelled) {
        const movesForReview = main.map((id) => tree.nodes[id].move).filter(Boolean) as import("@/core/chess/types").MoveRecord[];
        if (movesForReview.length === main.length && main.length > 0) {
          const startFen = tree.nodes[ROOT].fen;
          const fenBefore = main.map((_, index) => tree.nodes[index === 0 ? ROOT : main[index - 1]].fen);
          // Engine evals indexed by ply: 0 = before the first move, i = after ply i.
          const evalsByPly: Record<number, PositionEval> = {};
          if (collected[ROOT]) evalsByPly[0] = collected[ROOT];
          for (let i = 0; i < main.length; i++) {
            const ev = collected[main[i]];
            if (ev) evalsByPly[i + 1] = ev;
          }
          const evalsByIndex = Array.from({ length: movesForReview.length + 1 }, (_, index) => {
            const entry = evalsByPly[index];
            return entry ? { score: entry.score, best: entry.best } : null;
          });
          const built = reviewGame({
            moves: movesForReview,
            evals: evalsByIndex,
            result: source.result,
            startFen,
            resolveSan: (ply, uci) => uciLineToSan(fenBefore[ply - 1] ?? startFen, [uci], 1)[0] ?? null,
          });
          setGameReview(built);
        }
      }
    } catch (e) {
      ui.toast(e instanceof Error ? e.message : "A revisão falhou.", "error");
    }
    setReview((r) => (r ? { ...r, running: false } : r));
  };
  const stopReview = () => {
    reviewSignal.current.cancelled = true;
    engine.stop();
  };
  useEffect(() => {
    const sig = reviewSignal;
    return () => {
      sig.current.cancelled = true;
    };
  }, []);

  const judgements = useMemo(() => {
    const out: Record<number, MoveJudgement> = {};
    for (const id of main) {
      const n = tree.nodes[id];
      if (n.parent === null || !n.move) continue;
      const a = evals[n.parent];
      const b = evals[id];
      if (!a || !b) continue;
      out[id] = judgeMove(a.score, b.score, n.move.color, n.move.uci, a.best);
    }
    return out;
  }, [main, tree, evals]);

  const quality = useCallback((id: number) => judgements[id]?.quality, [judgements]);
  const reviewed = Object.keys(judgements).length > 0;

  const summary = useMemo(() => {
    const s = {
      w: { acc: 0, n: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
      b: { acc: 0, n: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    };
    for (const id of main) {
      const j = judgements[id];
      const m = tree.nodes[id].move;
      if (!j || !m) continue;
      const side = s[m.color];
      side.n += 1;
      side.acc += moveAccuracy(j.loss);
      if (j.quality === "inaccuracy" || j.quality === "mistake" || j.quality === "blunder") side[j.quality] += 1;
    }
    return s;
  }, [main, tree, judgements]);

  const critical = useMemo(
    () => main.filter((id) => judgements[id] && (judgements[id].quality === "mistake" || judgements[id].quality === "blunder")),
    [main, judgements],
  );

  const graphEvals = useMemo(() => [evals[ROOT]?.score ?? null, ...main.map((id) => evals[id]?.score ?? null)], [main, evals]);
  const graphCurrent = Math.max(0, main.indexOf(node.id) + 1);

  const reviewMoves = useMemo(
    () => main.map((id) => tree.nodes[id].move).filter(Boolean) as import("@/core/chess/types").MoveRecord[],
    [main, tree],
  );
  const retryPrompts = useMemo<RetryPrompt[]>(() => {
    if (!gameReview) return [];
    return buildRetryPrompts(gameReview, reviewMoves, tree.nodes[ROOT].fen);
  }, [gameReview, reviewMoves, tree]);
  const currentPly = node.id === ROOT ? 0 : main.indexOf(node.id) + 1;
  const goToPly = useCallback(
    (ply: number) => {
      if (ply <= 0) {
        goTo(ROOT, true);
        return;
      }
      const id = main[ply - 1];
      if (id !== undefined) goTo(id, true);
    },
    [goTo, main],
  );

  // Classificações do Game Review indexadas por ply e por nó da linha principal.
  const reviewByPly = useMemo(() => {
    const map = new Map<number, ReviewMove>();
    if (gameReview) for (const item of gameReview.moves) map.set(item.ply, item);
    return map;
  }, [gameReview]);
  const verdictById = useMemo(() => {
    const map: Record<number, ReviewVerdict> = {};
    for (const item of reviewByPly.values()) {
      const id = main[item.ply - 1];
      if (id !== undefined) map[id] = item.verdict;
    }
    return map;
  }, [reviewByPly, main]);
  const verdictFor = useCallback((id: number) => verdictById[id], [verdictById]);

  /* ─────── anotação do lance atual ─────── */
  const myJudgement = judgements[node.id];
  const parentJudgement = node.parent !== null ? judgements[node.parent] : undefined;
  const bestForParent = node.parent !== null ? evals[node.parent]?.best : null;
  const bestSanForParent =
    node.parent !== null && bestForParent ? uciLineToSan(tree.nodes[node.parent].fen, [bestForParent], 1)[0] : null;
  const opportunity =
    parentJudgement && (parentJudgement.quality === "mistake" || parentJudgement.quality === "blunder")
      ? (evals[node.id]?.best ?? analysis.lines[0]?.pv[0] ?? null)
      : null;

  /* ─────── ações ─────── */
  const buildPgn = () =>
    treeToPgn(
      tree,
      { ...source.headers, Date: source.headers.Date ?? pgnDate(Date.now()) },
      source.result,
    );

  const doImport = (text: string) => {
    const t = text.trim();
    if (!t) return ui.toast("Cole um PGN ou uma FEN primeiro.", "error");
    if (looksLikeFen(t)) {
      if (!isValidFen(t)) return ui.toast("FEN inválida.", "error");
      reviewSignal.current.cancelled = true;
      setTree(createTree(t));
      setNodeId(ROOT);
      setEvals({});
      setReview(null);
      setSource({ ...FREE_SOURCE, orientation: turnOf(t) });
      setImportOpen(false);
      ui.toast("Posição carregada.", "success");
      return;
    }
    const games = parsePgn(t);
    if (games.length === 0) return ui.toast("Não foi possível ler esse PGN. Verifique o formato.", "error");
    const g = games[0];
    loadGame({ ...g, title: `${g.headers.White ?? "Brancas"} × ${g.headers.Black ?? "Pretas"}` });
    setImportOpen(false);
    setImportText("");
    ui.toast(games.length > 1 ? `PGN carregado (1 de ${games.length} partidas).` : "PGN carregado.", "success");
  };

  const onFile = async () => {
    const f = await pickFile(".pgn,.txt,text/plain");
    if (!f) return;
    try {
      setImportText(await f.text());
    } catch {
      ui.toast("Não foi possível ler o arquivo.", "error");
    }
  };

  const saveToHistory = async () => {
    const parsed = parsePgn(buildPgn())[0];
    if (!parsed) return ui.toast("Nada para salvar: a linha principal está vazia.", "error");
    try {
      await gameRepository.save(storedFromParsed(parsed) as StoredGame);
      ui.toast("Salvo no histórico.", "success");
    } catch {
      ui.toast("Falha ao salvar no histórico.", "error");
    }
  };

  const isVariation = node.parent !== null && tree.nodes[node.parent].children[0] !== node.id;
  const canDelete = node.id !== ROOT;
  const activeRetry = retryIndex !== null ? retryPrompts[retryIndex] ?? null : null;

  const sideInfo = (c: Color) => {
    const h = source.headers;
    const nm = c === "w" ? (h.White ?? "Brancas") : (h.Black ?? "Pretas");
    const elo = c === "w" ? h.WhiteElo : h.BlackElo;
    return { name: nm, elo };
  };
  const bar = (c: Color) => {
    const i = sideInfo(c);
    return (
      <div className="player-strip">
        <span
          className="grid h-8 w-8 flex-none place-items-center rounded-lg text-xs font-semibold"
          style={{
            background: c === "w" ? "#ecebe6" : "#1a1b1d",
            color: c === "w" ? "#1a1b1d" : "#ecebe6",
            border: "1px solid var(--line)",
          }}
        >
          {c === "w" ? "B" : "P"}
        </span>
        <span className="truncate text-sm font-medium">{i.name}</span>
        {i.elo && <span className="num text-xs text-faint">{i.elo}</span>}
        {summary[c].n > 0 && (
          <span className="ml-auto text-xs text-dim">
            Precisão <span className="num font-semibold text-ink">{Math.round(summary[c].acc / summary[c].n)}%</span>
          </span>
        )}
      </div>
    );
  };

  const arrows =
    es.showBestArrow && engineOn && analysis.lines[0]?.pv[0]
      ? (() => {
          const u = analysis.lines[0].pv[0];
          return [{ from: u.slice(0, 2), to: u.slice(2, 4) }];
        })()
      : [];

  const engineError = analysis.error ?? (engineSnap.status === "error" ? engineSnap.error : null);
  const searching = engineOn && !analysis.done && !analysis.terminal && !engineError;

  /* ─────── blocos reutilizados pelos dois modos de análise ─────── */
  const headerBlock = (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Análise</p>
          <h1 className="display mt-1 truncate text-[1.75rem] leading-none">{source.title}</h1>
        </div>
        <EngineStatusChip snapshot={engineSnap} searching={searching} />
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <div className="seg" role="radiogroup" aria-label="Tipo de análise">
          <button type="button" role="radio" aria-checked={mode === "simple"} onClick={() => setMode("simple")}>
            Simples
          </button>
          <button type="button" role="radio" aria-checked={mode === "detailed"} onClick={() => setMode("detailed")}>
            Detalhada
          </button>
        </div>
        {mode === "detailed" && (
          <div className="seg seg-icons" role="radiogroup" aria-label="Modo de foco">
            {FOCUS_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={focus === option.id}
                aria-label={option.label}
                title={option.hint}
                onClick={() => setFocus(option.id)}
              >
                <Icon name={option.icon} size={14} />
                <span className="seg-label">{option.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );

  const engineBlock = (
    <section className="detail-engine rounded-2xl bg-raised p-3" aria-label="Motor Stockfish">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-baseline gap-2">
              <span className="engine-score num text-[1.75rem] font-semibold leading-none">
                {currentScore ? formatScore(currentScore, es.evalUnit) : "—"}
              </span>
              {topLine && !terminalOutcome && (
                <span className="num text-xs text-faint">
                  profundidade {topLine.depth}
                  {searching && " · analisando"}
                </span>
              )}
            </div>
            <p className="mt-1 truncate text-xs text-dim">
              {terminalOutcome
                ? terminalOutcome.termination === "checkmate"
                  ? "Xeque-mate"
                  : "Posição de empate"
                : currentScore
                  ? describeScore(currentScore, es.evalUnit)
                  : engineOn
                    ? "Aguardando o motor…"
                    : "Motor desligado"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-faint">{engineOn ? "Ligado" : "Desligado"}</span>
            <Switch checked={engineOn} onChange={setEngineOn} label="Ligar análise do Stockfish" />
          </div>
        </div>
        {engineError && (
          <div role="alert" className="mt-3 flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 p-2.5 text-xs">
            <Icon name="alert" size={16} className="mt-0.5 flex-none text-danger" />
            <div>
              <p>{engineError}</p>
              <button
                type="button"
                className="btn btn-sm btn-outline mt-2"
                onClick={() => {
                  engine.reset();
                  setRetry((r) => r + 1);
                }}
              >
                <Icon name="refresh" size={16} /> Tentar novamente
              </button>
            </div>
          </div>
        )}
        {es.showEngineLines && analysis.lines.length > 0 && (
          <div className="engine-lines mt-2">
            <EngineLines fen={fen} lines={analysis.lines} unit={es.evalUnit} onPlay={playUci} />
          </div>
        )}
        {engineOn && engineSnap.status === "loading" && (
          <p className="mt-2 flex items-center gap-2 text-xs text-dim">
            <span className="spinner" /> Carregando o Stockfish (≈2 MB)…
          </p>
        )}
        {(myJudgement || opportunity) && (
          <div className="mt-2 rounded-xl bg-elev px-3 py-2 text-xs leading-relaxed">
            {myJudgement && node.move && (
              <p>
                <span className={`font-semibold q-${myJudgement.quality}`}>{QUALITY_LABEL[myJudgement.quality]}</span>
                {myJudgement.quality !== "best" && myJudgement.quality !== "good" && bestSanForParent && (
                  <>
                    {" "}
                    — o melhor era{" "}
                    <button type="button" className="font-semibold text-accent underline-offset-2 hover:underline" onClick={() => {
                      const r = node.parent !== null && bestForParent ? addUci(tree, node.parent, bestForParent) : null;
                      if (r) {
                        setTree(r.tree);
                        setNodeId(r.id);
                      }
                    }}>
                      {bestSanForParent}
                    </button>
                    .
                  </>
                )}
              </p>
            )}
            {opportunity && (
              <p className="mt-0.5">
                <span className="font-semibold text-ok">Oportunidade</span> — o adversário errou. Melhor lance:{" "}
                <button type="button" className="font-semibold text-accent hover:underline" onClick={() => playUci(opportunity)}>
                  {uciLineToSan(fen, [opportunity], 1)[0] ?? opportunity}
                </button>
              </p>
            )}
          </div>
        )}
    </section>
  );

  const movesBlock = (
    <section className="flex min-h-[9rem] flex-1 flex-col rounded-2xl bg-raised" aria-label="Lances">
      <div className="min-h-0 flex-1" style={{ minHeight: "9rem" }}>
        <TreeMoveList
          tree={tree}
          current={node.id}
          onSelect={goTo}
          notation={settings.gameplay.notation}
          quality={quality}
          verdict={verdictFor}
        />
      </div>
        {(isVariation || canDelete) && node.move && (
          <div className="flex items-center gap-1.5 border-t border-line px-2 py-1.5 text-xs text-dim">
            <Icon name="branch" size={14} />
            <span className="mr-auto truncate">{formatMove(node.move, settings.gameplay.notation)}</span>
            {isVariation && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTree(promoteVariation(tree, node.id))}>
                Tornar principal
              </button>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                const parent = node.parent as number;
                setTree(removeNode(tree, node.id));
                setNodeId(parent);
              }}
            >
              <Icon name="trash" size={14} /> Excluir daqui
            </button>
          </div>
        )}
    </section>
  );

  const navBlock = (
    <div className="flex items-center justify-between gap-1">
        <button type="button" className="btn btn-ghost btn-icon" onClick={() => goTo(ROOT, true)} disabled={node.id === ROOT} aria-label="Início" title="Início (Home)">
          <Icon name="first" />
        </button>
        <button type="button" className="btn btn-ghost btn-icon" onClick={stepBack} disabled={node.parent === null} aria-label="Lance anterior" title="Anterior (←)">
          <Icon name="left" />
        </button>
        <button
          type="button"
          className="btn btn-outline btn-icon"
          onClick={() => setAutoplay((a) => !a)}
          aria-label={autoplay ? "Pausar reprodução" : "Reproduzir"}
          title="Reproduzir (Espaço)"
          aria-pressed={autoplay}
        >
          <Icon name={autoplay ? "pause" : "play"} size={18} />
        </button>
        <button type="button" className="btn btn-ghost btn-icon" onClick={stepForward} disabled={node.children.length === 0} aria-label="Próximo lance" title="Próximo (→)">
          <Icon name="right" />
        </button>
        <button type="button" className="btn btn-ghost btn-icon" onClick={() => goTo(lastOfLine(tree, node.id), true)} disabled={node.children.length === 0} aria-label="Fim da linha" title="Fim (End)">
          <Icon name="last" />
        </button>
      </div>
  );

  const reviewBlock = (
    <>
      {gameReview && retryIndex === null && (
        <GameReviewPanel
          review={gameReview}
          moves={reviewMoves}
          startFen={tree.nodes[ROOT].fen}
          mainIds={[ROOT, ...main]}
          evals={[evals[ROOT] ?? null, ...main.map((id) => evals[id] ?? null)]}
          currentPly={currentPly}
          onGoToPly={(ply) => goToPly(ply)}
          onStartRetry={(prompt) => {
            const index = retryPrompts.findIndex((item) => item.ply === prompt.ply);
            setRetryIndex(Math.max(0, index));
          }}
          onStartReview={() => void startReview()}
          reviewing={!!review?.running}
          progress={review ? { done: review.done, total: review.total } : null}
          onStopReview={stopReview}
          canExport={!review?.running && gameReview.moves.length > 0}
        />
      )}
      {review && !gameReview && (
        <section className="rounded-2xl bg-raised p-3" aria-label="Revisão da partida">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-sm font-medium">Revisão da partida</span>
            {review.running ? (
              <button type="button" className="btn btn-sm btn-outline" onClick={stopReview}>
                <Icon name="stop" size={14} /> Interromper
              </button>
            ) : (
              <span className="text-xs text-faint">
                {review.done}/{review.total} posições
              </span>
            )}
          </div>
          {review.running && (
            <div className="mb-2 h-1.5 overflow-hidden rounded-full bg-elev">
              <div className="h-full bg-accent transition-[width]" style={{ width: `${(review.done / review.total) * 100}%` }} />
            </div>
          )}
          <EvalGraph
            evals={graphEvals}
            current={graphCurrent}
            onSelect={goToPly}
            quality={(i) => i > 0 ? quality(main[i - 1]) : undefined}
          />
          {reviewed && (
            <>
              <div className="mt-3 grid grid-cols-3 gap-y-1 text-xs">
                <span />
                <span className="text-center text-faint">Brancas</span>
                <span className="text-center text-faint">Pretas</span>
                {(
                  [
                    ["Imprecisões", "inaccuracy", "q-inaccuracy"],
                    ["Erros", "mistake", "q-mistake"],
                    ["Erros graves", "blunder", "q-blunder"],
                  ] as const
                ).map(([label, k, cls]) => (
                  <div key={k} className="contents">
                    <span className="text-dim">{label}</span>
                    <span className={`num text-center font-semibold ${summary.w[k] ? cls : "text-faint"}`}>{summary.w[k]}</span>
                    <span className={`num text-center font-semibold ${summary.b[k] ? cls : "text-faint"}`}>{summary.b[k]}</span>
                  </div>
                ))}
              </div>
              {critical.length > 0 && (
                <div className="mt-3">
                  <p className="eyebrow mb-1">Momentos críticos</p>
                  <ul className="flex flex-col">
                    {critical.slice(0, 8).map((id) => {
                      const n = tree.nodes[id];
                      const j = judgements[id];
                      const best = evals[n.parent as number]?.best;
                      const bestSan = best ? uciLineToSan(tree.nodes[n.parent as number].fen, [best], 1)[0] : null;
                      return (
                        <li key={id}>
                          <button type="button" className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-elev" onClick={() => goTo(id, true)}>
                            <span className="num w-8 flex-none text-faint">{n.move && `${Math.ceil(n.move.ply / 2)}${n.move.color === "w" ? "." : "…"}`}</span>
                            <span className="font-medium">{n.move && formatMove(n.move, settings.gameplay.notation)}</span>
                            <span className={`q-${j.quality}`}>{QUALITY_LABEL[j.quality]}</span>
                            {bestSan && <span className="ml-auto text-faint">melhor: {bestSan}</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )}
        </section>
      )}
    </>
  );

  const actionsBlock = (
      <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6 landscape-grid">
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setFlip((f) => !f)} title="Girar tabuleiro (F)">
          <Icon name="flip" size={16} /> Girar
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setImportOpen(true)}>
          <Icon name="upload" size={16} /> Importar
        </button>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={main.length < 1 || !!review?.running}
          onClick={() => void startReview()}
          title="Avalia todas as posições da linha principal com o Stockfish"
        >
          <Icon name="sparkle" size={16} /> Revisar
        </button>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={async () => {
            const ok = await copyText(buildPgn());
            ui.toast(ok ? "PGN copiado" : "Falha ao copiar", ok ? "success" : "error");
          }}
        >
          <Icon name="copy" size={16} /> PGN
        </button>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={async () => {
            const ok = await copyText(fen);
            ui.toast(ok ? "FEN copiada" : "Falha ao copiar", ok ? "success" : "error");
          }}
        >
          <Icon name="copy" size={16} /> FEN
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => downloadText("vanta-analise.pgn", buildPgn(), "application/x-chess-pgn")}>
          <Icon name="download" size={16} /> Baixar
        </button>
      {!source.savedId && main.length > 0 && (
        <button type="button" className="btn btn-outline btn-sm col-span-3 sm:col-span-6" onClick={() => void saveToHistory()}>
          <Icon name="history" size={16} /> Salvar no histórico
        </button>
      )}
      </div>
  );

  const panel = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-3 pb-4 pt-2 landscape-panel">
      {headerBlock}
      {engineBlock}
      {movesBlock}
      {navBlock}
      {reviewBlock}
      {actionsBlock}
    </div>
  );

  /* ─────── Análise Detalhada: dados derivados ─────── */
  const hasVariations = useMemo(
    () => tree.nodes[ROOT].children.length > 1 || main.some((id) => (tree.nodes[id]?.children.length ?? 0) > 1),
    [tree, main],
  );

  // Avaliações por ply: 0 = posição inicial, i = após o lance i (dados do motor).
  const plyEvals = useMemo(
    () => [evals[ROOT]?.score ?? null, ...main.map((id) => evals[id]?.score ?? null)] as (Score | null)[],
    [main, evals],
  );

  const graphQualityFn = useCallback(
    (ply: number) => {
      const item = reviewByPly.get(ply);
      if (item) return graphQuality(item.verdict);
      const id = main[ply - 1];
      return id !== undefined ? quality(id) : undefined;
    },
    [reviewByPly, main, quality],
  );

  const graphSpecialFn = useCallback(
    (ply: number) => {
      const item = reviewByPly.get(ply);
      if (!item) return undefined;
      if (item.verdict === "brilliant") return "brilliant" as const;
      if (item.verdict === "great") return "great" as const;
      return undefined;
    },
    [reviewByPly],
  );

  const criticalItems = useMemo(() => {
    if (gameReview) {
      return gameReview.moves
        .filter((item) => item.verdict === "mistake" || item.verdict === "blunder" || item.verdict === "miss")
        .map((item) => ({
          ply: item.ply,
          no: `${Math.ceil(item.ply / 2)}${item.color === "w" ? "." : "…"}`,
          san: item.san,
          label: verdictLabel(item.verdict),
          tone: `q-${item.verdict}`,
          best: item.improvementSan ?? item.bestSan,
        }));
    }
    const out: { ply: number; no: string; san: string; label: string; tone: string; best: string | null }[] = [];
    for (const id of critical) {
      const n = tree.nodes[id];
      const j = judgements[id];
      if (!n.move || !j) continue;
      const parentId = n.parent as number;
      const best = evals[parentId]?.best;
      const bestSan = best ? uciLineToSan(tree.nodes[parentId].fen, [best], 1)[0] : null;
      out.push({
        ply: main.indexOf(id) + 1,
        no: `${Math.ceil(n.move.ply / 2)}${n.move.color === "w" ? "." : "…"}`,
        san: formatMove(n.move, settings.gameplay.notation),
        label: QUALITY_LABEL[j.quality],
        tone: `q-${j.quality}`,
        best: bestSan,
      });
    }
    return out;
  }, [gameReview, critical, judgements, main, tree, evals, settings.gameplay.notation]);

  const detailRows = useMemo<DetailRow[]>(() => {
    const byNo = new Map<number, DetailRow>();
    const turningPly = gameReview?.turningPointPly ?? null;
    main.forEach((id, index) => {
      const move = tree.nodes[id].move;
      if (!move) return;
      const ply = index + 1;
      const no = Math.ceil(ply / 2);
      const item = reviewByPly.get(ply) ?? null;
      const score = plyEvals[ply] ?? null;
      const prev = plyEvals[ply - 1] ?? null;
      const evalText = score ? formatScore(score, es.evalUnit) : null;
      let deltaText: string | null = null;
      let deltaTone: DetailCell["deltaTone"] = null;
      if (score && prev && score.type === "cp" && prev.type === "cp") {
        const raw = move.color === "w" ? score.value - prev.value : prev.value - score.value;
        const abs = es.evalUnit === "centipawns" ? String(Math.abs(raw)) : (Math.abs(raw) / 100).toFixed(2);
        deltaText = `${raw > 0 ? "+" : raw < 0 ? "−" : ""}${abs}`;
        deltaTone = Math.abs(raw) < 10 ? "flat" : raw > 0 ? "up" : "down";
      }
      const verdict = item?.verdict ?? judgements[id]?.quality ?? null;
      const isNegative =
        verdict === "inaccuracy" || verdict === "mistake" || verdict === "blunder" || verdict === "miss";
      const showBest = !!item && !!item.bestSan && item.bestSan !== item.san && (isNegative || focus === "moves");
      const cell: DetailCell = {
        ply,
        san: formatMove(move, settings.gameplay.notation),
        verdict,
        reason: item?.coach ?? null,
        evalText,
        deltaText,
        deltaTone,
        bestSan: item?.bestSan ?? null,
        showBest,
      };
      let row = byNo.get(no);
      if (!row) {
        row = { no, white: null, black: null, turning: false };
        byNo.set(no, row);
      }
      if (move.color === "w") row.white = cell;
      else row.black = cell;
      if (turningPly === ply) row.turning = true;
    });
    return Array.from(byNo.values());
  }, [main, tree, reviewByPly, plyEvals, es.evalUnit, focus, gameReview, settings.gameplay.notation, judgements]);

  /* ─────── blocos específicos da Análise Detalhada ─────── */
  const selectedScore = plyEvals[currentPly] ?? null;
  const prevSelected = currentPly > 0 ? plyEvals[currentPly - 1] ?? null : null;
  const pointDelta =
    selectedScore && prevSelected && selectedScore.type === "cp" && prevSelected.type === "cp"
      ? (() => {
          const raw = selectedScore.value - prevSelected.value;
          const abs = es.evalUnit === "centipawns" ? String(Math.abs(raw)) : (Math.abs(raw) / 100).toFixed(2);
          return `${raw > 0 ? "+" : raw < 0 ? "−" : ""}${abs}`;
        })()
      : null;

  const graphBlock = (
    <section className="detail-graph rounded-2xl bg-raised p-3" aria-label="Gráfico de avaliação">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <p className="eyebrow">Avaliação</p>
        <div className="flex items-baseline gap-2 text-xs">
          <span className="num text-base font-semibold text-ink">
            {selectedScore ? formatScore(selectedScore, es.evalUnit) : "—"}
          </span>
          <span className="text-faint">
            {currentPly > 0
              ? `lance ${Math.ceil(currentPly / 2)}${currentPly % 2 === 1 ? "." : "…"}`
              : "posição inicial"}
            {pointDelta && ` · Δ ${pointDelta}`}
          </span>
        </div>
      </div>
      <div className="detail-graph-canvas mt-2">
        <EvalGraph
          evals={plyEvals}
          current={currentPly}
          fill
          onSelect={goToPly}
          quality={graphQualityFn}
          special={graphSpecialFn}
        />
      </div>
      <p className="mt-1 text-[0.6875rem] text-faint">
        Clique no gráfico para ir ao lance. Diamante marca lances brilhantes; pontos, imprecisões e erros.
      </p>
      {focus === "graph" && (
        <div className="detail-critical mt-2">
          <p className="eyebrow mb-1">Momentos críticos</p>
          {criticalItems.length === 0 ? (
            <p className="text-xs text-faint">Nenhum erro ou oportunidade perdida — partida sem viradas bruscas.</p>
          ) : (
            <ul className="flex flex-col">
              {criticalItems.slice(0, 10).map((item) => (
                <li key={item.ply}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-elev"
                    onClick={() => goToPly(item.ply)}
                  >
                    <span className="num w-8 flex-none text-faint">{item.no}</span>
                    <span className="font-medium">{item.san}</span>
                    <span className={item.tone}>{item.label}</span>
                    {item.best && <span className="ml-auto truncate text-faint">melhor: {item.best}</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );

  const tableBlock = (
    <section className="detail-table rounded-2xl bg-raised" aria-label="Tabela de lances">
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-1">
        <p className="eyebrow">Lances</p>
        {!gameReview && (
          <span className="truncate text-[0.6875rem] text-faint">
            Execute uma revisão para classificar todos os lances
          </span>
        )}
      </div>
      <DetailedMoveTable rows={detailRows} currentPly={currentPly} onSelect={goToPly} />
    </section>
  );

  const lastMove = node.move ? { from: node.move.from, to: node.move.to } : null;
  const check = node.move?.check ? findKing(fen, turnOf(fen)) : null;

  const evalBarNode = es.showEvalBar ? (
    <EvalBar score={currentScore} orientation={orientation} unit={es.evalUnit} />
  ) : undefined;
  const boardContent = activeRetry ? (
    <RetryTrainer
      key={`${activeRetry.ply}:${activeRetry.fen}`}
      prompt={activeRetry}
      index={retryIndex ?? 0}
      total={retryPrompts.length}
      onNext={() => setRetryIndex((value) => (value === null ? null : Math.min(retryPrompts.length - 1, value + 1)))}
      onPrevious={() => setRetryIndex((value) => (value === null ? null : Math.max(0, value - 1)))}
      onClose={() => setRetryIndex(null)}
    />
  ) : (
    <div className="relative">
      <Board
        fen={fen}
        orientation={orientation}
        legalMoves={legal}
        movableColor="both"
        onMove={onMove}
        onInvalid={() => playSound("error")}
        lastMove={lastMove}
        checkSquare={check}
        arrows={arrows}
        label="Tabuleiro de análise"
      />
      {loading && (
        <div className="absolute inset-0 z-50 grid place-items-center bg-bg/60">
          <span className="spinner" />
        </div>
      )}
    </div>
  );

  return (
    <>
      {mode === "detailed" ? (
        <div className="detail-workspace" data-focus={focus} data-side={settings.interface.panelSide} data-eval={es.showEvalBar ? "true" : "false"}>
          <div className="detail-head">{headerBlock}</div>
          <div className="board-col detail-board">
            <div className="board-frame">
              {bar(opposite(orientation))}
              <div className="board-row">
                {evalBarNode}
                {boardContent}
              </div>
              {bar(orientation)}
              <div className="detail-nav">{navBlock}</div>
            </div>
          </div>
          <div className="detail-main">
            {graphBlock}
            {tableBlock}
            {hasVariations && <div className="detail-variations">{movesBlock}</div>}
          </div>
          <div className="detail-side">
            {engineBlock}
            {reviewBlock}
            {actionsBlock}
          </div>
        </div>
      ) : (
        <Workspace
          side={settings.interface.panelSide}
          top={bar(opposite(orientation))}
          bottom={bar(orientation)}
          evalBar={evalBarNode}
          board={boardContent}
          panel={<div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{panel}</div>}
        />
      )}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Importar para análise"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setImportOpen(false)}>
              Cancelar
            </button>
            <button type="button" className="btn btn-primary" onClick={() => doImport(importText)}>
              Carregar
            </button>
          </>
        }
      >
        <p className="mb-3 text-sm text-dim">Cole um PGN (a linha principal é carregada) ou uma posição em FEN.</p>
        <textarea
          className="input num h-48 text-[0.8125rem]"
          placeholder={'[Event "…"]\n\n1. e4 e5 2. Nf3 …\n\nou uma FEN: ' + START_FEN}
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
          aria-label="Texto PGN ou FEN"
        />
        <button type="button" className="btn btn-outline btn-sm mt-2" onClick={() => void onFile()}>
          <Icon name="file" size={16} /> Escolher arquivo .pgn
        </button>
      </Modal>
    </>
  );
}

