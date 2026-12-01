# Linguagem de Simulação (.qs) e Suíte Experimental

[![Analisado com Flex](https://img.shields.io/badge/Flex-2.6.4-4b8bbe.svg?logo=gnu)](https://github.com/westes/flex)
[![Parser gerado com GNU Bison](https://img.shields.io/badge/GNU_Bison-3.8.2-a42e2b.svg?logo=gnu)](https://www.gnu.org/software/bison/)
[![Implementado em C23](https://img.shields.io/badge/C-23-a8b9cc.svg?logo=c)](https://en.cppreference.com/c/23)
[![Compilação JIT com LLVM e Clang](https://img.shields.io/badge/LLVM-23.1.5-262d3a.svg?logo=llvm)](https://llvm.org/)

Este diretório reúne os arquivos declarativos `.qs` que descrevem os planos
experimentais executados pelo binário `./quicksort`. Em vez de codificar massas
de teste, parâmetros de variantes e métricas diretamente no código-fonte em C,
toda a orquestração dos ensaios é expressa em uma linguagem de domínio
específico própria. Essa separação permite reproduzir experimentos com rigor e
criar novas baterias durante a defesa prática sem precisar alterar ou recompilar
o executável principal.

## Arquitetura do Parser (Flex + Bison Reentrantes)

A leitura e a validação semântica dos arquivos `.qs` são conduzidas por um
analisador léxico e sintático integralmente reentrante, implementado em
[src/parser.l](../src/parser.l), [src/parser.y](../src/parser.y) e
[src/parser.c](../src/parser.c), com cabeçalhos públicos e internos em
[include/parser.h](../include/parser.h) e
[include/parser_internal.h](../include/parser_internal.h). O scanner gerado pelo
Flex emprega as opções reentrantes integradas ao Bison com suporte a
localização, de forma a manter o estado de leitura encapsulado em `yyscan_t` com
rastreamento exato de linha e coluna. Em conjunto, o parser gerado pelo GNU
Bison opera em modo puro (`api.pure full`) com mensagens descritivas de erro
para construir a árvore sintática de planos de simulação (`QsSimPlan`), as
vinculações `let` e as expressões algébricas sobre vetores. Quando ocorrem
falhas léxicas, sintáticas ou semânticas, o driver exibe diagnósticos no estilo
do GCC com o trecho exato da linha original e marcador de coluna.

## Estrutura da Linguagem

Um arquivo `.qs` combina quatro blocos declarativos principais com vinculações
opcionais de subvetores intermediários via `let`. O bloco `host` concentra os
parâmetros do ambiente de execução e especifica a lista de núcleos lógicos
para afinidade estática (`pin_cpus`), o expurgo dinâmico de cache frio
dimensionado para o dobro da cache de último nível (`cold_cache`), o número de
repetições medidas (`repetitions`) e as passagens de aquecimento (`warmup`). Os
blocos `dataset` definem a lista de dimensões avaliadas (`sizes`) e a expressão
geradora (`expr`), na qual a variável simbólica `n` assume dinamicamente cada
tamanho da lista.

Cada algoritmo submetido ao ensaio é descrito em um bloco `variant`, que permite
combinar livremente a estratégia de particionamento (Hoare, Lomuto, três vias de
Bentley-McIlroy ou PDQSort), a política de escolha de pivô (primeiro, último,
central, aleatório, mediana de três ou ninther de Tukey), o algoritmo auxiliar
de base (nenhum, inserção, inserção binária, Shellsort ou Heapsort) acompanhado
de seu limiar `cutoff`, o modo de execução (recursivo, eliminação de chamada de
cauda de Sedgewick, iterativo em pilha explícita no heap ou paralelo sobre o
pool em `<threads.h>`) e o teto de profundidade recursiva `max_depth`, cujo
padrão de 4096 níveis aciona comutação segura para Heapsort e registra a
ocorrência no CSV. Quando uma variante especifica opções de compilação ou
diretivas de laço em `cflags` ou `pragmas` — como `-O3 -march=native`,
`unroll(4)`, `vectorize` ou `no_vectorize` —, o módulo [src/jit.c](../src/jit.c)
compila o kernel sob demanda em uma biblioteca compartilhada via Clang e a
carrega dinamicamente por `dlopen`. Por fim, o bloco `benchmark` cruza as listas
de conjuntos de dados e variantes, seleciona as métricas coletadas (tempo
monotônico, comparações, trocas, movimentações, ciclos, instruções, desvios,
erros de predição e faltas na cache L1d), aponta o arquivo CSV em `output_csv` e
habilita opcionalmente a gravação das listagens assembly Intel via `emit_asm`.

### Geradores e Álgebra Vetorial

Os geradores nativos da linguagem constroem tanto distribuições clássicas quanto
cargas sintéticas desenhadas para estressar o particionamento e o preditor de
desvios. Estão disponíveis vetores aleatórios, ordenados (crescentes ou
decrescentes, com passo configurável), invertidos, com chaves repetidas de
cardinalidade controlada, constantes, em tubo de órgão, dente de serra e o vetor
assassino determinístico de McIlroy contra mediana de três (`adversarial_med3`).
Essas primitivas podem ser combinadas em linha por operadores algébricos de
concatenação (`++`), intercalação elemento a elemento (`**`), mistura (`^`),
inversão (`~`) e fatiamento por intervalo (`[lo..hi]`), além do operador de
encadeamento `|> partial_sort(...)` para controle contínuo do grau de ordenação
entre 0,0 e 1,0.

## Catálogo de Simulações

Como ponto de partida didático para a defesa prática, o arquivo
[00_defesa_playground.qs](00_defesa_playground.qs) funciona como um guia
comentado em português cobrindo todos os blocos da linguagem (`host`, `let`,
`dataset`, `variant` e `benchmark`), operadores algébricos, políticas de pivô,
esquemas de partição, modos de execução e métricas. Por padrão, ele omite
`output_csv` para manter o repositório limpo durante edições ao vivo e foi
pensado para uso imediato com `mise run qs simulations/00_defesa_playground.qs`
ou `./quicksort --summary simulations/00_defesa_playground.qs`, exibindo os
resultados completos assim que a bateria termina.

As quatorze suítes numeradas seguintes atuam como bateria exploratória e conjunto de
treino para a cobertura de código e para a otimização guiada por perfil, a fim
de exercitar cada produção da gramática e cada caminho de execução do kernel. O
teste mínimo de fumaça em [01_minimal.qs](01_minimal.qs) valida Hoare com
mediana de três; [02_presets_basic.qs](02_presets_basic.qs) cobre todos os
geradores base; [03_partial_sort.qs](03_partial_sort.qs) varre o fator contínuo
de ordenação parcial de 0,0 a 1,0 em ambos os sentidos; e
[04_vec_algebra.qs](04_vec_algebra.qs) exercita vinculações `let` junto aos
combinadores algébricos e ao fatiamento. Na sequência,
[05_pivots.qs](05_pivots.qs), [06_partitions.qs](06_partitions.qs),
[07_hybrid_cutoffs.qs](07_hybrid_cutoffs.qs) e
[08_execution_modes.qs](08_execution_modes.qs) isolam respectivamente seletores
de pivô, esquemas de partição, algoritmos de corte e modos de execução, enquanto
[09_parallel_pool.qs](09_parallel_pool.qs) escala o pool de threads de um a seis
núcleos com afinidade estática. Os cenários microarquiteturais e extremos ficam
concentrados em [10_adversarial.qs](10_adversarial.qs) (entradas quadráticas e
guarda de profundidade), [11_cold_vs_warm.qs](11_cold_vs_warm.qs) (comparação
entre cache aquecida e expurgo de 2×LLC),
[12_pmu_telemetry.qs](12_pmu_telemetry.qs) (grupos de contadores de hardware),
[13_jit_flags.qs](13_jit_flags.qs) (recompilação dinâmica sob diferentes níveis
de otimização) e [14_jit_pragmas.qs](14_jit_pragmas.qs) (desenrolamento de laços
e vetorização com emissão de assembly).

As quatro suítes canônicas são executadas automaticamente por `make report` para
popular os arquivos CSV consumidos pelo artigo científico em
[report/README.md](../report/README.md). A bateria
[calibration_m.qs](calibration_m.qs) conduz a busca independente pelo limiar de
hibridização M entre 0 e 64 sob 30 repetições para fundamentar empiricamente a
adoção de M = 50. A matriz obrigatória do enunciado reside em
[tp_official.qs](tp_official.qs) e confronta as variantes tradicional,
tradicional de pivô fixo, híbrida e híbrida com mediana de três sobre vetores
aleatórios, ordenados, inversos, com chaves repetidas e o adversário de McIlroy.
Já [extensions_pdq.qs](extensions_pdq.qs) avalia as variantes avançadas
(Bentley-McIlroy 3-Way, PDQSort, Tukey Ninther, iterativo em pilha e paralelo),
e [jit_assembly.qs](jit_assembly.qs) correlaciona níveis de otimização,
diretivas de laço e código assembly x86-64 gerado dinamicamente nos apêndices do
artigo.

## Limitação de faltas de LLC no Hospedeiro Zen 3

O evento genérico de faltas na cache de último nível não é exposto sob
privilégios regulares no processador AMD Ryzen 5 5600X (microarquitetura Zen 3)
com o nível padrão de restrição do kernel (`perf_event_paranoid = 2`). Por essa
razão, essa métrica foi removida das listas padrão das simulações para evitar
registros espúrios com valor nulo; por outro lado, permanecem plenamente
operacionais e confiáveis os contadores de ciclos, instruções, desvios, erros
de predição e faltas na cache L1d.
