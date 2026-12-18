# Origem dos problemas

Os 99 registros são um trecho do export público de puzzles do Lichess, distribuído sob CC0: https://database.lichess.org/#puzzles . O trecho CSV foi obtido em https://github.com/bien/chess/blob/master/lichess_db_puzzle.csv.head (as avaliações refletem esse snapshot). Mantêm-se identificadores, FEN, lances, rating, temas e URL originais. O primeiro lance é executado antes de apresentar a posição, conforme o formato do Lichess. A linha é apenas a solução publicada; não demonstra que outras continuações não sejam boas. O treino aceita também qualquer mate imediato.

## Validação e métricas

Cada lance é legalizado por chess.js, e antes de o aceitar é reconstituída a posição publicada para conferir peças, turno, roque e en passant. O oponente executa a resposta publicada, também validada pelas regras. Só a linha inteira, ou um mate imediato verificado, conclui o exercício. O CSV **não** fornece uma árvore de alternativas nem prova minimax: não se pressupõe que outras variantes sejam más ou que todas as defesas estejam cobertas. Lances não comprovados são descritos como fora da linha, não como erros objetivos de xadrez. A explicação mostra SAN e propriedades verificáveis (captura, promoção e xeque), sem atribuir intenções.

O registro local v2 conta cada exercício concluído, desistido ou expirado como uma tentativa. Precisão e melhor sequência usam apenas resoluções sem lance fora da linha nem dica; duração média inclui todas as tentativas finalizadas. Não há sincronização. Histórico v1 anterior não possui os dados necessários para calcular essas métricas e não é alterado. Alterar configurações ou atualizar a página encerra a sessão em andamento; os resultados já registrados permanecem.
