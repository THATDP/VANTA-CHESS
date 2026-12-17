import type { NotationStyle } from "@/core/chess/notation";
import type { EvalUnit } from "@/engine/eval";

export type ThemeId = "dark" | "light" | "amoled" | "custom";

/** Tipo de experiência na rota de análise. */
export type AnalysisMode = "simple" | "detailed";
/** Modo de foco da Análise Detalhada. */
export type AnalysisFocus = "balanced" | "graph" | "moves" | "board";

export type ShortcutAction =
  | "flip"
  | "newGame"
  | "undo"
  | "toggleEngine"
  | "toggleSound"
  | "openSettings";

export interface Settings {
  appearance: {
    theme: ThemeId;
    /** `null` = cor de destaque padrão do tema. */
    accent: string | null;
    custom: { mode: "dark" | "light"; bg: string; text: string; accent: string };
    density: "comfortable" | "compact";
    /** Escala da interface em % (afeta tudo, exceto o tabuleiro que se adapta). */
    uiScale: number;
    uiAnimations: boolean;
  };
  board: {
    pieceSet: string;
    boardTheme: string;
    useCustomColors: boolean;
    lightColor: string;
    darkColor: string;
    highlightColor: string;
    hintColor: string;
    checkColor: string;
    coordinates: "inside" | "off";
    texture: boolean;
    defaultOrientation: "auto" | "white" | "black";
    animations: boolean;
    animationMs: number;
    showLastMove: boolean;
    showLegalMoves: boolean;
    highlightCheck: boolean;
    pieceScale: number;
    cornerRadius: number;
  };
  gameplay: {
    drag: boolean;
    clickToMove: boolean;
    confirmMoves: boolean;
    allowUndo: boolean;
    promotion: "ask" | "queen";
    autoFlipLocal: boolean;
    hideTurnInfoLocal: boolean;
    confirmResign: boolean;
    notation: NotationStyle;
  };
  audio: {
    enabled: boolean;
    volume: number;
    move: boolean;
    capture: boolean;
    check: boolean;
    gameEnd: boolean;
    ui: boolean;
  };
  engine: {
    defaultLevel: number;
    defaultColor: "white" | "black" | "random";
    defaultTimeControl: string;
    thinkMs: number;
    minThinkMs: number;
    analysisDepth: number;
    analysisMoveTime: number;
    multiPv: number;
    hashMb: number;
    evalUnit: EvalUnit;
    showEvalBar: boolean;
    showBestArrow: boolean;
    showEngineLines: boolean;
    autoAnalyze: boolean;
    reviewDepth: number;
  };
  analysis: {
    mode: AnalysisMode;
    focus: AnalysisFocus;
  };
  interface: {
    showMoveList: boolean;
    showCaptured: boolean;
    showClocks: boolean;
    notifications: boolean;
    panelSide: "right" | "left";
    navCollapsed: boolean;
    haptics: boolean;
    shortcuts: Record<ShortcutAction, string>;
  };
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Record<string, unknown> ? DeepPartial<T[K]> : T[K];
};
