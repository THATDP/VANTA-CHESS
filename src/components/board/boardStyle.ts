import type { CSSProperties } from "react";
import { TEXTURE_IMAGE, resolveBoardColors } from "@/customization/boardThemes";
import type { Settings } from "@/settings/types";

/** Variáveis CSS que descrevem a aparência do tabuleiro (consumidas por `.board`). */
export function boardCssVars(
  b: Settings["board"],
  animationsEnabled = true,
): CSSProperties {
  const colors = resolveBoardColors(b);
  const vars: Record<string, string> = {
    "--sq-light": colors.light,
    "--sq-dark": colors.dark,
    "--texture": TEXTURE_IMAGE[colors.texture],
    "--texture-opacity": colors.texture === "none" ? "0" : colors.texture === "marble" ? "0.22" : "0.16",
    "--hl": b.highlightColor,
    "--hint": b.hintColor,
    "--check": b.checkColor,
    "--anim": `${animationsEnabled && b.animations ? b.animationMs : 0}ms`,
    "--pscale": `${b.pieceScale}%`,
    "--radius": `${b.cornerRadius}px`,
  };
  return vars as CSSProperties;
}
