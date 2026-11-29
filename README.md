# Trabalho Prático de PAA: Estudo Comparativo de Versões do Quicksort

[![Implementado em C23](https://img.shields.io/badge/C-23-a8b9cc.svg?logo=c)](https://en.cppreference.com/c/23)
[![Compilado e instrumentado com LLVM, Clang, LLD, e LLVM-AR](https://img.shields.io/badge/LLVM-23.1.5-262d3a.svg?logo=llvm)](https://llvm.org/)
[![Instrumentação com APIs POSIX e Linux](https://img.shields.io/badge/Linux-6.18.65-fcc624.svg?logo=linux)](https://www.kernel.org/)
[![Relatório escrito em LaTeX, compilado com TinyTeX, baseado em TeX Live 2026](https://img.shields.io/badge/TinyTeX-2026.04-008080.svg?logo=latex)](https://www.latex-project.org/)
[![Formatação de listagens de código em Python via Pygments](https://img.shields.io/badge/Python-3.14.4-3776ab.svg?logo=python)](https://www.python.org/)
[![Gerenciamento de dependências via uv](https://img.shields.io/badge/uv-0.11.6-de5fe9.svg?logo=uv)](https://docs.astral.sh/uv/)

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

# Recursos Adicionais e Extensões

## Cargas e métricas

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

## Gerenciamento de Dependências com `mise-en-place`

O `Makefile` na raiz do repositório cobre a compilação dos alvos em C e a
geração do artigo em PDF, mas pressupõe que todas as ferramentas necessárias
(`clang`, `flex`, `bison`, `make`, `latexmk` e demais utilitários) já estejam
instaladas globalmente no sistema. Para oferecer um ambiente reproduzível sem
exigir essa configuração manual, o projeto disponibiliza uma configuração
completa do [mise-en-place](https://mise.jdx.dev/) em `.config/mise/`, que
orquestra todas as tarefas do repositório — incluindo os próprios alvos do
`Makefile` (`mise run build`, `mise run report`, `mise run compiledb`,
`mise run fmt`), além de fluxos com cadeias de ferramentas dedicadas como os
testes em Zig (`mise run test`), a cobertura de código baseada em fonte via
Clang/LLVM (`mise run cov`), a compilação com PGO (`mise run pgo`), a geração
de documentação com Doxygen (`mise run docs`) e a interface/apresentação em
OpenTUI (`mise run tui`, `mise run demo` e `mise run present`).

Como cada ferramenta é declarada apenas no escopo das tarefas que realmente a
utilizam, executar o projeto via `mise` é a abordagem recomendada: basta
consultar os alvos disponíveis com `mise tasks` e invocar a tarefa desejada
para que apenas as dependências necessárias sejam baixadas e isoladas
automaticamente. O `Makefile` direto continua mantido em paralelo sobretudo
para facilitar a avaliação prática, permitindo que o professor ou qualquer
interessado compile o binário e reproduza os experimentos com as ferramentas já
instaladas no sistema, sem precisar instalar o `mise` nem recorrer a
contêineres.

## Possíveis Problemas

Ao utilizar o `Makefile` diretamente em uma máquina que já tenha o `mise`
instalado e o `ccache` configurado no sistema (em especial em configurações em
que se adiciona `/usr/lib/ccache/bin` ao `PATH`), a invocação
de `make` fora do `mise` pode falhar com o seguinte erro:

```
shim fallback recursion detected for clang: /usr/bin/ccache keeps resolving back through mise
```

Isso ocorre porque o `mise`, em sua configuração padrão, injeta o diretório de
_shims_ (`~/.local/share/mise/shims`) à frente de `/usr/bin` no `PATH` do
shell interativo. Como as ferramentas C deste repositório são declaradas apenas
no escopo de cada tarefa — e não globalmente em `[tools]` —, o _shim_ de
`clang` não encontra uma versão ativa quando `make` é executado diretamente e
tenta delegar ao próximo `clang` disponível no `PATH`. Se esse executável for o
atalho do `ccache` (como `/usr/lib/ccache/bin/clang`), o próprio `ccache` volta
a procurar `clang` no `PATH`, atinge novamente o _shim_ do `mise` e fecha um
ciclo, interrompido pela proteção contra recursão.

A solução recomendada — e a que resolveu o problema de forma definitiva nos
nossos testes — é desativar a injeção automática de _shims_ pelo
`mise activate`, executando `mise settings set activate_shims false` e
reiniciando o shell em seguida (`exec "$SHELL"`). Com essa opção, o `mise`
continua gerenciando normalmente as ferramentas declaradas em projetos e em
todas as tarefas via `mise run`, mas deixa de interferir na resolução do
`clang` e do `ccache` do sistema em chamadas diretas ao `make`.
