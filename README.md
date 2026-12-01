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
arquivo `.qs`. Para inspecionar todos os resultados imediatamente ao fim da
execução, passe `--summary` (ou `-S`) — ou utilize o atalho
`mise run qs <arquivo.qs>`: com o plugin OpenTUI disponível, abre-se um
explorador interativo de resultados no terminal (tabela ordenável, barras de
comparação e gráfico em Braille); na ausência da TUI ou com `--no-tui`, o
programa imprime uma tabela CSV alinhada e exaustiva diretamente em `stdout`
sem exigir gravação em disco.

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
código C, bastando criar ou adaptar um arquivo `.qs` em `simulations/` — a
começar pelo modelo comentado em português
[simulations/00_defesa_playground.qs](simulations/00_defesa_playground.qs),
pronto para execução interativa via `mise run qs simulations/00_defesa_playground.qs`
ou `./quicksort --summary simulations/00_defesa_playground.qs`. Todos os alvos
disponíveis e variáveis configuráveis podem ser consultados com `make help`.

# Recursos Adicionais e Extensões

## Cargas e métricas

![Breve demonstração da execução de algumas cargas de Quicksort](tui/demo/demo.gif)

Além dos requisitos obrigatórios do enunciado, o arcabouço implementa extensões
algorítmicas, microarquiteturais e de engenharia descritas no artigo e em seus
apêndices. O motor de simulação utiliza uma linguagem declarativa própria
(`*.qs`) analisada por Flex e Bison reentrantes, com álgebra vetorial para
concatenação, intercalação, mistura, inversão, fatiamento, ordenação parcial
contínua e geradores sintéticos como tubo de órgão e o adversário de McIlroy
(documentados em [simulations/README.md](simulations/README.md)).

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

O projeto dispõe ainda de suíte de testes unitários e de fuzzing em Zig
([tests/README.md](tests/README.md)), cobertura de código baseada em fonte via
Clang/LLVM (`mise run cov`), compilação com otimização guiada por perfil via
LLVM (`mise run pgo`), plugin opcional de monitoramento e explorador interativo
de resultados em OpenTUI ([tui/README.md](tui/README.md)), visualizador
interativo em 60fps para acompanhar passo a passo ou em corrida qualquer
simulação ([tui/demo/README.md](tui/demo/README.md)) e apresentação animada no
terminal em português
([tui/presentation/README.md](tui/presentation/README.md)). Na microarquitetura
AMD Zen 3, a correlação entre os contadores de hardware e as listagens assembly
geradas dinamicamente evidencia o chamado _paradoxo do preditor de desvios_: em
chaves aleatórias, a alta entropia dos ramos de partição satura o preditor de
saltos e a cache L1d, de modo que o desenrolamento de laços e a vetorização
alteram diretamente o IPC medido.

## Documentação dos Módulos

A documentação detalhada de cada subsistema encontra-se distribuída junto ao seu
respectivo código-fonte. A linguagem declarativa `.qs`, o parser reentrante em
Flex e Bison, a álgebra vetorial e o catálogo das dezenove suítes experimentais
estão descritos em [simulations/README.md](simulations/README.md). A suíte de
testes unitários, adversariais e de fuzzing em Zig 0.17.1, acompanhada do fluxo
de cobertura baseada em fonte com Clang/LLVM, é detalhada em
[tests/README.md](tests/README.md). A camada de terminal em OpenTUI (com o
plugin dinâmico carregado via `dlopen`, o explorador interativo `--summary` e o
fallback automático para a barra de progresso em [src/pbar.c](src/pbar.c)) está
documentada em [tui/README.md](tui/README.md), enquanto o visualizador
interativo em 60fps conectado ao kernel C23 via `bun:ffi` e a apresentação
animada de 14 slides (25 _beats_) com _handoff_ ao vivo possuem guias próprios
em [tui/demo/README.md](tui/demo/README.md) e
[tui/presentation/README.md](tui/presentation/README.md). Por fim, o pipeline
reproduzível do manuscrito SBC em LuaLaTeX e PGFPlots, com a instalação do
lexer Pygments para o `minted` e o funcionamento de
[report/macros.awk](report/macros.awk) sobre os CSVs, é explicado em
[report/README.md](report/README.md).

## Ferramentas de Build, Qualidade, Documentação e Contêineres

[![GNU Make](https://img.shields.io/badge/GNU_Make-4.4.1-a42e2b.svg?logo=gnu)](https://www.gnu.org/software/make/)
[![ccache](https://img.shields.io/badge/ccache-4.14.3-2ea44f.svg)](https://ccache.dev/)
[![LLVM PGO](https://img.shields.io/badge/LLVM_PGO-llvm--profdata-262d3a.svg?logo=llvm)](https://clang.llvm.org/docs/UsersManual.html#profile-guided-optimization)
[![LLVM Coverage](https://img.shields.io/badge/LLVM_Coverage-llvm--cov-2ea44f.svg?logo=llvm)](https://clang.llvm.org/docs/SourceBasedCodeCoverage.html)
[![Doxygen](https://img.shields.io/badge/Doxygen-1.18.0-2c4aa8.svg?logo=doxygen)](https://www.doxygen.nl/)
[![clang-format](https://img.shields.io/badge/clang--format-Linux_Kernel_Style-262d3a.svg?logo=llvm)](https://clang.llvm.org/docs/ClangFormat.html)
[![EditorConfig](https://img.shields.io/badge/EditorConfig-.editorconfig-fefefe.svg?logo=editorconfig)](https://editorconfig.org/)
[![Podman](https://img.shields.io/badge/Podman-Arch_Linux-892ca0.svg?logo=podman)](https://podman.io/)
[![Git](https://img.shields.io/badge/Git-VCS-f05032.svg?logo=git)](https://git-scm.com/)

Além das cadeias específicas de cada diretório, a raiz do repositório integra
ferramentas transversais de engenharia de software e reprodutibilidade. O
[Makefile](Makefile) orquestra a compilação com Clang, Full LTO e o vinculador
LLD, detecta automaticamente o ccache para acelerar recompilações incrementais e
gera a base de compilação para ferramentas de análise estática por meio de
`make compiledb`. Para otimização guiada por perfil, a tarefa `mise run pgo`
compila o binário instrumentado, treina sobre as suítes exploratórias em
[simulations/README.md](simulations/README.md), consolida os perfis com
`llvm-profdata` e reconstrói o executável principal usando o perfil coletado. A
auditoria de cobertura de código (`mise run cov` ou `mise run coverage`) emprega
instrumentação baseada em fonte do Clang/LLVM (`-fprofile-instr-generate` e
`-fcoverage-mapping`) tanto sobre a bateria de testes quanto sobre todas as
simulações, consolidando o relatório HTML em `build/coverage/merged/index.html`
via `llvm-profdata` e `llvm-cov`.

No âmbito de documentação, estilo e isolamento de ambiente, o arquivo
[Doxyfile](Doxyfile) configura o Doxygen em português para gerar a referência
HTML navegável do código C23 via `doxygen` ou `mise run docs`. A formatação
uniforme segue o estilo do kernel Linux (tabulações de 8 colunas e limite de 100
caracteres), aplicado com `make fmt` ou `mise run fmt` sobre
[.clang-format](.clang-format) e [.editorconfig](.editorconfig).

### Execução em Contêiner Isolado (Podman / Docker)

O arquivo [Containerfile](Containerfile) define uma imagem mínima baseada em
Arch Linux contendo apenas o gerenciador `mise` pré-instalado (com
`MISE_TRUSTED_CONFIG_PATHS=/work`), delegando ao próprio `mise` o download sob
demanda das ferramentas exatas de cada tarefa. Isso permite compilar, testar e
executar simulações em um ambiente limpo e isolado via Podman ou Docker sem
instalar compiladores nem runtimes no hospedeiro.

```bash
# Construir a imagem base (substitua podman por docker se preferir)
podman build -t paa-quicksort -f Containerfile .

# Compilar, executar testes ou abrir o explorador interativo no contêiner
# (em sistemas com SELinux, mantenha o sufixo :Z no volume do repositório;
# o volume nomeado paa-mise preserva o cache de ferramentas entre execuções)
podman run --rm -it \
    -v "$PWD:/work:Z" \
    -v paa-mise:/root/.local/share/mise \
    paa-quicksort mise run test

# Exemplo: executar o playground da defesa com TUI interativa no contêiner
podman run --rm -it \
    -v "$PWD:/work:Z" \
    -v paa-mise:/root/.local/share/mise \
    paa-quicksort mise run qs simulations/00_defesa_playground.qs
```

## Gerenciamento de Dependências com `mise-en-place`

[![mise-en-place](https://img.shields.io/badge/mise--en--place-Toolchain-7c3aed.svg)](https://mise.jdx.dev/)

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
de documentação com Doxygen (`mise run docs`), a execução com resumo interativo
(`mise run qs`) e a interface/apresentação em OpenTUI (`mise run tui`,
`mise run demo` e `mise run present`).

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
