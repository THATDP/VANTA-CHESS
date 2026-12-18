# Origem dos problemas

Os 99 registros são um trecho do export público de puzzles do Lichess, distribuído sob CC0: https://database.lichess.org/#puzzles . O trecho CSV foi obtido em https://github.com/bien/chess/blob/master/lichess_db_puzzle.csv.head (as avaliações refletem esse snapshot). Mantêm-se identificadores, FEN, lances, rating, temas e URL originais. O primeiro lance é executado antes de apresentar a posição, conforme o formato do Lichess. A linha é apenas a solução publicada; não demonstra que outras continuações não sejam boas. O treino aceita também qualquer mate imediato. Para posições etiquetadas mateIn2/mateIn3, testa alternativas somente quando consegue provar, por enumeração de todas as defesas legais, mate no lance seguinte; essa prova é recalculada ao retomar.

## Validação e métricas

Cada lance é legalizado por chess.js, e antes de o aceitar é reconstituída a posição publicada para conferir peças, turno, roque e en passant. O oponente executa a resposta publicada, também validada pelas regras. Só a linha inteira, um mate imediato, ou a alternativa cuja prova cobre todas as defesas legais conclui o exercício. O CSV **não** fornece uma árvore de alternativas; por isso a enumeração local só reconhece o caso restrito de mate forçado em uma jogada depois de cada defesa, sem Stockfish/minimax mais profundo. Nenhuma das posições do trecho atual de 99 puzzles produziu uma alternativa adicional por esse critério. Não se pressupõe que outras variantes sejam más. Lances não comprovados são descritos como fora da linha, não como erros objetivos de xadrez. A explicação separa a linha SAN publicada pela fonte dos fatos calculados localmente (captura, promoção e xeque), sem atribuir intenções.

O registro local v2 conta cada exercício concluído, desistido ou expirado como uma tentativa. Precisão e melhor sequência usam apenas resoluções sem lance fora da linha nem dica; duração média inclui todas as tentativas finalizadas. Não há sincronização. Histórico v1 anterior não possui os dados necessários para calcular essas métricas e não é alterado. As sessões ativas e todas as opções, respostas, relógios absolutos e fila ficam no localStorage para retomada após atualizar/reabrir. O relógio continua contando durante o fechamento. Cada tentativa tem identificador para gravação idempotente; sessões são classificadas como concluídas, abandonadas ou ativas e o total de retomadas é contado.

## Interface e navegação

Treino faz parte da lista principal do `AppShell`, com o mesmo item na lateral expandida/recolhida e na navegação inferior móvel. A grade móvel acomoda os sete destinos sem criar uma segunda barra.

`TrainingDashboard` é a apresentação: resumo, início rápido, configuração completa, desempenho e histórico. As faixas existentes (0 a 3) são apresentadas como **Fácil**, **Intermediário**, **Difícil** e **Especialista**, mantendo os limites de rating e o formato persistido. O início rápido usa as opções padrão com uma única dificuldade (até cinco problemas, dicas e respostas, ordem aleatória, sem relógio), sem apagar os filtros personalizados. `TrainingView` continua responsável pelos lances, relógios, persistência e conclusão/abandono; `engine.ts`, `session.ts` e `puzzles.json` não foram alterados pela reconstrução visual.

### Testes reproduzíveis

```sh
npm ci
npm run lint
npm run typecheck
npm test
NEXT_PUBLIC_BASE_PATH=/VANTA-CHESS npm run build
NEXT_PUBLIC_BASE_PATH=/VANTA-CHESS node scripts/smoke-static-pages.mjs
NEXT_PUBLIC_BASE_PATH=/VANTA-CHESS CHROME_BIN=/usr/bin/google-chrome node scripts/verify-training-browser.mjs
```

O último comando serve a exportação automaticamente em uma porta efêmera. Verifica início, personalizado, sessão, histórico, navegação ativa/expandida/recolhida/móvel e larguras 1920, 1440, 1366, 1024, 768, 390 e 360. Inclui jogadas legais/ilegais, dica, solução, fila de erros, reinício, conclusão, abandono, retomada após recarregar/reabrir e expiração dos dois relógios. Capturas são gravadas em `.arena/evidencias/treino-visual/` (ou `VANTA_EVIDENCE_DIR`).

Para verificar de fato o domínio publicado, use explicitamente:

```sh
VANTA_TEST_URL=https://thatdp.github.io/VANTA-CHESS CHROME_BIN=/usr/bin/google-chrome node scripts/verify-training-browser.mjs
```

O workflow executa os dois modos e publica as capturas como artefatos `training-responsive-local` e `training-responsive-published`. O teste usa um perfil isolado, altera somente o localStorage desse perfil e não escreve no Supabase. Sucesso local não deve ser descrito como teste em produção; confira o passo de Treino no job de deploy.
