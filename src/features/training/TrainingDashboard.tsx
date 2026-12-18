"use client";

import type { Dispatch, SetStateAction } from "react";
import { Icon, type IconName } from "@/components/ui/Icon";
import { band, puzzles } from "./engine";
import {
  defaultOptions,
  summarize,
  type Entry,
  type Options,
  type SessionRecord,
} from "./session";

// Presentation labels only: rating bands, puzzle data and saved options are unchanged.
export const difficultyLabels = [
  "Fácil",
  "Intermediário",
  "Difícil",
  "Especialista",
] as const;
const ratings = ["< 1200", "1200–1599", "1600–1999", "2000+"];
const descriptions = [
  "Reconheça padrões e encontre lances decisivos.",
  "Combine ideias e aprimore sua visão tática.",
  "Calcule com precisão em posições exigentes.",
  "Encare os desafios mais complexos da base.",
];
const times = [
  { value: 0, label: "Sem limite" },
  { value: 60, label: "1 minuto" },
  { value: 180, label: "3 minutos" },
  { value: 300, label: "5 minutos" },
  { value: 600, label: "10 minutos" },
];
export function formatTime(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

interface Props {
  options: Options;
  setOptions: Dispatch<SetStateAction<Options>>;
  available: number;
  themes: string[];
  history: Entry[];
  legacy: { id: string; result: string; date: string }[];
  sessions: SessionRecord[];
  storageError: boolean;
  finished: boolean;
  endReason: "completed" | "abandoned";
  onBegin: (options?: Options) => void;
}

function Metric({
  icon,
  label,
  value,
  note,
}: {
  icon: IconName;
  label: string;
  value: string | number;
  note: string;
}) {
  return (
    <div className="training-metric">
      <div className="flex items-center gap-2 text-dim text-xs">
        <Icon name={icon} size={16} />
        {label}
      </div>
      <p className="num mt-3 text-3xl">{value}</p>
      <p className="mt-1 text-xs text-dim">{note}</p>
    </div>
  );
}

export function TrainingDashboard({
  options,
  setOptions,
  available,
  themes,
  history,
  legacy,
  sessions,
  storageError,
  finished,
  endReason,
  onBegin,
}: Props) {
  const stats = summarize(history);
  const set = <K extends keyof Options>(key: K, value: Options[K]) =>
    setOptions((prev) => ({ ...prev, [key]: value }));
  const toggle = <T,>(list: T[], value: T) =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
  return (
    <div className="page training-page">
      <header className="training-header">
        <div>
          <p className="eyebrow flex items-center gap-2">
            <Icon name="target" size={15} /> SEU PRÓXIMO LANCE
          </p>
          <h1 className="display training-title">
            Treine seu <em className="text-accent">olhar.</em>
          </h1>
          <p className="text-dim max-w-lg leading-relaxed">
            Cada posição, uma oportunidade de evoluir. Desenvolva sua visão
            tática com problemas reais de xadrez.
          </p>
        </div>
        <div className="training-library">
          <span className="display text-accent">{puzzles.length}</span>
          <div>
            <p className="text-sm">posições para explorar</p>
            <p className="text-xs text-dim mt-1">
              4 dificuldades · Base Lichess
            </p>
          </div>
        </div>
      </header>

      {finished && (
        <div className="training-notice" role="status">
          <Icon name={endReason === "completed" ? "check" : "flag"} size={20} />
          <div>
            <p className="font-medium">
              {endReason === "abandoned"
                ? "Sessão abandonada"
                : "Sessão concluída"}
            </p>
            <p className="text-sm text-dim">
              Seu progresso foi registrado. Confira os resultados ou comece um
              novo desafio.
            </p>
          </div>
          <a href="#training-history" className="text-sm text-accent">
            Ver histórico ↓
          </a>
        </div>
      )}
      {storageError && (
        <p role="alert" className="training-notice text-danger">
          Não foi possível salvar o progresso neste navegador.
        </p>
      )}

      <section aria-label="Resumo do progresso" className="training-metrics">
        <Metric
          icon="check"
          label="Problemas resolvidos"
          value={stats.solved}
          note={`${stats.attempts} tentativas registradas`}
        />
        <Metric
          icon="target"
          label="Precisão"
          value={history.length ? `${stats.accuracy.toFixed(1)}%` : "—"}
          note="Sem erros e sem dicas"
        />
        <Metric
          icon="sparkle"
          label="Melhor sequência"
          value={stats.best}
          note="Resoluções sem ajuda ou erro"
        />
        <Metric
          icon="history"
          label="Tempo médio"
          value={history.length ? formatTime(stats.averageMs) : "—"}
          note="Por tentativa registrada"
        />
      </section>

      <nav className="training-section-nav" aria-label="Nesta área">
        <a href="#training-problems">
          <Icon name="target" size={16} />
          Solução de problemas
        </a>
        <a href="#training-custom">
          <Icon name="settings" size={16} />
          Personalizado
        </a>
        <a href="#training-history">
          <Icon name="history" size={16} />
          Histórico
        </a>
      </nav>

      <section
        id="training-problems"
        className="training-section"
        aria-labelledby="training-problems-title"
      >
        <div className="training-section-heading">
          <div>
            <p className="eyebrow">01 / PRATIQUE</p>
            <h2 id="training-problems-title" className="display text-3xl mt-1">
              Solução de problemas
            </h2>
          </div>
          <p className="text-sm text-dim">
            Escolha um nível. Encontre o melhor lance.
          </p>
        </div>
        <div className="training-difficulties">
          {difficultyLabels.map((label, i) => (
            <button
              key={label}
              className="training-difficulty"
              onClick={() => onBegin({ ...defaultOptions, difficulties: [i] })}
              aria-label={`Iniciar treino ${label}`}
            >
              <div className="flex justify-between items-center">
                <span className="training-level" aria-hidden="true">
                  {[0, 1, 2, 3].map((n) => (
                    <i key={n} data-on={n <= i} />
                  ))}
                </span>
                <span className="text-xs text-dim num">{ratings[i]}</span>
              </div>
              <h3 className="display text-2xl mt-5">{label}</h3>
              <p className="text-sm text-dim mt-2 leading-relaxed">
                {descriptions[i]}
              </p>
              <span className="training-difficulty-footer">
                <span>
                  {puzzles.filter((p) => band(p.rating) === i).length} problemas
                </span>
                <Icon name="right" size={17} />
              </span>
            </button>
          ))}
        </div>
        <p className="text-xs text-dim mt-3">
          Início rápido: até 5 problemas, ordem aleatória, dicas e respostas
          disponíveis, sem limite de tempo.
        </p>
      </section>

      <div className="training-columns">
        <section
          id="training-custom"
          className="training-section training-custom"
          aria-labelledby="training-custom-title"
        >
          <div className="training-section-heading">
            <div>
              <p className="eyebrow">02 / DO SEU JEITO</p>
              <h2 id="training-custom-title" className="display text-3xl mt-1">
                Treino personalizado
              </h2>
            </div>
            <Icon name="settings" size={22} className="text-accent" />
          </div>
          <p className="text-sm text-dim mb-6">
            Defina seu foco e construa uma sessão no seu ritmo.
          </p>
          <fieldset>
            <legend className="training-label">
              Dificuldades{" "}
              <span className="font-normal text-dim">
                · selecione uma ou mais
              </span>
            </legend>
            <div className="training-choices">
              {difficultyLabels.map((label, i) => (
                <label
                  key={label}
                  data-selected={options.difficulties.includes(i)}
                >
                  <input
                    type="checkbox"
                    checked={options.difficulties.includes(i)}
                    onChange={() =>
                      set("difficulties", toggle(options.difficulties, i))
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="mt-6">
            <legend className="training-label">
              Temas{" "}
              <span className="font-normal text-dim">
                ·{" "}
                {options.themes.length
                  ? `${options.themes.length} selecionados`
                  : "todos"}
              </span>
            </legend>
            <p className="text-xs text-dim mb-3">
              O problema deve conter todos os temas selecionados. Os nomes
              originais da base são preservados.
            </p>
            <div className="training-themes">
              {themes.map((t) => (
                <label key={t} data-selected={options.themes.includes(t)}>
                  <input
                    type="checkbox"
                    checked={options.themes.includes(t)}
                    onChange={() => set("themes", toggle(options.themes, t))}
                  />
                  {t}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="training-count mt-6">
            <label className="training-label">
              Quantidade
              <input
                className="input mt-2"
                type="number"
                min="1"
                max="1000"
                value={options.count ?? 5}
                disabled={options.count === null}
                onChange={(e) =>
                  set(
                    "count",
                    Math.max(
                      1,
                      Math.min(1000, Math.floor(Number(e.target.value) || 1)),
                    ),
                  )
                }
              />
            </label>
            <label className="training-check">
              <input
                type="checkbox"
                checked={options.count === null}
                onChange={(e) => set("count", e.target.checked ? null : 5)}
              />
              Quantidade indeterminada
            </label>
          </div>
          <details className="training-advanced">
            <summary>
              <span className="flex items-center gap-2">
                <Icon name="settings" size={16} />
                Configurações avançadas
              </span>
              <Icon name="down" size={16} />
            </summary>
            <div className="training-time-controls">
              {(
                [
                  ["perPuzzle", "Tempo por problema"],
                  ["total", "Tempo total"],
                ] as const
              ).map(([key, label]) => (
                <label className="training-label" key={key}>
                  {label}
                  <select
                    className="input mt-2"
                    value={options[key]}
                    onChange={(e) => set(key, Number(e.target.value))}
                  >
                    {times.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="training-switches">
              {(
                [
                  ["retryWrong", "Repetir problemas com erro ou desistência"],
                  ["hints", "Permitir dicas"],
                  ["reveal", "Permitir revelar solução"],
                  ["shuffle", "Misturar ordem"],
                  ["repeat", "Permitir repetição para completar a quantidade"],
                ] as const
              ).map(([key, label]) => (
                <label className="training-check" key={key}>
                  <input
                    type="checkbox"
                    checked={options[key]}
                    onChange={(e) => set(key, e.target.checked)}
                  />
                  {label}
                </label>
              ))}
            </div>
            <p className="text-xs text-dim leading-relaxed mt-4">
              Quantidade indeterminada percorre o conjunto novamente quando ele
              termina. Repetições de erros são adicionadas ao fim da fila. Os
              relógios continuam enquanto a página estiver fechada. A sessão é
              retomada neste navegador.
            </p>
          </details>
          <div className="training-start">
            <p className="text-sm" aria-live="polite">
              <strong className="text-accent num">{available}</strong> problemas
              correspondem aos filtros
              {options.count !== null && !options.repeat
                ? `; até ${Math.min(options.count, available)} na sessão inicial`
                : ""}
              .
            </p>
            {!available && (
              <p className="text-sm text-dim mt-2">
                Selecione uma dificuldade ou remova temas para encontrar
                problemas.
              </p>
            )}
            <button
              className="btn btn-primary w-full mt-4"
              onClick={() => onBegin()}
              disabled={!available}
            >
              <Icon name="play" size={17} />
              Começar
            </button>
          </div>
        </section>

        <section
          className="training-section training-performance"
          aria-labelledby="training-performance-title"
        >
          <p className="eyebrow">SEU PERCURSO</p>
          <h2 id="training-performance-title" className="display text-3xl mt-1">
            Progresso e histórico
          </h2>
          <p className="text-sm text-dim mt-2 mb-6">
            Evolução construída, posição por posição.
          </p>
          {!history.length && (
            <div className="training-empty">
              <Icon name="target" size={28} />
              <h3 className="display text-2xl mt-3">
                Seu primeiro lance começa aqui.
              </h3>
              <p className="text-sm text-dim mt-2">
                Resolva um problema para começar a acompanhar seu desempenho.
              </p>
            </div>
          )}
          <dl className="training-session-stats">
            {[
              [
                "Sessões concluídas",
                sessions.filter((r) => r.status === "completed").length,
              ],
              [
                "Abandonadas",
                sessions.filter((r) => r.status === "abandoned").length,
              ],
              ["Retomadas", sessions.reduce((sum, r) => sum + r.resumes, 0)],
              [
                "Desistências",
                history.filter((e) => e.result === "desistiu").length,
              ],
              [
                "Expirados",
                history.filter((e) => e.result === "tempo esgotado").length,
              ],
              ["Erros de lance", stats.errors],
            ].map(([label, value]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd className="num">{value}</dd>
              </div>
            ))}
          </dl>
          <h3 className="training-label mt-7">Por dificuldade</h3>
          <div className="training-breakdown">
            {difficultyLabels.map((label, i) => {
              const s = summarize(history.filter((e) => band(e.rating) === i));
              return (
                <div key={label}>
                  <div className="flex justify-between gap-2 text-sm">
                    <span>{label}</span>
                    <span className="num text-dim">
                      {s.solved}/{s.attempts}
                    </span>
                  </div>
                  <progress
                    aria-label={`Precisão ${label}`}
                    max={100}
                    value={s.accuracy}
                  />
                  <p className="text-xs text-dim">
                    {s.accuracy.toFixed(1)}% sem ajuda ou erro · {s.errors}{" "}
                    erros · média {formatTime(s.averageMs)}
                  </p>
                </div>
              );
            })}
          </div>
          <p className="text-xs text-dim leading-relaxed mt-6">
            Precisão e sequência contam problemas resolvidos sem erros nem dica;
            tempo médio inclui tentativas concluídas, desistências e tempo
            esgotado.
          </p>
          <details className="training-theme-stats">
            <summary>Desempenho por tema</summary>
            {Array.from(new Set(history.flatMap((e) => e.themes)))
              .sort()
              .map((t) => {
                const s = summarize(
                  history.filter((e) => e.themes.includes(t)),
                );
                return (
                  <p key={t} className="text-xs text-dim mt-3">
                    <span className="text-ink">{t}</span>: {s.solved}/
                    {s.attempts} · {s.errors} erros · média{" "}
                    {formatTime(s.averageMs)} · {s.accuracy.toFixed(1)}%
                  </p>
                );
              })}
            {!history.length && (
              <p className="text-xs text-dim mt-3">
                Os temas aparecerão após sua primeira tentativa.
              </p>
            )}
          </details>
        </section>
      </div>

      <section
        id="training-history"
        className="training-section"
        aria-labelledby="training-history-title"
      >
        <div className="training-section-heading">
          <div>
            <p className="eyebrow">03 / REVISITE</p>
            <h2 id="training-history-title" className="display text-3xl mt-1">
              Histórico recente
            </h2>
          </div>
          <span className="text-xs text-dim">
            Últimas {Math.min(30, history.length)} tentativas
          </span>
        </div>
        {history.length ? (
          <ul className="training-history-list">
            {history.slice(0, 30).map((h, i) => (
              <li key={`${h.date}-${i}`}>
                <span
                  className="training-result-icon"
                  data-solved={h.result === "resolvido"}
                >
                  <Icon
                    name={h.result === "resolvido" ? "check" : "flag"}
                    size={18}
                  />
                </span>
                <div>
                  <p className="text-sm font-medium">
                    {h.result.charAt(0).toUpperCase() + h.result.slice(1)}{" "}
                    <span className="text-dim font-normal">
                      · {difficultyLabels[band(h.rating)]}
                    </span>
                  </p>
                  <p className="text-xs text-dim mt-1">
                    {h.id} · {h.errors} erro(s){h.hinted ? " · dica" : ""} ·{" "}
                    {formatTime(h.elapsedMs)}
                  </p>
                </div>
                <time className="text-xs text-dim" dateTime={h.date}>
                  {new Date(h.date).toLocaleString("pt-BR")}
                </time>
              </li>
            ))}
          </ul>
        ) : (
          <div className="training-history-empty">
            <Icon name="history" size={24} />
            <p>Nenhuma tentativa registrada nesta versão.</p>
            <span className="text-xs text-dim">
              Seu histórico será exibido aqui após o primeiro problema.
            </span>
          </div>
        )}
        {legacy.length > 0 && (
          <details className="training-theme-stats">
            <summary>Histórico anterior ({legacy.length})</summary>
            <p className="text-sm text-dim mt-3">
              Registros antigos não incluem erros nem duração e não entram nas
              métricas.
            </p>
            <ul>
              {legacy.map((h, i) => (
                <li key={i} className="text-sm text-dim mt-2">
                  {h.id} · {h.result} · {h.date}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      <footer className="training-footer">
        <Icon name="info" size={16} />
        <p>
          Progresso salvo somente neste navegador, sem sincronização.{" "}
          <a href="https://database.lichess.org/" className="underline">
            Puzzles Lichess, CC0
          </a>
          . A base fornece uma linha; outras boas soluções não são
          necessariamente reconhecidas.
        </p>
      </footer>
    </div>
  );
}
