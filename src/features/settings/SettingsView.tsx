"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { playSound } from "@/audio/sound";
import { useUi } from "@/components/providers/AppProviders";
import { Field, Segmented, SelectBox, Slider, ToggleField } from "@/components/ui/controls";
import { Icon, type IconName } from "@/components/ui/Icon";
import { NOTATION_LABELS, type NotationStyle } from "@/core/chess/notation";
import { PIECE_SETS } from "@/customization/pieceSets";
import { engine } from "@/engine/client";
import { ENGINE_LEVELS } from "@/engine/levels";
import { useEngineSnapshot } from "@/hooks/useAnalysis";
import { TIME_CONTROLS } from "@/play/timeControls";
import { DEFAULT_SETTINGS, SHORTCUT_META } from "@/settings/defaults";
import { resetSettings, setSection, useSettings } from "@/settings/store";
import type { ShortcutAction } from "@/settings/types";
import {
  clearAllLocalData,
  exportAllPgn,
  exportSettingsJson,
  importPgnToHistory,
  importSettingsJson,
} from "@/storage/backup";
import { downloadText, pickFile } from "@/utils/files";
import { publicAssetPath } from "@/utils/publicPath";
import { AppearanceOptions, BoardBehaviorOptions, BoardColorOptions } from "../customize/pickers";

type Cat = "appearance" | "board" | "gameplay" | "audio" | "engine" | "interface" | "shortcuts" | "data" | "about";

const CATS: { id: Cat; label: string; icon: IconName }[] = [
  { id: "appearance", label: "Aparência", icon: "palette" },
  { id: "board", label: "Tabuleiro", icon: "target" },
  { id: "gameplay", label: "Jogabilidade", icon: "play" },
  { id: "audio", label: "Áudio", icon: "volume" },
  { id: "engine", label: "Stockfish", icon: "cpu" },
  { id: "interface", label: "Interface", icon: "sidebar" },
  { id: "shortcuts", label: "Atalhos", icon: "keyboard" },
  { id: "data", label: "Dados", icon: "file" },
  { id: "about", label: "Sobre e créditos", icon: "info" },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="display mb-1 text-[1.75rem]">{title}</h2>
      <div>{children}</div>
    </section>
  );
}

export function SettingsView() {
  const [cat, setCat] = useState<Cat>("appearance");
  return (
    <div className="page !max-w-5xl">
      <header className="mb-6">
        <p className="eyebrow">Preferências</p>
        <h1 className="display mt-1 text-[2.75rem] leading-none">Configurações</h1>
      </header>
      <div className="flex flex-col gap-6 md:flex-row md:gap-10">
        <nav
          aria-label="Categorias de configurações"
          className="hide-scroll -mx-5 flex flex-none gap-1 overflow-x-auto px-5 md:sticky md:top-0 md:mx-0 md:w-52 md:flex-col md:self-start md:overflow-visible md:px-0"
        >
          {CATS.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCat(c.id)}
              aria-current={cat === c.id ? "page" : undefined}
              className={`flex flex-none items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm transition-colors ${
                cat === c.id ? "bg-elev text-ink" : "text-dim hover:bg-raised hover:text-ink"
              }`}
            >
              <Icon name={c.icon} size={18} className={cat === c.id ? "text-accent" : ""} />
              {c.label}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1">
          {cat === "appearance" && (
            <Section title="Aparência">
              <AppearanceOptions />
            </Section>
          )}
          {cat === "board" && <BoardSettings />}
          {cat === "gameplay" && <GameplaySettings />}
          {cat === "audio" && <AudioSettings />}
          {cat === "engine" && <EngineSettings />}
          {cat === "interface" && <InterfaceSettings />}
          {cat === "shortcuts" && <ShortcutSettings />}
          {cat === "data" && <DataSettings />}
          {cat === "about" && <AboutSection />}
        </div>
      </div>
    </div>
  );
}

function BoardSettings() {
  return (
    <Section title="Tabuleiro">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-raised p-3 text-sm">
        <span className="text-dim">Conjuntos de peças e estilos de tabuleiro estão em Personalização.</span>
        <Link href="/customize" className="btn btn-outline btn-sm">
          <Icon name="palette" size={16} /> Abrir
        </Link>
      </div>
      <BoardBehaviorOptions />
      <p className="eyebrow mb-1 mt-6">Cores</p>
      <BoardColorOptions />
    </Section>
  );
}

function GameplaySettings() {
  const { gameplay: g } = useSettings();
  const set = (p: Partial<typeof g>) => setSection("gameplay", p);
  return (
    <Section title="Jogabilidade">
      <ToggleField title="Arrastar peças" hint="Segure e solte a peça na casa de destino." checked={g.drag} onChange={(v) => (!v && !g.clickToMove ? set({ drag: false, clickToMove: true }) : set({ drag: v }))} />
      <ToggleField title="Selecionar e mover" hint="Toque na peça e depois na casa de destino." checked={g.clickToMove} onChange={(v) => (!v && !g.drag ? set({ clickToMove: false, drag: true }) : set({ clickToMove: v }))} />
      <ToggleField title="Confirmar lances" hint="Mostra uma prévia e pede confirmação antes de jogar (útil em telas de toque)." checked={g.confirmMoves} onChange={(v) => set({ confirmMoves: v })} />
      <Field title="Promoção de peão" hint="“Perguntar” abre a escolha entre dama, torre, bispo e cavalo.">
        <Segmented
          label="Promoção"
          value={g.promotion}
          onChange={(v) => set({ promotion: v })}
          options={[
            { value: "ask", label: "Perguntar" },
            { value: "queen", label: "Sempre dama" },
          ]}
        />
      </Field>
      <ToggleField title="Permitir desfazer (padrão)" hint="Valor inicial ao criar uma partida contra o computador." checked={g.allowUndo} onChange={(v) => set({ allowUndo: v })} />
      <ToggleField title="Girar tabuleiro a cada lance" hint="No modo de dois jogadores, o tabuleiro vira para quem joga." checked={g.autoFlipLocal} onChange={(v) => set({ autoFlipLocal: v })} />
      <ToggleField title="Ocultar informações de quem joga" hint="No modo de dois jogadores, esconde nome e peças capturadas do jogador da vez." checked={g.hideTurnInfoLocal} onChange={(v) => set({ hideTurnInfoLocal: v })} />
      <ToggleField title="Confirmar ao abandonar" checked={g.confirmResign} onChange={(v) => set({ confirmResign: v })} />
      <Field title="Notação dos lances" hint="Aplica-se à lista de lances e à análise.">
        <SelectBox
          label="Notação"
          value={g.notation}
          onChange={(v: NotationStyle) => set({ notation: v })}
          options={(Object.keys(NOTATION_LABELS) as NotationStyle[]).map((k) => ({ value: k, label: NOTATION_LABELS[k] }))}
        />
      </Field>
    </Section>
  );
}

function AudioSettings() {
  const { audio: a } = useSettings();
  const set = (p: Partial<typeof a>) => setSection("audio", p);
  return (
    <Section title="Áudio">
      <ToggleField title="Sons ativados" hint="Sons sintetizados, discretos e sem arquivos externos." checked={a.enabled} onChange={(v) => set({ enabled: v })} />
      <Field title="Volume">
        <div className="w-48">
          <Slider label="Volume" min={0} max={100} value={a.volume} onChange={(v) => set({ volume: v })} format={(v) => `${v}%`} />
        </div>
      </Field>
      <ToggleField title="Lance" checked={a.move} onChange={(v) => set({ move: v })} disabled={!a.enabled} />
      <ToggleField title="Captura" checked={a.capture} onChange={(v) => set({ capture: v })} disabled={!a.enabled} />
      <ToggleField title="Xeque" checked={a.check} onChange={(v) => set({ check: v })} disabled={!a.enabled} />
      <ToggleField title="Fim de partida" checked={a.gameEnd} onChange={(v) => set({ gameEnd: v })} disabled={!a.enabled} />
      <ToggleField title="Interface" hint="Cliques de confirmação e alertas de lance inválido." checked={a.ui} onChange={(v) => set({ ui: v })} disabled={!a.enabled} />
      <div className="flex flex-wrap gap-2 pt-4">
        {(["move", "capture", "check", "castle", "end", "error"] as const).map((k) => (
          <button key={k} type="button" className="btn btn-outline btn-sm" onClick={() => playSound(k)}>
            <Icon name="volume" size={16} /> {{ move: "Lance", capture: "Captura", check: "Xeque", castle: "Roque", end: "Fim", error: "Inválido" }[k]}
          </button>
        ))}
      </div>
    </Section>
  );
}

function EngineSettings() {
  const { engine: e } = useSettings();
  const snap = useEngineSnapshot();
  const set = (p: Partial<typeof e>) => setSection("engine", p);
  return (
    <Section title="Stockfish">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-raised p-3 text-sm">
        <span className="text-dim">
          {snap.name ?? "Stockfish 19 Lite (WebAssembly, 1 thread)"} ·{" "}
          {{ idle: "carrega sob demanda", loading: "carregando…", ready: "pronto", searching: "analisando", error: "erro" }[snap.status]}
          {snap.backend === "asm" && " · modo asm.js (lento)"}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            className="btn btn-outline btn-sm"
            onClick={() => {
              engine.reset();
              void engine.warmUp().catch(() => undefined);
            }}
            disabled={snap.status === "loading"}
          >
            Testar motor
          </button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => engine.terminate()} disabled={snap.status === "idle"}>
            Liberar memória
          </button>
        </div>
      </div>
      {snap.error && <p className="mb-2 text-sm text-danger">{snap.error}</p>}
      <p className="eyebrow mb-1 mt-4">Contra o computador</p>
      <Field title="Dificuldade padrão">
        <SelectBox label="Dificuldade padrão" value={e.defaultLevel} onChange={(v) => set({ defaultLevel: v })} options={ENGINE_LEVELS.map((l) => ({ value: l.id, label: `${l.id}. ${l.name} (~${l.elo})` }))} />
      </Field>
      <Field title="Cor padrão">
        <Segmented label="Cor padrão" value={e.defaultColor} onChange={(v) => set({ defaultColor: v })} options={[{ value: "white", label: "Brancas" }, { value: "random", label: "Aleatório" }, { value: "black", label: "Pretas" }]} />
      </Field>
      <Field title="Controle de tempo padrão">
        <SelectBox label="Controle de tempo" value={e.defaultTimeControl} onChange={(v) => set({ defaultTimeControl: v })} options={TIME_CONTROLS.map((t) => ({ value: t.id, label: t.id === "none" ? t.label : `${t.label} · ${t.group}` }))} />
      </Field>
      <Field title="Tempo de reflexão" hint="Tempo máximo por lance do computador (níveis 1–2 usam tempos mínimos próprios).">
        <div className="w-48"><Slider label="Tempo de reflexão" min={100} max={5000} step={100} value={e.thinkMs} onChange={(v) => set({ thinkMs: v })} format={(v) => `${(v / 1000).toFixed(1)} s`} /></div>
      </Field>
      <Field title="Atraso mínimo de resposta" hint="Evita jogadas instantâneas e dá ritmo natural à partida.">
        <div className="w-48"><Slider label="Atraso mínimo" min={0} max={2000} step={50} value={e.minThinkMs} onChange={(v) => set({ minThinkMs: v })} format={(v) => `${v} ms`} /></div>
      </Field>

      <p className="eyebrow mb-1 mt-6">Análise</p>
      <Field title="Profundidade" hint="Valores altos são mais precisos e mais lentos em aparelhos modestos.">
        <div className="w-48"><Slider label="Profundidade da análise" min={6} max={30} value={e.analysisDepth} onChange={(v) => set({ analysisDepth: v })} format={(v) => `${v}`} /></div>
      </Field>
      <Field title="Tempo máximo por posição" hint="0 = limitar apenas pela profundidade.">
        <div className="w-48"><Slider label="Tempo de análise" min={0} max={30000} step={1000} value={e.analysisMoveTime} onChange={(v) => set({ analysisMoveTime: v })} format={(v) => (v === 0 ? "sem limite" : `${v / 1000} s`)} /></div>
      </Field>
      <Field title="Linhas simultâneas (MultiPV)" hint="Quantas melhores linhas exibir. Mais linhas exigem mais processamento.">
        <Segmented label="MultiPV" value={e.multiPv} onChange={(v) => set({ multiPv: v })} options={[{ value: 1, label: "1" }, { value: 2, label: "2" }, { value: 3, label: "3" }, { value: 4, label: "4" }]} />
      </Field>
      <Field title="Memória do motor (Hash)" hint="Tabela de transposição. Reduza em aparelhos com pouca memória.">
        <Segmented label="Hash" value={e.hashMb} onChange={(v) => set({ hashMb: v })} options={[{ value: 16, label: "16 MB" }, { value: 32, label: "32 MB" }, { value: 64, label: "64 MB" }, { value: 128, label: "128 MB" }]} />
      </Field>
      <Field title="Profundidade da revisão" hint="Usada ao revisar a partida inteira.">
        <div className="w-48"><Slider label="Profundidade da revisão" min={6} max={20} value={e.reviewDepth} onChange={(v) => set({ reviewDepth: v })} /></div>
      </Field>
      <ToggleField title="Analisar automaticamente ao abrir a Análise" checked={e.autoAnalyze} onChange={(v) => set({ autoAnalyze: v })} />

      <p className="eyebrow mb-1 mt-6">Avaliação</p>
      <Field title="Unidade">
        <Segmented label="Unidade de avaliação" value={e.evalUnit} onChange={(v) => set({ evalUnit: v })} options={[{ value: "pawns", label: "Peões (+0.35)" }, { value: "centipawns", label: "Centipeões (+35)" }]} />
      </Field>
      <ToggleField title="Barra de avaliação" checked={e.showEvalBar} onChange={(v) => set({ showEvalBar: v })} />
      <ToggleField title="Seta do melhor lance" checked={e.showBestArrow} onChange={(v) => set({ showBestArrow: v })} />
      <ToggleField title="Linhas do motor" checked={e.showEngineLines} onChange={(v) => set({ showEngineLines: v })} />
    </Section>
  );
}

function InterfaceSettings() {
  const { interface: i } = useSettings();
  const set = (p: Partial<typeof i>) => setSection("interface", p);
  return (
    <Section title="Interface">
      <ToggleField title="Lista de lances" checked={i.showMoveList} onChange={(v) => set({ showMoveList: v })} />
      <ToggleField title="Peças capturadas" checked={i.showCaptured} onChange={(v) => set({ showCaptured: v })} />
      <ToggleField title="Relógios" hint="Oculta os relógios exibidos nas partidas com controle de tempo." checked={i.showClocks} onChange={(v) => set({ showClocks: v })} />
      <ToggleField title="Notificações" hint="Mensagens rápidas de confirmação. Erros sempre aparecem." checked={i.notifications} onChange={(v) => set({ notifications: v })} />
      <ToggleField title="Vibração em lances (celulares)" checked={i.haptics} onChange={(v) => set({ haptics: v })} />
      <Field title="Lado do painel">
        <Segmented label="Lado do painel" value={i.panelSide} onChange={(v) => set({ panelSide: v })} options={[{ value: "right", label: "Direita" }, { value: "left", label: "Esquerda" }]} />
      </Field>
      <ToggleField title="Navegação recolhida" hint="Mostra apenas ícones na barra lateral (desktop)." checked={i.navCollapsed} onChange={(v) => set({ navCollapsed: v })} />
    </Section>
  );
}

function ShortcutSettings() {
  const { interface: i } = useSettings();
  const [capturing, setCapturing] = useState<ShortcutAction | null>(null);
  const ui = useUi();

  useEffect(() => {
    if (!capturing) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") return setCapturing(null);
      if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const reserved = [" ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "Escape", "Tab", "Enter"];
      if (reserved.includes(key)) {
        ui.toast("Essa tecla já é usada pela navegação.", "error");
        return;
      }
      const clash = (Object.keys(i.shortcuts) as ShortcutAction[]).find((a) => a !== capturing && i.shortcuts[a] === key);
      if (clash) {
        ui.toast(`“${key}” já está em uso por “${SHORTCUT_META[clash].label}”.`, "error");
        return;
      }
      setSection("interface", { shortcuts: { ...i.shortcuts, [capturing]: key } });
      setCapturing(null);
    };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [capturing, i.shortcuts, ui]);

  return (
    <Section title="Atalhos de teclado">
      {(Object.keys(SHORTCUT_META) as ShortcutAction[]).map((a) => (
        <Field key={a} title={SHORTCUT_META[a].label} hint={SHORTCUT_META[a].hint}>
          <button type="button" className="btn btn-outline btn-sm min-w-24" onClick={() => setCapturing(capturing === a ? null : a)}>
            {capturing === a ? "Pressione uma tecla…" : <span className="kbd">{i.shortcuts[a] === " " ? "Espaço" : i.shortcuts[a]}</span>}
          </button>
        </Field>
      ))}
      <div className="pt-3">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSection("interface", { shortcuts: DEFAULT_SETTINGS.interface.shortcuts })}>
          Restaurar atalhos padrão
        </button>
      </div>
      <p className="eyebrow mb-2 mt-6">Fixos</p>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 text-sm text-dim">
        {[
          ["← →", "Lance anterior / seguinte"],
          ["Home / End", "Início / fim da partida"],
          ["Espaço", "Reproduzir ou pausar (análise e histórico)"],
          ["Esc", "Fechar menus, painéis e promoção"],
        ].map(([k, d]) => (
          <div key={k} className="contents">
            <dt><span className="kbd">{k}</span></dt>
            <dd>{d}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

function DataSettings() {
  const ui = useUi();
  const [busy, setBusy] = useState(false);

  const exportSettings = () => {
    downloadText("vanta-chess-configuracoes.json", exportSettingsJson(), "application/json");
    ui.toast("Configurações exportadas.", "success");
  };
  const importSettings = async () => {
    const f = await pickFile(".json,application/json");
    if (!f) return;
    const ok = importSettingsJson(await f.text());
    ui.toast(ok ? "Configurações importadas." : "Arquivo de configurações inválido.", ok ? "success" : "error");
  };
  const exportPgn = async () => {
    try {
      const { text, count } = await exportAllPgn();
      if (!count) return ui.toast("O histórico está vazio.", "error");
      downloadText("vanta-chess-partidas.pgn", text, "application/x-chess-pgn");
      ui.toast(`${count} partidas exportadas.`, "success");
    } catch {
      ui.toast("Falha ao ler o histórico.", "error");
    }
  };
  const importPgn = async () => {
    const f = await pickFile(".pgn,.txt,text/plain");
    if (!f) return;
    setBusy(true);
    try {
      const n = await importPgnToHistory(await f.text());
      ui.toast(n ? `${n} partida(s) importada(s) para o histórico.` : "Nenhuma partida válida encontrada.", n ? "success" : "error");
    } catch {
      ui.toast("Falha ao importar.", "error");
    } finally {
      setBusy(false);
    }
  };
  const reset = async () => {
    const ok = await ui.confirm({ title: "Restaurar padrões?", message: "Todas as configurações voltam ao padrão. Seu histórico não é afetado.", confirmLabel: "Restaurar", danger: true });
    if (ok) {
      resetSettings();
      ui.toast("Configurações restauradas.", "success");
    }
  };
  const wipe = async () => {
    const ok = await ui.confirm({ title: "Limpar todos os dados locais?", message: "Isso apaga configurações, histórico de partidas e a partida em andamento deste navegador. Não há como desfazer.", confirmLabel: "Apagar tudo", danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      await clearAllLocalData();
      window.location.reload();
    } catch {
      ui.toast("Não foi possível limpar todos os dados.", "error");
      setBusy(false);
    }
  };

  return (
    <Section title="Dados">
      <Field title="Partidas (PGN)" hint="Exporte todo o histórico ou importe partidas de outros programas.">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void exportPgn()}><Icon name="download" size={16} /> Exportar</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void importPgn()} disabled={busy}><Icon name="upload" size={16} /> Importar</button>
        </div>
      </Field>
      <Field title="Configurações" hint="Arquivo JSON com todas as suas preferências, para backup ou outro dispositivo.">
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn btn-outline btn-sm" onClick={exportSettings}><Icon name="download" size={16} /> Exportar</button>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => void importSettings()}><Icon name="upload" size={16} /> Importar</button>
        </div>
      </Field>
      <Field title="Restaurar padrões" hint="Volta as configurações ao estado original.">
        <button type="button" className="btn btn-outline btn-sm" onClick={() => void reset()}>Restaurar</button>
      </Field>
      <Field title="Limpar dados locais" hint="Apaga configurações, histórico e partida em andamento.">
        <button type="button" className="btn btn-danger btn-sm" onClick={() => void wipe()} disabled={busy}><Icon name="trash" size={16} /> Limpar</button>
      </Field>
    </Section>
  );
}

function AboutSection() {
  return (
    <Section title="Sobre e créditos">
      <p className="mb-4 max-w-xl text-sm leading-relaxed text-dim">
        VANTA CHESS — <em>Chess, your way.</em> Todo o processamento acontece no seu dispositivo: o motor roda em um Web Worker e o histórico fica no IndexedDB do navegador.
      </p>
      <h3 className="eyebrow mb-2">Motor</h3>
      <p className="mb-5 text-sm text-dim">
        <a className="underline" href="https://stockfishchess.org" target="_blank" rel="noreferrer">Stockfish</a> 19 compilado para WebAssembly por Nathan Rugg (
        <a className="underline" href="https://github.com/nmrugg/stockfish.js/tree/v19.0.2" target="_blank" rel="noreferrer">stockfish.js</a>), licença GPL-3.0. <a className="underline" href={publicAssetPath("/engine/COPYING.txt")} target="_blank" rel="noreferrer">Licença</a> e <a className="underline" href={publicAssetPath("/engine/stockfish.js-v19.0.2-source.tar.gz")} download>código-fonte correspondente (v19.0.2)</a>.
      </p>
      <h3 className="eyebrow mb-2">Regras</h3>
      <p className="mb-5 text-sm text-dim">
        <a className="underline" href="https://github.com/jhlywa/chess.js" target="_blank" rel="noreferrer">chess.js</a> (BSD-2-Clause) valida lances, xeque-mate, afogamento, repetição e regra dos 50 lances.
      </p>
      <h3 className="eyebrow mb-2">Conjuntos de peças</h3>
      <ul className="mb-5 divide-y divide-line/60 text-sm">
        {PIECE_SETS.map((s) => (
          <li key={s.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
            <span className="font-medium">{s.name} <span className="font-normal text-faint">· {s.author}</span></span>
            <span className="text-xs text-dim">
              <a className="underline" href={s.licenseUrl} target="_blank" rel="noreferrer">{s.license}</a> ·{" "}
              <a className="underline" href={s.source} target="_blank" rel="noreferrer">fonte</a>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-xs leading-relaxed text-faint">
        Conjuntos distribuídos a partir do repositório lichess-org/lila (arquivo COPYING.md) e dos repositórios dos autores. Apenas licenças que permitem redistribuição foram incluídas; conjuntos “não comerciais” foram deliberadamente excluídos. Sons são sintetizados pelo próprio app (Web Audio). Tipografia: Geist e Instrument Serif (SIL OFL 1.1).
      </p>
    </Section>
  );
}
