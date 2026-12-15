"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { playSound } from "@/audio/sound";
import { Board } from "@/components/board/Board";
import { PlayerStrip } from "@/components/game/PlayerStrip";
import { MoveTable } from "@/components/game/MoveTable";
import { Workspace } from "@/components/layout/Workspace";
import { BottomSheet } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";
import { useUi } from "@/components/providers/AppProviders";
import {
  START_FEN,
  applyMove,
  capturedFromMoves,
  findKing,
  legalTargets,
  materialBalance,
  turnOf,
} from "@/core/chess/position";
import type { Color, MoveInput, PromotionPiece } from "@/core/chess/types";
import { opposite } from "@/core/chess/types";
import type { GameConfig } from "@/core/controller/types";
import { remainingMs } from "@/core/controller/types";
import { engine } from "@/engine/client";
import { getLevel, levelOptions } from "@/engine/levels";
import { useEngineSnapshot } from "@/hooks/useAnalysis";
import { useIsWide } from "@/hooks/useMedia";
import { useGameSounds } from "@/hooks/useGameSounds";
import { useNavKeys, useShortcut } from "@/hooks/useShortcuts";
import { describeOutcome, sleep, undoPlies } from "@/play/helpers";
import { startGame, useController, useGameState } from "@/play/session";
import { getTimeControl } from "@/play/timeControls";
import { useSettings } from "@/settings/store";
import { pgnFromState } from "@/storage/games";
import { copyText, downloadText } from "@/utils/files";
import { setHandoff } from "@/utils/handoff";
import { GameActions, GameHeader, GamePanel, NavButtons, type GamePanelProps } from "./GamePanel";
import { NewGamePanel, type SetupForm } from "./NewGamePanel";

export function PlayView() {
  const settings = useSettings();
  const ui = useUi();
  const router = useRouter();
  const wide = useIsWide();
  const ctrl = useController();
  const state = useGameState(ctrl);
  const engineSnap = useEngineSnapshot();
  useGameSounds(state);

  const [form, setForm] = useState<SetupForm>(() => ({
    mode: "engine",
    color: settings.engine.defaultColor,
    level: settings.engine.defaultLevel,
    timeControl: settings.engine.defaultTimeControl,
    allowUndo: settings.gameplay.allowUndo,
    whiteName: "",
    blackName: "",
  }));
  const [showSetup, setShowSetup] = useState(false);
  const [starting, setStarting] = useState(false);
  const [flip, setFlip] = useState(false);
  const [view, setView] = useState<{ ply: number; len: number } | null>(null);
  const [pending, setPending] = useState<{ input: MoveInput; fen: string } | null>(null);
  const [sheet, setSheet] = useState<"moves" | "menu" | null>(null);
  const [retry, setRetry] = useState(0);
  const [engineError, setEngineError] = useState<string | null>(null);

  const setupVisible = !state || showSetup;
  const live = state ? state.moves.length : 0;
  const viewPly = state && view && view.len === live ? Math.min(view.ply, live) : live;
  const atLive = viewPly === live;
  const engineMode = state?.config.mode === "engine";
  const playerColor: Color = state?.config.playerColor ?? "w";
  const thinking =
    !!state && state.status === "playing" && engineMode && state.turn !== playerColor && !engineError;

  useEffect(() => {
    if (setupVisible && form.mode === "engine") engine.warmUp().catch(() => undefined);
  }, [setupVisible, form.mode]);

  /* ─────── motor joga ─────── */
  useEffect(() => {
    if (!ctrl || !state || state.status !== "playing") return;
    const cfg = state.config;
    if (cfg.mode !== "engine" || state.turn === cfg.playerColor) return;
    let cancelled = false;
    const level = getLevel(cfg.engineLevel);
    const t0 = performance.now();
    const eng = settings.engine;
    let movetime = level.id === 1 ? 120 : level.id === 2 ? 250 : eng.thinkMs;
    const rem = remainingMs(state.clock, state.turn, Date.now());
    if (rem !== null) movetime = Math.max(60, Math.min(movetime, Math.floor(rem / 25)));
    const handle = engine.search({
      fen: state.fen,
      depth: level.depth,
      movetime,
      options: levelOptions(level, eng.hashMb),
    });
    handle.promise
      .then(async (res) => {
        if (cancelled || res.cancelled || !res.bestMove) return;
        const wait = eng.minThinkMs - (performance.now() - t0);
        if (wait > 0) await sleep(wait);
        if (cancelled) return;
        const mv = res.bestMove;
        ctrl.submitMove(
          {
            from: mv.slice(0, 2),
            to: mv.slice(2, 4),
            promotion: (mv[4] as PromotionPiece | undefined) || undefined,
          },
          state.turn,
        );
      })
      .catch((e: unknown) => {
        if (!cancelled)
          setEngineError(e instanceof Error ? e.message : "Falha ao executar o Stockfish.");
      });
    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [ctrl, state, retry, settings.engine]);

  /* ─────── derivados do tabuleiro ─────── */
  const previewRecord = useMemo(
    () => (pending && state && pending.fen === state.fen ? applyMove(state.fen, pending.input) : null),
    [pending, state],
  );
  const shownMove = previewRecord ?? (state && viewPly > 0 ? state.moves[viewPly - 1] : null);
  const fen = previewRecord
    ? previewRecord.fen
    : state
      ? viewPly === live
        ? state.fen
        : viewPly === 0
          ? state.config.startFen
          : state.moves[viewPly - 1].fen
      : START_FEN;
  const legal = useMemo(() => legalTargets(fen), [fen]);
  const checkSquare = shownMove?.check ? findKing(fen, turnOf(fen)) : null;

  const bo = settings.board.defaultOrientation;
  let base: Color;
  if (!state) base = form.mode === "engine" && form.color === "black" ? "b" : "w";
  else if (state.config.mode === "engine")
    base = bo === "auto" ? state.config.playerColor : bo === "white" ? "w" : "b";
  else base = settings.gameplay.autoFlipLocal ? state.turn : bo === "black" ? "b" : "w";
  const orientation: Color = flip ? opposite(base) : base;

  const movable: Color | null =
    state && state.status === "playing" && atLive && !pending && !setupVisible
      ? engineMode
        ? state.turn === playerColor
          ? playerColor
          : null
        : state.turn
      : null;

  const submit = useCallback(
    (input: MoveInput) => {
      if (!ctrl) return;
      const s = ctrl.getState();
      const r = ctrl.submitMove(input, s.config.mode === "engine" ? s.config.playerColor : s.turn);
      if (!r.ok) playSound("error");
    },
    [ctrl],
  );

  const onMove = useCallback(
    (input: MoveInput) => {
      if (!ctrl) return;
      if (settings.gameplay.confirmMoves) setPending({ input, fen: ctrl.getState().fen });
      else submit(input);
    },
    [ctrl, settings.gameplay.confirmMoves, submit],
  );

  const onInvalid = useCallback(() => playSound("error"), []);

  /* ─────── ações ─────── */
  const beginGame = () => {
    setStarting(true);
    const level = getLevel(form.level);
    const tc = getTimeControl(form.timeControl);
    const color: Color =
      form.color === "random" ? (Math.random() < 0.5 ? "w" : "b") : form.color === "white" ? "w" : "b";
    const config: GameConfig =
      form.mode === "engine"
        ? {
            mode: "engine",
            playerColor: color,
            engineLevel: level.id,
            timeControl: { initialSec: tc.initialSec, incrementSec: tc.incrementSec },
            allowUndo: form.allowUndo,
            startFen: START_FEN,
            whiteName: color === "w" ? "Você" : `Stockfish · ${level.name}`,
            blackName: color === "b" ? "Você" : `Stockfish · ${level.name}`,
          }
        : {
            mode: "local",
            playerColor: "w",
            engineLevel: level.id,
            timeControl: { initialSec: tc.initialSec, incrementSec: tc.incrementSec },
            allowUndo: true,
            startFen: START_FEN,
            whiteName: form.whiteName.trim() || "Brancas",
            blackName: form.blackName.trim() || "Pretas",
          };
    setEngineError(null);
    setPending(null);
    setView(null);
    setFlip(false);
    startGame(config);
    setShowSetup(false);
    setStarting(false);
    playSound("start");
  };

  const requestNew = async () => {
    if (state && state.status === "playing" && state.moves.length > 0) {
      const ok = await ui.confirm({
        title: "Iniciar nova partida?",
        message: "A partida atual será descartada e não será salva no histórico.",
        confirmLabel: "Descartar e continuar",
        danger: true,
      });
      if (!ok) return;
    }
    setShowSetup(true);
  };

  const restart = async () => {
    if (!state) return;
    if (state.status === "playing" && state.moves.length > 0) {
      const ok = await ui.confirm({
        title: "Reiniciar a partida?",
        message: "A partida atual será descartada e uma nova começará com as mesmas configurações.",
        confirmLabel: "Reiniciar",
        danger: true,
      });
      if (!ok) return;
    }
    const c = state.config;
    // Em “Jogar novamente” contra o computador, as cores se invertem.
    const swap = c.mode === "engine" && state.status === "over";
    const color: Color = swap ? opposite(c.playerColor) : c.playerColor;
    const level = getLevel(c.engineLevel);
    setEngineError(null);
    setPending(null);
    setView(null);
    setFlip(false);
    startGame({
      ...c,
      playerColor: color,
      whiteName: c.mode === "engine" ? (color === "w" ? "Você" : `Stockfish · ${level.name}`) : c.whiteName,
      blackName: c.mode === "engine" ? (color === "b" ? "Você" : `Stockfish · ${level.name}`) : c.blackName,
    });
    playSound("start");
  };

  const canUndo = !!state && state.status === "playing" && state.config.allowUndo && undoPlies(state.config, state.moves, state.turn) > 0 && !pending;
  const onUndo = useCallback(() => {
    if (!ctrl) return;
    const s = ctrl.getState();
    if (s.status !== "playing" || !s.config.allowUndo) return;
    const n = undoPlies(s.config, s.moves, s.turn);
    if (n > 0 && ctrl.undo(n)) {
      setView(null);
      playSound("ui");
    }
  }, [ctrl]);

  const onResign = async () => {
    if (!ctrl || !state) return;
    if (settings.gameplay.confirmResign) {
      const ok = await ui.confirm({
        title: "Abandonar a partida?",
        message: "A partida será encerrada como derrota e salva no histórico.",
        confirmLabel: "Abandonar",
        danger: true,
      });
      if (!ok) return;
    }
    ctrl.resign(engineMode ? playerColor : state.turn);
  };

  const onDraw = async () => {
    if (!ctrl) return;
    const ok = await ui.confirm({
      title: "Empate por acordo?",
      message: "Confirme que ambos os jogadores aceitam o empate.",
      confirmLabel: "Empatar",
    });
    if (ok) ctrl.agreeDraw();
  };

  const getPgn = () => (state ? pgnFromState(state) : "");
  const onCopyPgn = async () => {
    const ok = await copyText(getPgn());
    ui.toast(ok ? "PGN copiado" : "Não foi possível copiar o PGN", ok ? "success" : "error");
  };
  const onDownloadPgn = () => {
    downloadText(`vanta-chess-${new Date().toISOString().slice(0, 10)}.pgn`, getPgn(), "application/x-chess-pgn");
  };
  const onAnalyze = () => {
    setHandoff(getPgn());
    router.push("/analysis?from=handoff");
  };

  const onView = useCallback(
    (ply: number) => {
      if (!state) return;
      const p = Math.max(0, Math.min(state.moves.length, ply));
      setView({ ply: p, len: state.moves.length });
      setPending(null);
    },
    [state],
  );

  useNavKeys(
    {
      prev: () => onView(viewPly - 1),
      next: () => onView(viewPly + 1),
      first: () => onView(0),
      last: () => onView(live),
    },
    !!state && !setupVisible,
  );
  useShortcut("flip", () => setFlip((f) => !f));
  useShortcut("newGame", () => void requestNew());
  useShortcut("undo", onUndo, canUndo);

  /* ─────── faixas de jogador ─────── */
  const captured = useMemo(() => capturedFromMoves(state ? state.moves.slice(0, viewPly) : []), [state, viewPly]);
  const balance = materialBalance(fen);
  const strip = (c: Color) => {
    const cfg = state?.config;
    const name = cfg ? (c === "w" ? cfg.whiteName : cfg.blackName) : c === "w" ? "Brancas" : "Pretas";
    const isEngine = !!cfg && cfg.mode === "engine" && c !== cfg.playerColor;
    const detail = isEngine ? `Stockfish · ~${getLevel(cfg.engineLevel).elo}` : undefined;
    const adv = c === "w" ? balance : -balance;
    return (
      <PlayerStrip
        color={c}
        name={setupVisible ? name : name}
        detail={detail}
        captured={captured[c]}
        advantage={adv}
        clock={state?.clock ?? null}
        active={!!state && state.status === "playing" && state.turn === c}
        hideInfo={!!state && state.config.mode === "local" && settings.gameplay.hideTurnInfoLocal && state.status === "playing" && state.turn === c}
        thinking={thinking && isEngine}
      />
    );
  };

  const engineMessage = engineError
    ? `Não foi possível usar o Stockfish: ${engineError}`
    : engineSnap.status === "error" && thinking
      ? `Não foi possível carregar o Stockfish: ${engineSnap.error ?? "erro desconhecido"}`
      : null;

  const panelProps: GamePanelProps | null = state
    ? {
        state,
        viewPly,
        onView,
        notation: settings.gameplay.notation,
        canUndo,
        thinking,
        engineMessage,
        engineStatusText: engineSnap.status === "loading" ? "Carregando o Stockfish…" : null,
        onRetryEngine: () => {
          engine.reset();
          setEngineError(null);
          setRetry((r) => r + 1);
        },
        onUndo,
        onResign: () => void onResign(),
        onDraw: () => void onDraw(),
        onNew: () => void requestNew(),
        onRestart: () => void restart(),
        onFlip: () => setFlip((f) => !f),
        onCopyPgn: () => void onCopyPgn(),
        onDownloadPgn,
        onAnalyze,
      }
    : null;

  const setup = (
    <NewGamePanel
      form={form}
      setForm={setForm}
      onStart={beginGame}
      starting={starting}
      onCancel={state ? () => setShowSetup(false) : undefined}
    />
  );

  let panel;
  if (setupVisible || !panelProps || !state) panel = setup;
  else if (wide) panel = <GamePanel {...panelProps} />;
  else {
    const total = state.moves.length;
    panel = (
      <div className="flex flex-col gap-3 px-3 pb-4 pt-1">
        <GameHeader state={state} thinking={thinking} engineStatusText={panelProps.engineStatusText} />
        {engineMessage && (
          <div role="alert" className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger/10 p-3 text-sm">
            <Icon name="alert" size={18} className="mt-0.5 flex-none text-danger" />
            <div>
              <p>{engineMessage}</p>
              <button type="button" className="btn btn-sm btn-outline mt-2" onClick={panelProps.onRetryEngine}>
                Tentar novamente
              </button>
            </div>
          </div>
        )}
        <div className="rounded-xl bg-raised px-2">
          <MoveTable startFen={state.config.startFen} moves={state.moves} current={viewPly} onSelect={onView} notation={settings.gameplay.notation} inline />
        </div>
        <NavButtons viewPly={viewPly} total={total} onView={onView} />
        <div className="grid grid-cols-4 gap-1.5">
          <button type="button" className="btn btn-outline flex-col gap-1 !min-h-[3.5rem] !px-1" onClick={() => setSheet("moves")}>
            <Icon name="list" size={20} />
            <span className="text-xs">Lances</span>
          </button>
          <button type="button" className="btn btn-outline flex-col gap-1 !min-h-[3.5rem] !px-1" onClick={onUndo} disabled={!canUndo}>
            <Icon name="undo" size={20} />
            <span className="text-xs">Desfazer</span>
          </button>
          <button type="button" className="btn btn-outline flex-col gap-1 !min-h-[3.5rem] !px-1" onClick={() => setFlip((f) => !f)}>
            <Icon name="flip" size={20} />
            <span className="text-xs">Girar</span>
          </button>
          <button type="button" className="btn btn-outline flex-col gap-1 !min-h-[3.5rem] !px-1" onClick={() => setSheet("menu")}>
            <Icon name="menu" size={20} />
            <span className="text-xs">Mais</span>
          </button>
        </div>
        <BottomSheet open={sheet === "moves"} onClose={() => setSheet(null)} title="Lances">
          <div className="h-[45dvh] rounded-xl bg-bg p-1">
            <MoveTable
              startFen={state.config.startFen}
              moves={state.moves}
              current={viewPly}
              onSelect={(p) => {
                onView(p);
                setSheet(null);
              }}
              notation={settings.gameplay.notation}
            />
          </div>
        </BottomSheet>
        <BottomSheet open={sheet === "menu"} onClose={() => setSheet(null)} title="Partida">
          <div
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("button")) setTimeout(() => setSheet(null), 0);
            }}
          >
            <GameActions {...panelProps} />
          </div>
        </BottomSheet>
      </div>
    );
  }

  const gameOver = state?.status === "over" && !setupVisible;

  return (
    <Workspace
      side={settings.interface.panelSide}
      top={strip(opposite(orientation))}
      bottom={strip(orientation)}
      board={
        <div className="relative">
          <Board
            fen={fen}
            orientation={orientation}
            legalMoves={legal}
            movableColor={movable}
            onMove={onMove}
            onInvalid={onInvalid}
            lastMove={shownMove ? { from: shownMove.from, to: shownMove.to } : null}
            checkSquare={checkSquare}
            label="Tabuleiro da partida"
          />
          {pending && previewRecord && (
            <div className="absolute inset-x-0 bottom-3 z-40 flex justify-center gap-2 px-3">
              <button type="button" className="btn btn-outline bg-bg/90" onClick={() => setPending(null)}>
                <Icon name="close" size={18} /> Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  const p = pending;
                  setPending(null);
                  submit(p.input);
                }}
                autoFocus
              >
                <Icon name="check" size={18} /> Confirmar {previewRecord.san}
              </button>
            </div>
          )}
          {gameOver && state?.outcome && (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-40 flex justify-center">
              <div className="rounded-full bg-bg/90 px-4 py-1.5 text-sm font-medium shadow-lg">
                {describeOutcome(state.outcome, state.config).headline} · {describeOutcome(state.outcome, state.config).detail}
              </div>
            </div>
          )}
        </div>
      }
      panel={panel}
    />
  );
}

