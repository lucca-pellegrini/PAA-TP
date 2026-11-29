# Trabalho Prático de PAA: Estudo Comparativo de Versões do Quicksort

[![Capa da apresentação do trabalho em OpenTUI](tui/presentation/cover.png)](https://youtu.be/n53kpE2JVlk)

Este repositório reúne o código-fonte em C23, os planos experimentais e o
artigo científico no modelo da Sociedade Brasileira de Computação (SBC)
desenvolvidos por Lucca M. A. Pellegrini e Ariel Inácio Jordão para a
disciplina Projeto e Análise de Algoritmos (Engenharia de Computação, PUC
Minas, 2026/2), ministrada pelo Prof. João Pedro Santos Pereira.

[Apresentação detalhada no YouTube](https://youtu.be/n53kpE2JVlk)

## Escopo do Trabalho

O projeto implementa e compara experimentalmente as três versões obrigatórias
do Quicksort em ordem crescente exigidas no enunciado, mantendo a mesma
política de pivô entre as duas primeiras para uma comparação controlada. A
versão tradicional (`trad`) utiliza particionamento bidirecional de Hoare
recursivo com pivô central e sem corte auxiliar. A versão híbrida (`hybrid`)
preserva o mesmo particionamento e pivô, mas comuta para Insertion Sort em
subvetores com tamanho menor ou igual a um limiar empírico _M_. A versão
híbrida com mediana de três (`hybrid_med3`) mantém o corte _M_ e seleciona o
pivô pela mediana entre o primeiro, o elemento central e o último elemento do
subvetor. Como controle explícito de pior caso clássico, a suíte oficial inclui
ainda uma variante tradicional com pivô fixo no primeiro elemento
(`trad_fixed`), que expõe a degradação quadrática em vetores já ordenados e
invertidos.

A busca empírica pelo limiar _M_ é conduzida em um conjunto independente de
calibração (`simulations/calibration_m.qs`), varrendo _M_ de 0 a 64 sob 30
repetições em cargas aleatórias, parcialmente ordenadas e com chaves repetidas
para evitar sobreajuste à bateria final. Os resultados definiram `M = 50` como
valor adotado na matriz oficial (`simulations/tp_official.qs`), que avalia
vetores aleatórios, ordenados, em ordem inversa, com chaves repetidas e o vetor
adversário determinístico de McIlroy contra mediana de três.

Para garantir medições limpas, o programa pré-gera os vetores de cada repetição
e entrega cópias idênticas a todas as variantes, deixando geração, clonagem e
escrita de resultados fora do cronômetro. O tempo de execução e a contagem
exata de comparações, trocas e movimentações são coletados em duas passagens
separadas (`qs_run_clean` e `qs_run_counted`), impedindo que contadores em
software alterem o tempo medido. Ao final de cada execução, o vetor de saída é
validado automaticamente quanto à ordenação estrita e à integridade do
multiconjunto de chaves por soma de verificação de 64 bits. Em partições
patologicamente desequilibradas, um teto explícito de profundidade recursiva
(`max_depth = 4096`) registra a ocorrência no CSV de saída e comuta de forma
segura para Heapsort.

## Compilação e Execução

A compilação do executável principal requer um compilador com suporte a C23
(`clang`, padrão no `Makefile`), `flex`, `bison` e `make`. Na raiz do
repositório, compile o binário e execute as baterias oficiais do trabalho com
os comandos abaixo.

```bash
make
./quicksort simulations/calibration_m.qs
./quicksort simulations/tp_official.qs
```

Os resultados são gravados em `report/data/calibration_m.csv` e
`report/data/tp_official.csv`, contendo médias, desvio-padrão, mínimos,
máximos, contagens de operações, confirmação de ordenação (`sorted_ok`) e
sinalização de acionamento do limite de profundidade (`depth_exceeded`). Caso
deseje desativar a interface de terminal opcional e utilizar apenas a barra de
progresso padrão em `stderr`, basta acrescentar `--no-tui` antes do caminho do
arquivo `.qs`.

Para reproduzir integralmente todas as baterias experimentais do artigo e
compilar o PDF final no modelo SBC (`report/main.pdf`, utilizando `latexmk` com
LuaLaTeX e PGFPlots diretamente sobre os CSVs gerados), execute o alvo
`report`.

```bash
make report
```

O artigo científico e suas fontes bibliográficas encontram-se em
`report/main.tex` e `report/references.bib`. Novos testes ou massas de entrada
solicitadas na defesa prática podem ser executados sem alterar nem recompilar o
código C, bastando criar ou adaptar um arquivo `.qs` em `simulations/` e
passá-lo como argumento para `./quicksort`. Todos os alvos disponíveis e
variáveis configuráveis podem ser consultados com `make help`.

## Recursos Adicionais e Extensões

![Breve demonstração da execução de algumas cargas de Quicksort](tui/demo/demo.gif)

Além dos requisitos obrigatórios do enunciado, o arcabouço implementa extensões
algorítmicas, microarquiteturais e de engenharia descritas no artigo e em seus
apêndices. O motor de simulação utiliza uma linguagem declarativa própria
(`*.qs`) analisada por Flex e Bison reentrantes, com álgebra vetorial para
concatenação, intercalação, mistura, inversão, fatiamento, ordenação parcial
contínua e geradores sintéticos como tubo de órgão e o adversário de McIlroy
(documentados em `simulations/README.md`).

Na camada de ordenação (`src/quicksort_kernel.c`), o programa oferece
particionamento de Lomuto, particionamento ternário em três vias de Bentley e
McIlroy, PDQSort adaptativo de Orson Peters, amostragem por ninther de Tukey,
algoritmos auxiliares de inserção binária, Shellsort e Heapsort, eliminação de
recursão de cauda de Sedgewick, versão iterativa em pilha explícita no heap e
execução paralela baseada em `<threads.h>` do C23 com afinidade estática de
núcleos via `sched_setaffinity`. Essas variantes são avaliadas em
`simulations/extensions_pdq.qs`.

Na camada de medição e otimização, `src/sysinfo.c` inspeciona a topologia de
CPU e caches do hospedeiro, `src/metrics.c` coleta ciclos, instruções, desvios,
erros de predição e faltas na cache L1d via `perf_event_open` com expurgo
dinâmico de cache frio de `2×LLC`, e `src/jit.c` compila variantes sob demanda
em bibliotecas compartilhadas `.so` e listagens assembly Intel `.s` via `clang`
e `dlopen` (`simulations/jit_assembly.qs`).

O projeto dispõe ainda de suíte de testes unitários e de fuzzing em Zig (`make
test`), cobertura de código integrada via `kcov` (`make cov`), compilação com
otimização guiada por perfil via LLVM (`make pgo`), plugin opcional de
monitoramento em OpenTUI (`make tui`), visualizador interativo em 60fps para
acompanhar passo a passo ou em corrida qualquer arquivo `.qs` (`make demo`) e
apresentação animada no terminal acompanhada de roteiro em português (`make
present` e `tui/presentation/ROTEIRO.md`).