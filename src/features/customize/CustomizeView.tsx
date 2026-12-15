"use client";

import { useCallback, useMemo, useState } from "react";
import { playSound, soundForMove } from "@/audio/sound";
import { Board } from "@/components/board/Board";
import { Segmented } from "@/components/ui/controls";
import { Icon } from "@/components/ui/Icon";
import { applyMove, legalTargets } from "@/core/chess/position";
import type { MoveInput } from "@/core/chess/types";
import { getBoardTheme } from "@/customization/boardThemes";
import { getPieceSet } from "@/customization/pieceSets";
import { useSettings } from "@/settings/store";
import {
  AppearanceOptions,
  BoardBehaviorOptions,
  BoardColorOptions,
  BoardThemePicker,
  PieceSetPicker,
} from "./pickers";

const SAMPLE_FEN = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";

type Tab = "pieces" | "board" | "interface";

export function CustomizeView() {
  const settings = useSettings();
  const [tab, setTab] = useState<Tab>("pieces");
  const [fen, setFen] = useState(SAMPLE_FEN);
  const [last, setLast] = useState<{ from: string; to: string } | null>(null);
  const legal = useMemo(() => legalTargets(fen), [fen]);

  const onMove = useCallback(
    (input: MoveInput) => {
      const rec = applyMove(fen, input);
      if (!rec) return;
      setFen(rec.fen);
      setLast({ from: rec.from, to: rec.to });
      playSound(soundForMove(rec));
    },
    [fen],
  );

  const set = getPieceSet(settings.board.pieceSet);
  const theme = settings.board.useCustomColors ? "Personalizado" : getBoardTheme(settings.board.boardTheme).name;

  return (
    <div className="workspace" data-eval="false" data-side="left" style={{ ["--strips" as string]: "2.5rem" }}>
      <div className="board-col">
        <div className="board-frame">
          <div className="flex items-center justify-between px-0.5 text-xs text-dim">
            <span>
              <span className="text-ink">{set.name}</span> · {theme}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setFen(SAMPLE_FEN);
                setLast(null);
              }}
            >
              <Icon name="refresh" size={14} /> Reiniciar
            </button>
          </div>
          <div className="board-row">
            <Board
              fen={fen}
              orientation="w"
              legalMoves={legal}
              movableColor="both"
              onMove={onMove}
              lastMove={last}
              label="Pré-visualização do tabuleiro"
            />
          </div>
          <p className="px-0.5 text-center text-xs text-faint">
            Pré-visualização interativa — mova as peças para testar animações e destaques.
          </p>
        </div>
      </div>

      <section className="side-panel customize-panel" style={{ minHeight: 0 }}>
        <div className="flex min-h-0 flex-1 flex-col px-3 pb-6 pt-4 md-pad">
          <p className="eyebrow">Personalização</p>
          <h1 className="display mb-4 mt-1 text-[2rem] leading-none">Seu tabuleiro, suas regras</h1>
          <Segmented
            label="Seção"
            className="mb-4 w-full [&>button]:flex-1"
            value={tab}
            onChange={setTab}
            options={[
              { value: "pieces", label: "Peças" },
              { value: "board", label: "Tabuleiro" },
              { value: "interface", label: "Interface" },
            ]}
          />
          <div className="scroll-y min-h-0 flex-1 pr-1">
            {tab === "pieces" && (
              <>
                <PieceSetPicker />
                <p className="mt-4 text-xs leading-relaxed text-faint">
                  {set.description} Autor: {set.author}. Licença:{" "}
                  <a className="underline" href={set.licenseUrl} target="_blank" rel="noreferrer">
                    {set.license}
                  </a>
                  . Fonte:{" "}
                  <a className="underline" href={set.source} target="_blank" rel="noreferrer">
                    repositório original
                  </a>
                  .
                </p>
              </>
            )}
            {tab === "board" && (
              <>
                <BoardThemePicker />
                <div className="mt-5">
                  <p className="eyebrow mb-1">Cores e destaques</p>
                  <BoardColorOptions />
                  <p className="eyebrow mb-1 mt-6">Comportamento</p>
                  <BoardBehaviorOptions />
                </div>
              </>
            )}
            {tab === "interface" && <AppearanceOptions />}
          </div>
        </div>
      </section>
    </div>
  );
}
