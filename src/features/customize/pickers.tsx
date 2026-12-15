"use client";

import { useState, type CSSProperties } from "react";
import { ColorField, Field, Segmented, Slider, ToggleField } from "@/components/ui/controls";
import { ACCENT_PRESETS } from "@/customization/applyAppearance";
import { BOARD_THEMES, TEXTURE_IMAGE, resolveBoardColors, type BoardThemeDef } from "@/customization/boardThemes";
import { PIECE_CATEGORIES, PIECE_SETS, pieceUrl, preloadPieceSet, type PieceCategory } from "@/customization/pieceSets";
import type { Color, PieceType } from "@/core/chess/types";
import { setSection, useSettings } from "@/settings/store";
import type { ThemeId } from "@/settings/types";

const ROW: PieceType[] = ["k", "q", "r", "b", "n", "p"];

export function MiniBoard({
  light,
  dark,
  texture = "none",
  pieceSet,
}: {
  light: string;
  dark: string;
  texture?: keyof typeof TEXTURE_IMAGE;
  pieceSet?: string;
}) {
  const style = {
    "--sq-light": light,
    "--sq-dark": dark,
    "--texture": TEXTURE_IMAGE[texture],
    "--texture-opacity": texture === "none" ? 0 : 0.16,
  } as CSSProperties;
  return (
    <div className="mini-board" style={style} aria-hidden="true">
      {pieceSet &&
        (["w", "b"] as Color[]).flatMap((c, row) =>
          ROW.map((t, i) => (
            <span
              key={`${c}${t}`}
              className="mini-piece"
              style={{
                left: `${(i + 1) * 12.5}%`,
                top: `${row * 50}%`,
                backgroundImage: `url(${pieceUrl(pieceSet, c, t)})`,
              }}
            />
          )),
        )}
    </div>
  );
}

export function PieceSetPicker() {
  const { board } = useSettings();
  const [cat, setCat] = useState<PieceCategory | "Todos">("Todos");
  const colors = resolveBoardColors(board);
  const list = PIECE_SETS.filter((s) => cat === "Todos" || s.category === cat);
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Categoria de peças">
        {(["Todos", ...PIECE_CATEGORIES] as const).map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={cat === c}
            onClick={() => setCat(c)}
            className={`rounded-full px-3 py-1 text-xs transition-colors ${
              cat === c ? "bg-ink text-bg" : "bg-elev text-dim hover:text-ink"
            }`}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {list.map((s) => (
          <button
            key={s.id}
            type="button"
            className="tile"
            aria-pressed={board.pieceSet === s.id}
            onPointerEnter={() => preloadPieceSet(s.id)}
            onFocus={() => preloadPieceSet(s.id)}
            onClick={() => setSection("board", { pieceSet: s.id })}
            title={s.description}
          >
            <MiniBoard light={colors.light} dark={colors.dark} texture={colors.texture} pieceSet={s.id} />
            <div className="mt-2 flex items-baseline justify-between gap-2 px-0.5">
              <span className="text-sm font-medium">{s.name}</span>
              <span className="text-[0.6875rem] text-faint">{s.category}</span>
            </div>
            <div className="px-0.5 text-[0.6875rem] text-faint">
              {s.author} · {s.license}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function BoardThemePicker() {
  const { board } = useSettings();
  const [tone, setTone] = useState<BoardThemeDef["tone"] | "Todos">("Todos");
  const tones = ["Todos", "Discreto", "Clássico", "Contrastante", "Moderno", "Colorido"] as const;
  const list = BOARD_THEMES.filter((t) => tone === "Todos" || t.tone === tone);
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Estilo de tabuleiro">
        {tones.map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={tone === c}
            onClick={() => setTone(c)}
            className={`rounded-full px-3 py-1 text-xs transition-colors ${
              tone === c ? "bg-ink text-bg" : "bg-elev text-dim hover:text-ink"
            }`}
          >
            {c}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-4">
        {list.map((t) => (
          <button
            key={t.id}
            type="button"
            className="tile"
            aria-pressed={!board.useCustomColors && board.boardTheme === t.id}
            onClick={() => setSection("board", { boardTheme: t.id, useCustomColors: false })}
          >
            <MiniBoard light={t.light} dark={t.dark} texture={board.texture ? t.texture : "none"} />
            <div className="mt-2 flex items-baseline justify-between px-0.5">
              <span className="text-sm font-medium">{t.name}</span>
              <span className="text-[0.6875rem] text-faint">{t.tone}</span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function BoardColorOptions() {
  const { board } = useSettings();
  const set = (p: Partial<typeof board>) => setSection("board", p);
  return (
    <>
      <ToggleField
        title="Cores personalizadas"
        hint="Use suas próprias cores de casas claras e escuras no lugar do estilo selecionado."
        checked={board.useCustomColors}
        onChange={(v) => set({ useCustomColors: v })}
      />
      {board.useCustomColors && (
        <Field title="Casas" hint="Clara e escura">
          <div className="flex gap-4">
            <ColorField label="Cor das casas claras" value={board.lightColor} onChange={(v) => set({ lightColor: v })} />
            <ColorField label="Cor das casas escuras" value={board.darkColor} onChange={(v) => set({ darkColor: v })} />
          </div>
        </Field>
      )}
      <ToggleField title="Textura sutil" hint="Granulado, madeira ou mármore conforme o estilo." checked={board.texture} onChange={(v) => set({ texture: v })} />
      <Field title="Cor do destaque" hint="Último lance, seleção e setas do motor.">
        <ColorField label="Cor do destaque" value={board.highlightColor} onChange={(v) => set({ highlightColor: v })} />
      </Field>
      <Field title="Cor dos movimentos possíveis">
        <ColorField label="Cor dos movimentos possíveis" value={board.hintColor} onChange={(v) => set({ hintColor: v })} />
      </Field>
      <Field title="Cor do xeque">
        <ColorField label="Cor do xeque" value={board.checkColor} onChange={(v) => set({ checkColor: v })} />
      </Field>
    </>
  );
}

export function BoardBehaviorOptions() {
  const { board } = useSettings();
  const set = (p: Partial<typeof board>) => setSection("board", p);
  return (
    <>
      <Field title="Coordenadas">
        <Segmented
          label="Coordenadas"
          value={board.coordinates}
          onChange={(v) => set({ coordinates: v })}
          options={[
            { value: "inside", label: "Nas casas" },
            { value: "off", label: "Ocultas" },
          ]}
        />
      </Field>
      <Field title="Orientação padrão" hint="“Automática” acompanha a cor do jogador contra o computador.">
        <Segmented
          label="Orientação padrão"
          value={board.defaultOrientation}
          onChange={(v) => set({ defaultOrientation: v })}
          options={[
            { value: "auto", label: "Auto" },
            { value: "white", label: "Brancas" },
            { value: "black", label: "Pretas" },
          ]}
        />
      </Field>
      <ToggleField title="Animar peças" checked={board.animations} onChange={(v) => set({ animations: v })} />
      <Field title="Velocidade da animação" hint="Menor é mais rápido.">
        <div className="w-44">
          <Slider label="Duração da animação" min={60} max={500} step={10} value={board.animationMs} onChange={(v) => set({ animationMs: v })} format={(v) => `${v} ms`} />
        </div>
      </Field>
      <ToggleField title="Destacar último lance" checked={board.showLastMove} onChange={(v) => set({ showLastMove: v })} />
      <ToggleField title="Mostrar movimentos legais" hint="Pontos nas casas de destino possíveis." checked={board.showLegalMoves} onChange={(v) => set({ showLegalMoves: v })} />
      <ToggleField title="Destacar rei em xeque" checked={board.highlightCheck} onChange={(v) => set({ highlightCheck: v })} />
      <Field title="Tamanho das peças" hint="Ajusta o preenchimento dentro da casa.">
        <div className="w-44">
          <Slider label="Tamanho das peças" min={80} max={105} value={board.pieceScale} onChange={(v) => set({ pieceScale: v })} format={(v) => `${v}%`} />
        </div>
      </Field>
      <Field title="Cantos do tabuleiro">
        <div className="w-44">
          <Slider label="Arredondamento dos cantos" min={0} max={16} value={board.cornerRadius} onChange={(v) => set({ cornerRadius: v })} format={(v) => `${v}px`} />
        </div>
      </Field>
    </>
  );
}

const THEMES: { id: ThemeId; name: string; bg: string; fg: string; line: string }[] = [
  { id: "dark", name: "Dark", bg: "#0e0f11", fg: "#ecebe6", line: "#262a2f" },
  { id: "light", name: "Light", bg: "#f3f1ec", fg: "#18191b", line: "#dedad0" },
  { id: "amoled", name: "AMOLED", bg: "#000000", fg: "#ecebe6", line: "#1d1f22" },
  { id: "custom", name: "Personalizado", bg: "#10141a", fg: "#e8ecf1", line: "#2a323d" },
];

export function AppearanceOptions() {
  const { appearance: a } = useSettings();
  const set = (p: Partial<typeof a>) => setSection("appearance", p);
  const activeAccent = a.accent;
  return (
    <>
      <Field title="Tema" stack>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Tema">
          {THEMES.map((t) => {
            const bg = t.id === "custom" ? a.custom.bg : t.bg;
            const fg = t.id === "custom" ? a.custom.text : t.fg;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => set({ theme: t.id })}
                className="tile !p-2"
                aria-pressed={a.theme === t.id}
              >
                <div className="flex h-12 flex-col justify-between rounded-lg p-2" style={{ background: bg, border: `1px solid ${t.line}` }}>
                  <span className="h-1.5 w-8 rounded-full" style={{ background: fg, opacity: 0.85 }} />
                  <span className="flex gap-1">
                    <span className="h-1.5 w-4 rounded-full" style={{ background: fg, opacity: 0.3 }} />
                    <span className="h-1.5 w-2 rounded-full" style={{ background: a.accent ?? (t.id === "light" ? "#a9711a" : "#d4a24c") }} />
                  </span>
                </div>
                <div className="mt-1.5 px-0.5 text-sm font-medium">{t.name}</div>
              </button>
            );
          })}
        </div>
      </Field>

      {a.theme === "custom" && (
        <>
          <Field title="Base do tema personalizado">
            <Segmented
              label="Base do tema"
              value={a.custom.mode}
              onChange={(v) => set({ custom: { ...a.custom, mode: v } })}
              options={[
                { value: "dark", label: "Escuro" },
                { value: "light", label: "Claro" },
              ]}
            />
          </Field>
          <Field title="Cores">
            <div className="flex gap-4">
              <ColorField label="Cor de fundo" value={a.custom.bg} onChange={(v) => set({ custom: { ...a.custom, bg: v } })} />
              <ColorField label="Cor do texto" value={a.custom.text} onChange={(v) => set({ custom: { ...a.custom, text: v } })} />
              <ColorField label="Cor de destaque" value={a.custom.accent} onChange={(v) => set({ custom: { ...a.custom, accent: v }, accent: null })} />
            </div>
          </Field>
        </>
      )}

      <Field title="Cor de destaque" hint="Usada em botões, seleção e relógio ativo." stack>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className={`btn btn-sm ${activeAccent === null ? "btn-primary" : "btn-outline"}`}
            onClick={() => set({ accent: null })}
          >
            Padrão do tema
          </button>
          {ACCENT_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.name}
              aria-label={p.name}
              aria-pressed={activeAccent === p.color}
              onClick={() => set({ accent: p.color })}
              className="h-8 w-8 rounded-full border-2 transition-transform hover:scale-110"
              style={{ background: p.color, borderColor: activeAccent === p.color ? "var(--text)" : "transparent" }}
            />
          ))}
          <ColorField label="Cor de destaque personalizada" value={activeAccent ?? "#d4a24c"} onChange={(v) => set({ accent: v })} />
        </div>
      </Field>

      <Field title="Densidade da interface">
        <Segmented
          label="Densidade"
          value={a.density}
          onChange={(v) => set({ density: v })}
          options={[
            { value: "comfortable", label: "Confortável" },
            { value: "compact", label: "Compacta" },
          ]}
        />
      </Field>
      <Field title="Escala da interface" hint="Aumenta ou reduz textos e controles.">
        <div className="w-44">
          <Slider label="Escala da interface" min={85} max={125} step={5} value={a.uiScale} onChange={(v) => set({ uiScale: v })} format={(v) => `${v}%`} />
        </div>
      </Field>
      <ToggleField title="Animações da interface" hint="Transições de menus, painéis e botões." checked={a.uiAnimations} onChange={(v) => set({ uiAnimations: v })} />
    </>
  );
}
