"use client";

import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { pieceUrl, preloadPieceSet } from "@/customization/pieceSets";
import { parseBoard } from "@/core/chess/position";
import { trackPieces, type TrackedPiece } from "@/core/chess/pieceTracker";
import type {
  Color,
  MoveInput,
  PromotionPiece,
  Square,
} from "@/core/chess/types";
import { FILES, coordsToSquare, squareToCoords } from "@/core/chess/types";
import { useSettings } from "@/settings/store";
import { boardCssVars } from "./boardStyle";

export interface BoardArrow {
  from: Square;
  to: Square;
  opacity?: number;
}

export interface BoardProps {
  fen: string;
  orientation: Color;
  legalMoves: Map<Square, Square[]>;
  /** Quem pode mover pelo usuário. `null` = somente visualização. */
  movableColor: Color | "both" | null;
  onMove: (move: MoveInput) => void;
  onInvalid?: () => void;
  lastMove?: { from: Square; to: Square } | null;
  checkSquare?: Square | null;
  arrows?: BoardArrow[];
  label?: string;
}

interface Track {
  fen: string;
  pieces: TrackedPiece[];
  nextId: number;
  instant: boolean;
}

const PROMOTION_ORDER: PromotionPiece[] = ["q", "n", "r", "b"];

const toXY = (sq: Square, o: Color) => {
  const { file, rank } = squareToCoords(sq);
  return o === "w" ? { x: file, y: 7 - rank } : { x: 7 - file, y: rank };
};

function BoardImpl({
  fen,
  orientation,
  legalMoves,
  movableColor,
  onMove,
  onInvalid,
  lastMove,
  checkSquare,
  arrows,
  label,
}: BoardProps) {
  const settings = useSettings();
  const b = settings.board;
  const g = settings.gameplay;
  const reduceMotion = !settings.appearance.uiAnimations;

  const boardRef = useRef<HTMLDivElement>(null);
  const pieceEls = useRef(new Map<number, HTMLDivElement>());
  const drag = useRef<{
    id: number;
    from: Square;
    sx: number;
    sy: number;
    started: boolean;
    pointerId: number;
    toggleOnUp: boolean;
  } | null>(null);

  const [track, setTrack] = useState<Track>(() => {
    const r = trackPieces([], fen, 1);
    return { fen, pieces: r.pieces, nextId: r.nextId, instant: true };
  });
  if (track.fen !== fen) {
    const r = trackPieces(track.pieces, fen, track.nextId);
    setTrack({ fen, pieces: r.pieces, nextId: r.nextId, instant: r.moved > 2 });
  }
  useEffect(() => {
    if (!track.instant) return;
    const id = requestAnimationFrame(() =>
      setTrack((t) => (t.instant ? { ...t, instant: false } : t)),
    );
    return () => cancelAnimationFrame(id);
  }, [track.instant, track.fen]);

  const [selection, setSelection] = useState<{ sq: Square; fen: string } | null>(null);
  const [promo, setPromo] = useState<{ from: Square; to: Square; fen: string } | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [hover, setHover] = useState<Square | null>(null);
  const [flash, setFlash] = useState<{ sq: Square; n: number } | null>(null);

  const selected = selection && selection.fen === fen ? selection.sq : null;
  const pendingPromo = promo && promo.fen === fen ? promo : null;
  const targets = useMemo(
    () => (selected ? (legalMoves.get(selected) ?? []) : []),
    [selected, legalMoves],
  );

  useEffect(() => {
    preloadPieceSet(b.pieceSet);
  }, [b.pieceSet]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 420);
    return () => clearTimeout(t);
  }, [flash]);

  const pieceAt = useMemo(() => {
    const m = new Map<Square, TrackedPiece>();
    track.pieces.forEach((p) => m.set(p.square, p));
    return m;
  }, [track.pieces]);

  const canMoveColor = useCallback(
    (c: Color) => movableColor === "both" || movableColor === c,
    [movableColor],
  );
  const interactive = movableColor !== null;
  const dragOn = g.drag;
  const clickOn = g.clickToMove || !g.drag;

  const squareAt = useCallback(
    (clientX: number, clientY: number): Square | null => {
      const el = boardRef.current;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const fx = Math.floor(((clientX - r.left) / r.width) * 8);
      const fy = Math.floor(((clientY - r.top) / r.height) * 8);
      if (fx < 0 || fx > 7 || fy < 0 || fy > 7) return null;
      return orientation === "w"
        ? coordsToSquare(fx, 7 - fy)
        : coordsToSquare(7 - fx, fy);
    },
    [orientation],
  );

  const isPromotion = useCallback(
    (from: Square, to: Square) => {
      const p = pieceAt.get(from);
      if (!p || p.type !== "p") return false;
      return (p.color === "w" && to[1] === "8") || (p.color === "b" && to[1] === "1");
    },
    [pieceAt],
  );

  const commit = useCallback(
    (from: Square, to: Square, promotion?: PromotionPiece) => {
      setSelection(null);
      setPromo(null);
      onMove({ from, to, promotion });
    },
    [onMove],
  );

  const attempt = useCallback(
    (from: Square, to: Square) => {
      const legal = legalMoves.get(from)?.includes(to);
      if (!legal) {
        setFlash({ sq: to, n: Date.now() });
        onInvalid?.();
        return;
      }
      if (isPromotion(from, to)) {
        if (g.promotion === "queen") commit(from, to, "q");
        else {
          setSelection(null);
          setPromo({ from, to, fen });
        }
        return;
      }
      commit(from, to);
    },
    [legalMoves, isPromotion, g.promotion, commit, fen, onInvalid],
  );

  const endDrag = useCallback(() => {
    const d = drag.current;
    if (d) {
      const el = pieceEls.current.get(d.id);
      el?.style.removeProperty("transform");
      el?.style.removeProperty("transition");
    }
    drag.current = null;
    setDraggingId(null);
    setHover(null);
  }, []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!interactive || pendingPromo) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (!sq) return;
    if (selected && clickOn && (legalMoves.get(selected) ?? []).includes(sq)) {
      e.preventDefault();
      attempt(selected, sq);
      return;
    }
    const piece = pieceAt.get(sq);
    if (piece && canMoveColor(piece.color)) {
      const wasSelected = selected === sq;
      setSelection({ sq, fen });
      if (dragOn) {
        drag.current = {
          id: piece.id,
          from: sq,
          sx: e.clientX,
          sy: e.clientY,
          started: false,
          pointerId: e.pointerId,
          toggleOnUp: wasSelected,
        };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          /* ponteiro já liberado */
        }
      } else if (wasSelected) setSelection(null);
    } else {
      setSelection(null);
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if (!d.started) {
      if (Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
      d.started = true;
      setDraggingId(d.id);
    }
    const r = boardRef.current?.getBoundingClientRect();
    const el = pieceEls.current.get(d.id);
    if (r && el) {
      el.style.transition = "none";
      const size = r.width / 8;
      el.style.transform = `translate(${e.clientX - r.left - size / 2}px, ${e.clientY - r.top - size / 2}px) scale(1.08)`;
    }
    const sq = squareAt(e.clientX, e.clientY);
    setHover((prev) => (prev === sq ? prev : sq));
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const started = d.started;
    const from = d.from;
    const toggle = d.toggleOnUp;
    const to = squareAt(e.clientX, e.clientY);
    endDrag();
    if (started) {
      if (to && to !== from) attempt(from, to);
      else if (!clickOn) setSelection(null);
    } else if (toggle || !clickOn) setSelection(null);
  };

  const onPointerCancel = () => {
    endDrag();
  };

  const promoColumn = useMemo(() => {
    if (!pendingPromo) return null;
    const { x, y } = toXY(pendingPromo.to, orientation);
    const color = pieceAt.get(pendingPromo.from)?.color ?? "w";
    const down = y === 0;
    return { x, y0: down ? 0 : 4, color, down };
  }, [pendingPromo, orientation, pieceAt]);

  const imgFor = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of ["w", "b"] as Color[])
      for (const t of ["k", "q", "r", "b", "n", "p"] as const)
        m.set(`${c}${t}`, `url(${pieceUrl(b.pieceSet, c, t)})`);
    return m;
  }, [b.pieceSet]);

  const vars = useMemo(() => boardCssVars(b, !reduceMotion), [b, reduceMotion]);

  const coords = useMemo(() => {
    if (b.coordinates === "off") return null;
    const files = orientation === "w" ? [...FILES] : [...FILES].reverse();
    const ranks = orientation === "w" ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
    return { files, ranks };
  }, [b.coordinates, orientation]);

  const sqStyle = (sq: Square) => {
    const { x, y } = toXY(sq, orientation);
    return { left: `${x * 12.5}%`, top: `${y * 12.5}%` };
  };

  const hintSquares = b.showLegalMoves ? targets : [];
  const showSelect = selected !== null;

  return (
    <div
      ref={boardRef}
      className={`board${track.instant ? " no-anim" : ""}${interactive ? " interactive" : ""}`}
      style={vars}
      role="application"
      aria-label={label ?? "Tabuleiro de xadrez"}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      {b.showLastMove && lastMove && (
        <>
          <div className="sq sq-last" style={sqStyle(lastMove.from)} />
          <div className="sq sq-last" style={sqStyle(lastMove.to)} />
        </>
      )}
      {b.highlightCheck && checkSquare && (
        <div className="sq sq-check" style={sqStyle(checkSquare)} />
      )}
      {showSelect && selected && <div className="sq sq-selected" style={sqStyle(selected)} />}
      {flash && <div key={flash.n} className="sq sq-invalid" style={sqStyle(flash.sq)} />}
      {draggingId !== null && hover && targets.includes(hover) && (
        <div className="sq sq-hover" style={sqStyle(hover)} />
      )}
      {hintSquares.map((sq) => (
        <div
          key={sq}
          className={`sq ${pieceAt.has(sq) ? "sq-capture" : "sq-dot"}`}
          style={sqStyle(sq)}
        />
      ))}

      {coords && (
        <>
          {coords.ranks.map((r, i) => (
            <span
              key={`r${r}`}
              className={`coord coord-rank ${(r + 0) % 2 === (orientation === "w" ? 0 : 1) ? "on-light" : "on-dark"}`}
              style={{ top: `${i * 12.5}%` }}
            >
              {r}
            </span>
          ))}
          {coords.files.map((f, i) => {
            const rank = orientation === "w" ? 1 : 8;
            const fileIdx = FILES.indexOf(f);
            const light = (fileIdx + (rank - 1)) % 2 === 1;
            return (
              <span
                key={`f${f}`}
                className={`coord coord-file ${light ? "on-light" : "on-dark"}`}
                style={{ left: `${i * 12.5}%` }}
              >
                {f}
              </span>
            );
          })}
        </>
      )}

      {track.pieces.map((p) => {
        const { x, y } = toXY(p.square, orientation);
        return (
          <div
            key={p.id}
            ref={(el) => {
              if (el) pieceEls.current.set(p.id, el);
              else pieceEls.current.delete(p.id);
            }}
            className={`piece${draggingId === p.id ? " dragging" : ""}`}
            style={
              {
                "--x": x,
                "--y": y,
                backgroundImage: imgFor.get(`${p.color}${p.type}`),
              } as React.CSSProperties
            }
          />
        );
      })}

      {arrows && arrows.length > 0 && (
        <svg className="arrows" viewBox="0 0 8 8" aria-hidden="true">
          <defs>
            <marker id="arrowhead" markerWidth="4" markerHeight="4" refX="2.4" refY="2" orient="auto">
              <path d="M0,0 L4,2 L0,4 z" fill="var(--hl)" />
            </marker>
          </defs>
          {arrows.map((a, i) => {
            const f = toXY(a.from, orientation);
            const t = toXY(a.to, orientation);
            const fx = f.x + 0.5;
            const fy = f.y + 0.5;
            const tx = t.x + 0.5;
            const ty = t.y + 0.5;
            const len = Math.hypot(tx - fx, ty - fy) || 1;
            const ex = tx - ((tx - fx) / len) * 0.32;
            const ey = ty - ((ty - fy) / len) * 0.32;
            return (
              <line
                key={`${a.from}${a.to}${i}`}
                x1={fx}
                y1={fy}
                x2={ex}
                y2={ey}
                stroke="var(--hl)"
                strokeWidth={0.16}
                strokeLinecap="round"
                opacity={a.opacity ?? 0.85}
                markerEnd="url(#arrowhead)"
              />
            );
          })}
        </svg>
      )}

      {pendingPromo && promoColumn && (
        <div
          className="promo-backdrop"
          onPointerDown={(e) => {
            e.stopPropagation();
            setPromo(null);
          }}
        >
          <div
            className="promo-col"
            role="dialog"
            aria-label="Escolha a peça para a promoção"
            style={{
              left: `${promoColumn.x * 12.5}%`,
              top: `${promoColumn.y0 * 12.5}%`,
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {(promoColumn.down ? PROMOTION_ORDER : [...PROMOTION_ORDER].reverse()).map((pt) => (
              <button
                key={pt}
                type="button"
                className="promo-btn"
                aria-label={{ q: "Dama", n: "Cavalo", r: "Torre", b: "Bispo" }[pt]}
                title={{ q: "Dama", n: "Cavalo", r: "Torre", b: "Bispo" }[pt]}
                onClick={() => commit(pendingPromo.from, pendingPromo.to, pt)}
              >
                <span
                  className="promo-piece"
                  style={{ backgroundImage: imgFor.get(`${promoColumn.color}${pt}`) }}
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export const Board = memo(BoardImpl);

/** Util para componentes externos: peças da FEN. */
export { parseBoard };
