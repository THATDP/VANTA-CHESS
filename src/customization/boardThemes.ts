import type { Settings } from "@/settings/types";

export type Texture = "none" | "grain" | "wood" | "marble" | "felt";

export interface BoardThemeDef {
  id: string;
  name: string;
  light: string;
  dark: string;
  texture: Texture;
  tone: "Discreto" | "Clássico" | "Contrastante" | "Moderno" | "Colorido";
}

export const BOARD_THEMES: readonly BoardThemeDef[] = [
  { id: "vanta", name: "Vanta", light: "#d9d4c7", dark: "#5d6064", texture: "grain", tone: "Discreto" },
  { id: "graphite", name: "Grafite", light: "#b4b6b8", dark: "#3a3d41", texture: "none", tone: "Discreto" },
  { id: "ash", name: "Cinza", light: "#e6e6e4", dark: "#8c8d8f", texture: "none", tone: "Discreto" },
  { id: "slate", name: "Ardósia", light: "#c8ccd0", dark: "#5f6b78", texture: "grain", tone: "Discreto" },
  { id: "classic-green", name: "Verde clássico", light: "#eeeed2", dark: "#769656", texture: "none", tone: "Clássico" },
  { id: "maple", name: "Bordo", light: "#f0d9b5", dark: "#b58863", texture: "wood", tone: "Clássico" },
  { id: "walnut", name: "Nogueira", light: "#e1c79d", dark: "#8c5e3c", texture: "wood", tone: "Clássico" },
  { id: "ebony", name: "Ébano", light: "#b8a78d", dark: "#3b312a", texture: "wood", tone: "Clássico" },
  { id: "marble", name: "Mármore", light: "#e9e6e1", dark: "#8f8d8b", texture: "marble", tone: "Clássico" },
  { id: "felt", name: "Feltro", light: "#cfd9c0", dark: "#4d6a4a", texture: "felt", tone: "Clássico" },
  { id: "amber-ink", name: "Âmbar & Tinta", light: "#e8d8b0", dark: "#3a3329", texture: "grain", tone: "Contrastante" },
  { id: "contrast", name: "Alto contraste", light: "#ffffff", dark: "#1b1b1b", texture: "none", tone: "Contrastante" },
  { id: "amoled", name: "AMOLED", light: "#2b2b2b", dark: "#050505", texture: "none", tone: "Contrastante" },
  { id: "ocean", name: "Oceano", light: "#dee3e6", dark: "#8ca2ad", texture: "none", tone: "Moderno" },
  { id: "midnight", name: "Meia-noite", light: "#5b6577", dark: "#232a38", texture: "none", tone: "Moderno" },
  { id: "sand", name: "Areia", light: "#efe4cf", dark: "#c9ab7c", texture: "grain", tone: "Moderno" },
  { id: "rose", name: "Rosé", light: "#f0dfe0", dark: "#b07a86", texture: "none", tone: "Colorido" },
  { id: "coral", name: "Coral", light: "#f3dcd2", dark: "#d4896a", texture: "none", tone: "Colorido" },
  { id: "violet", name: "Violeta", light: "#e3ddee", dark: "#8573a8", texture: "none", tone: "Colorido" },
  { id: "mint", name: "Menta", light: "#e1efe6", dark: "#6fa58b", texture: "none", tone: "Colorido" },
];

export function getBoardTheme(id: string): BoardThemeDef {
  return BOARD_THEMES.find((t) => t.id === id) ?? BOARD_THEMES[0];
}

const svg = (body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' width='512' height='512'>${body}</svg>`,
  )}")`;

const filter = (freq: string, octaves: number, type: string, alpha: number) =>
  svg(
    `<filter id='n' x='0' y='0' width='100%' height='100%'><feTurbulence type='${type}' baseFrequency='${freq}' numOctaves='${octaves}' seed='7' stitchTiles='stitch'/><feColorMatrix values='0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 ${alpha} 0'/></filter><rect width='100%' height='100%' filter='url(#n)'/>`,
  );

/** Texturas procedurais (SVG estático, sem custo de animação). */
export const TEXTURE_IMAGE: Record<Texture, string> = {
  none: "none",
  grain: filter("0.9", 2, "fractalNoise", 0.9),
  wood: filter("0.012 0.28", 3, "fractalNoise", 1.4),
  marble: filter("0.008 0.012", 5, "turbulence", 1.6),
  felt: filter("1.4", 1, "fractalNoise", 1.2),
};

export interface ResolvedBoardColors {
  light: string;
  dark: string;
  texture: Texture;
}

export function resolveBoardColors(b: Settings["board"]): ResolvedBoardColors {
  if (b.useCustomColors) {
    return { light: b.lightColor, dark: b.darkColor, texture: b.texture ? "grain" : "none" };
  }
  const t = getBoardTheme(b.boardTheme);
  return { light: t.light, dark: t.dark, texture: b.texture ? t.texture : "none" };
}
