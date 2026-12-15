"use client";

import { Icon } from "@/components/ui/Icon";
import { Field, Segmented, ToggleField } from "@/components/ui/controls";
import type { PlayMode } from "@/core/controller/types";
import { ENGINE_LEVELS } from "@/engine/levels";
import { TIME_CONTROLS } from "@/play/timeControls";

export interface SetupForm {
  mode: PlayMode;
  color: "white" | "black" | "random";
  level: number;
  timeControl: string;
  allowUndo: boolean;
  whiteName: string;
  blackName: string;
}

export function NewGamePanel({
  form,
  setForm,
  onStart,
  onCancel,
  starting,
}: {
  form: SetupForm;
  setForm: (f: SetupForm) => void;
  onStart: () => void;
  onCancel?: () => void;
  starting: boolean;
}) {
  const set = <K extends keyof SetupForm>(k: K, v: SetupForm[K]) => setForm({ ...form, [k]: v });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="scroll-y flex-1 pr-1">
        <p className="eyebrow">Nova partida</p>
        <h1 className="display mb-4 mt-1 text-[2rem] leading-none">Jogar</h1>

        <Segmented
          label="Modo de jogo"
          className="w-full [&>button]:flex-1"
          value={form.mode}
          onChange={(v) => set("mode", v)}
          options={[
            { value: "engine", label: "Contra o computador" },
            { value: "local", label: "Dois jogadores" },
          ]}
        />

        {form.mode === "engine" ? (
          <>
            <Field title="Suas peças" stack>
              <Segmented
                label="Cor das peças"
                className="w-full [&>button]:flex-1"
                value={form.color}
                onChange={(v) => set("color", v)}
                options={[
                  { value: "white", label: "Brancas" },
                  { value: "random", label: "Aleatório" },
                  { value: "black", label: "Pretas" },
                ]}
              />
            </Field>
            <Field
              title="Dificuldade"
              hint="O Elo é uma estimativa aproximada, derivada dos limites de força do Stockfish."
              stack
            >
              <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Dificuldade">
                {ENGINE_LEVELS.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    role="radio"
                    aria-checked={form.level === l.id}
                    onClick={() => set("level", l.id)}
                    className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                      form.level === l.id
                        ? "border-accent bg-accent/10"
                        : "border-line bg-raised hover:border-faint"
                    }`}
                  >
                    <div className="text-sm font-medium">{l.name}</div>
                    <div className="num text-xs text-faint">~{l.elo}</div>
                  </button>
                ))}
              </div>
            </Field>
          </>
        ) : (
          <Field title="Jogadores" hint="Os nomes aparecem no relógio e no PGN." stack>
            <div className="grid grid-cols-2 gap-2">
              <input
                className="input"
                aria-label="Nome das brancas"
                placeholder="Brancas"
                maxLength={24}
                value={form.whiteName}
                onChange={(e) => set("whiteName", e.target.value)}
              />
              <input
                className="input"
                aria-label="Nome das pretas"
                placeholder="Pretas"
                maxLength={24}
                value={form.blackName}
                onChange={(e) => set("blackName", e.target.value)}
              />
            </div>
          </Field>
        )}

        <Field title="Controle de tempo" stack>
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Controle de tempo">
            {TIME_CONTROLS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={form.timeControl === t.id}
                onClick={() => set("timeControl", t.id)}
                className={`rounded-lg border px-3 py-1.5 text-sm transition-colors ${
                  form.timeControl === t.id
                    ? "border-accent bg-accent/10 text-ink"
                    : "border-line text-dim hover:border-faint hover:text-ink"
                }`}
                title={`${t.group}${t.incrementSec ? ` · +${t.incrementSec}s por lance` : ""}`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </Field>

        {form.mode === "engine" && (
          <ToggleField
            title="Permitir desfazer"
            hint="Desfaz seu último lance e a resposta do computador."
            checked={form.allowUndo}
            onChange={(v) => set("allowUndo", v)}
          />
        )}
      </div>

      <div className="mt-3 flex gap-2 pb-1">
        {onCancel && (
          <button type="button" className="btn btn-outline" onClick={onCancel}>
            Voltar
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary btn-lg flex-1"
          onClick={onStart}
          disabled={starting}
        >
          {starting ? <span className="spinner" /> : <Icon name="play" size={18} />}
          Começar partida
        </button>
      </div>
    </div>
  );
}
