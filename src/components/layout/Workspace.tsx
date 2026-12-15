import type { ReactNode } from "react";

/**
 * Estrutura comum de Jogar/Análise: o tabuleiro é o protagonista e o painel
 * contextual fica ao lado (desktop/paisagem) ou abaixo (retrato).
 */
export function Workspace({
  top,
  bottom,
  board,
  evalBar,
  panel,
  side = "right",
}: {
  top?: ReactNode;
  bottom?: ReactNode;
  board: ReactNode;
  evalBar?: ReactNode;
  panel: ReactNode;
  side?: "left" | "right";
}) {
  return (
    <div className="workspace" data-eval={evalBar ? "true" : "false"} data-side={side}>
      <div className="board-col">
        <div className="board-frame">
          {top}
          <div className="board-row">
            {evalBar}
            {board}
          </div>
          {bottom}
        </div>
      </div>
      <aside className="side-panel">{panel}</aside>
    </div>
  );
}
