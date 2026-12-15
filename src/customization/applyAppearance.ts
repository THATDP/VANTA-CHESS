import type { Settings } from "@/settings/types";

export const ACCENT_PRESETS: { id: string; name: string; color: string }[] = [
  { id: "amber", name: "Âmbar", color: "#d4a24c" },
  { id: "gold", name: "Dourado", color: "#c9a227" },
  { id: "copper", name: "Cobre", color: "#c8794a" },
  { id: "sage", name: "Sálvia", color: "#8fb58a" },
  { id: "sky", name: "Céu", color: "#6fb1e0" },
  { id: "rose", name: "Rosa", color: "#d98aa0" },
  { id: "ivory", name: "Marfim", color: "#e8e4da" },
];

/** Cor de texto legível sobre `hex` (preto ou quase-preto vs. branco). */
export function inkFor(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return "#17130a";
  const n = parseInt(m[1], 16);
  const lum =
    (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
  return lum > 0.55 ? "#17130a" : "#fbf8f1";
}

/** Aplica tema, acento, densidade e escala ao <html>. */
export function applyAppearance(a: Settings["appearance"]) {
  const root = document.documentElement;
  root.dataset.theme = a.theme;
  root.dataset.density = a.density;
  root.dataset.motion = a.uiAnimations ? "on" : "off";
  root.style.fontSize = `${(16 * a.uiScale) / 100}px`;

  const style = root.style;
  const vars = ["--bg", "--text", "--accent", "--accent-ink"];
  if (a.theme === "custom") {
    root.dataset.mode = a.custom.mode;
    style.setProperty("--bg", a.custom.bg);
    style.setProperty("--text", a.custom.text);
    const accent = a.accent ?? a.custom.accent;
    style.setProperty("--accent", accent);
    style.setProperty("--accent-ink", inkFor(accent));
    return;
  }
  root.dataset.mode = a.theme === "light" ? "light" : "dark";
  vars.slice(0, 2).forEach((v) => style.removeProperty(v));
  if (a.accent) {
    style.setProperty("--accent", a.accent);
    style.setProperty("--accent-ink", inkFor(a.accent));
  } else {
    style.removeProperty("--accent");
    style.removeProperty("--accent-ink");
  }
}

/**
 * Script inline executado antes da hidratação para evitar “flash” de tema.
 * Lê a mesma chave usada por `settings/store.ts`.
 */
export const THEME_BOOT_SCRIPT = `(function(){try{var r=localStorage.getItem('vanta.settings.v1');if(!r)return;var s=JSON.parse(r).settings;if(!s||!s.appearance)return;var a=s.appearance,d=document.documentElement;d.dataset.theme=a.theme;d.dataset.density=a.density;d.dataset.motion=a.uiAnimations===false?'off':'on';d.style.fontSize=(16*(a.uiScale||100)/100)+'px';if(a.theme==='custom'&&a.custom){d.dataset.mode=a.custom.mode;d.style.setProperty('--bg',a.custom.bg);d.style.setProperty('--text',a.custom.text);d.style.setProperty('--accent',a.accent||a.custom.accent);}else{d.dataset.mode=a.theme==='light'?'light':'dark';if(a.accent)d.style.setProperty('--accent',a.accent);}}catch(e){}})();`;
