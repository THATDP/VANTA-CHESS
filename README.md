# VANTA CHESS — *Chess, your way.*

Plataforma de xadrez 100 % no navegador: jogar contra o Stockfish, dois jogadores no mesmo dispositivo, análise com variantes, histórico local e personalização profunda.

## Stack e decisões

| Escolha | Motivo |
| --- | --- |
| **Next.js (App Router) + React 19 + TypeScript** em vez de Vite | É o runtime que a plataforma de preview já provisiona. O app é 100 % *client-side* (rotas estáticas), então não há perda frente ao Vite. |
| **chess.js** | Regras, xeque-mate, afogamento, roque, en passant, promoção, repetição, 50 lances e material insuficiente. Nenhuma regra é reimplementada à mão. |
| **Stockfish 19 Lite (WASM, 1 thread)** em Web Worker | Servido de `/public/engine` (GPL-3.0, [stockfish.js](https://github.com/nmrugg/stockfish.js)). Não exige COOP/COEP, ≈2 MB, com fallback asm.js. |
| **IndexedDB** (histórico) + **localStorage** (preferências, partida ativa) | Persistência estruturada sem backend. |
| **Tailwind 4 + CSS próprio** | Tokens de tema em variáveis CSS; tabuleiro estilizado por variáveis (`--sq-light`, `--hl`…). |
| Sons por **Web Audio** | Sintetizados: sem arquivos nem licenças. |

## Arquitetura (`src/`)

```
core/chess        regras, FEN, PGN, notação, rastreio de peças — sem React/DOM
core/controller   GameController (contrato) + LocalGameController (relógio, abandono, tempo)
engine            cliente UCI do Stockfish (1 worker, fila, cancelamento, watchdog), níveis, avaliação
analysis          árvore de lances com variantes e PGN com RAV
storage           IndexedDB, repositório de partidas, backup/importação
settings          esquema tipado, padrões, store externo persistente
customization     conjuntos de peças (licenças), estilos de tabuleiro, tema
components        Board (arrastar/tocar/promoção), painéis, UI
features          Play, Analysis, History, Customize, Settings, Home
```

**Multiplayer futuro:** a UI só fala com a interface `GameController`. Um `RemoteGameController` (servidor autoritativo) poderá substituir `LocalGameController` sem tocar em regras, tabuleiro ou persistência.

## Assets de peças

Somente licenças que permitem redistribuição (GPL, MIT, Apache-2.0, CC0, CC BY, CC BY-SA). Conjuntos CC BY-NC-SA foram excluídos. Autores, licenças e links estão em `src/customization/pieceSets.ts` e em *Configurações → Sobre e créditos*.

> Nota: os conjuntos GPL (Cburnett, Merida, MP Chess) exigem atribuição e preservação da licença se o projeto for distribuído comercialmente; revise antes de publicar.

## Scripts

```
npm run dev        # desenvolvimento
npm run build      # build de produção
npm run lint       # eslint
npm test           # vitest: regras, controlador, PGN, UCI, Stockfish real (Node) e UI (jsdom)
```
