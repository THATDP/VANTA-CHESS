# VANTA CHESS — *Chess, your way.*

Plataforma de xadrez com dois modos: partidas individuais que continuam funcionando offline (Stockfish ou dois jogadores no mesmo dispositivo) e partidas online reais, com contas/perfis, salas públicas e privadas, relógios e lances validados no servidor. Análise, histórico local e personalização permanecem no navegador.

## Stack e decisões

| Escolha | Motivo |
| --- | --- |
| **Next.js (App Router) + React 19 + TypeScript** em vez de Vite | É o runtime que a plataforma de preview já provisiona. O app é 100 % *client-side* (rotas estáticas), então não há perda frente ao Vite. |
| **chess.js** | Regras, xeque-mate, afogamento, roque, en passant, promoção, repetição, 50 lances e material insuficiente. Nenhuma regra é reimplementada à mão. |
| **Stockfish 19 Lite (WASM, 1 thread)** em Web Worker | Servido de `/public/engine` (GPL-3.0, [stockfish.js](https://github.com/nmrugg/stockfish.js)). Não exige COOP/COEP, ≈2 MB, com fallback asm.js. |
| **IndexedDB** (histórico) + **localStorage** (preferências, partida local ativa) | O modo individual não precisa de backend e continua disponível offline. |
| **Supabase Auth, Postgres, Realtime e Edge Functions** | Identidades convidadas e permanentes, perfis, convites, presença, histórico, relógios e estado de partidas. A Edge Function reexecuta e valida cada lance; clientes não escrevem resultados ou posições. |
| **GitHub Actions + GitHub Pages** | Verificações automáticas e exportação Next.js estática; não depende de Vercel. |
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

**Online atual:** `src/features/online/` integra autenticação, perfil, lobby e partida à navegação existente; `src/online/` contém o cliente e os contratos. `supabase/functions/vanta-online/` autentica tokens, valida nomes, reexecuta o histórico com `chess.js`, calcula resultados e grava movimentos por RPC com versão/idempotência. `supabase/migrations/` define tabelas, RLS, limites de frequência, relógios, resultados, presença e políticas Realtime. O modo local continua usando seu controlador e armazenamento atuais, sem depender da sessão online.

## Assets de peças

Somente licenças que permitem redistribuição (GPL, MIT, Apache-2.0, CC0, CC BY, CC BY-SA). Conjuntos CC BY-NC-SA foram excluídos. Autores, licenças e links estão em `src/customization/pieceSets.ts` e em *Configurações → Sobre e créditos*.

> Nota: os conjuntos GPL (Cburnett, Merida, MP Chess) exigem atribuição e preservação da licença se o projeto for distribuído comercialmente; revise antes de publicar.

## Supabase e GitHub Pages

- O frontend usa apenas `NEXT_PUBLIC_SUPABASE_URL` e `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. O projeto `vanta-chess` configurado neste repositório fornece valores públicos de fallback para o app estático; essas chaves não substituem RLS.
- **Nunca** coloque `service_role`/secret keys em `NEXT_PUBLIC_*`, no bundle do navegador ou nos artefatos do Pages. A Edge Function usa as variáveis de servidor fornecidas pelo Supabase (`SUPABASE_URL`, `SUPABASE_ANON_KEY` e `SUPABASE_SERVICE_ROLE_KEY`).
- Para provisionar outro ambiente, configure o projeto Supabase, aplique `supabase/migrations/20261215204011_online_chess.sql` com a CLI (`supabase db push`) e publique `vanta-online` com `supabase functions deploy vanta-online --no-verify-jwt`. A função valida o token do usuário; o JWT gateway fica desativado para permitir a criação inicial de convidados/contas sem sessão.
- As contas permanentes usam nome de usuário e senha, sem solicitar e-mail. Recuperação de senha por e-mail não está disponível até que um provedor de e-mail seja configurado. Convidados recebem uma identidade Supabase própria e podem convertê-la em conta permanente.
- O workflow `.github/workflows/validate-and-pages.yml` executa lint, TypeScript, testes, `deno check` e o build estático. Em `main`, ele publica `out/` no GitHub Pages com o base path do repositório. No GitHub, habilite **Settings → Pages → Build and deployment → GitHub Actions** para ativar a publicação. Builds locais usam a raiz por padrão; para reproduzir o caminho do Pages, defina `NEXT_PUBLIC_BASE_PATH=/VANTA-CHESS`.

## Scripts

```
npm ci             # instalação reprodutível pelo package-lock.json
npm run dev        # desenvolvimento
npm run build      # build de produção / exportação estática
npm run lint       # eslint
npm run typecheck  # TypeScript do frontend e contratos
npm test           # vitest: regras locais/online, Stockfish real (Node) e UI (jsdom)
```

O código da Edge Function também pode ser verificado localmente com:

```
npx deno check --config supabase/functions/deno.json supabase/functions/vanta-online/index.ts
```

`npm run build:edge` gera `supabase/.deploy/vanta-online/index.ts`, o bundle único (módulos locais embutidos, `npm:` externos resolvidos pelo Deno) usado para publicar a função em ambientes sem CLI:

```
npm run build:edge
```

Os testes `tests/online-social.test.ts`, `tests/online-social-edge.test.ts` e `tests/online-cleanup.test.ts` cobrem os helpers sociais, a limpeza de contas descartáveis e o fluxo completo de amizades, convites, notificações e retomada de partida executando o próprio `handleRequest` da Edge Function contra as migrations reais em PGlite.
