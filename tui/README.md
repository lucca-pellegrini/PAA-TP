# Interface de Terminal em OpenTUI

[![OpenTUI](https://img.shields.io/badge/OpenTUI-0.7.0-000000.svg?logo=opentui)](https://opentui.com/)
[![Zig 0.17.1](https://img.shields.io/badge/Zig-0.17.1-f7a41d.svg?logo=zig)](https://ziglang.org/)
[![Bun 1.4.4](https://img.shields.io/badge/Bun-1.4.4-fbf0df.svg?logo=bun)](https://bun.sh/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6.svg?logo=typescript)](https://www.typescriptlang.org/)
[![Integração C23 via dlopen e FFI](https://img.shields.io/badge/C-23_FFI-a8b9cc.svg?logo=c)](https://en.cppreference.com/c/23)
[![Tema Catppuccin Mocha](https://img.shields.io/badge/Catppuccin-Mocha-1e1e2e.svg?logo=catppuccin)](https://catppuccin.com/)

Este diretório reúne todos os componentes opcionais de interface em terminal
construídos com OpenTUI (declarado em [package.json](package.json)) sob a paleta
Catppuccin Mocha. A arquitetura se divide em três módulos independentes: o
plugin nativo de monitoramento e análise em Zig ([src/root.zig](src/root.zig) e
[src/summary.zig](src/summary.zig)), o visualizador interativo em 60fps
documentado em [demo/README.md](demo/README.md) e a apresentação animada em
português documentada em [presentation/README.md](presentation/README.md).

## Plugin Nativo e Fallback Automático

O executável principal `./quicksort` jamais vincula bibliotecas de interface em
tempo de compilação, de modo a preservar a portabilidade do binário C23 puro. Ao ser
iniciado sem a flag `--no-tui`, o despachante [src/ui.c](../src/ui.c) tenta
carregar dinamicamente a biblioteca compartilhada gerada por
[build.zig](build.zig) via `dlopen`. Caso o plugin não tenha sido compilado ou
`--no-tui` seja passado na linha de comando, o programa registra um aviso
discreto na saída de erro padrão e alterna automaticamente para a barra de
progresso nativa em blocos Unicode de 1/8 implementada em
[src/pbar.c](../src/pbar.c).

Quando o plugin nativo está presente, a interface definida em
[src/root.zig](src/root.zig) executa um laço de renderização dedicado em 30fps
com duplo buffer de células sobre uma thread auxiliar isolada, garantindo zero
interferência durante as medições do kernel C23. O painel apresenta sem
desperdício de espaço o progresso global da suíte e do benchmark atual, o estado
individual dos núcleos lógicos ocupados pelas threads do pool, a telemetria ao
vivo (tempo monotônico, comparações, trocas, IPC, erros de predição de desvio e
faltas em L1d) e o registro cronológico de eventos e compilações JIT, além de
efeitos reativos ao mouse em modo SGR (halo de cursor, rastro de faíscas,
ondulações de clique, realce de painéis sob o ponteiro, partículas sutis de
fundo, onda espectral de atividade e pulso de CPU).

## Explorador Interativo de Resultados (`--summary`)

Quando o binário principal é invocado com `--summary` (ou `-S`, bem como pelo
atalho `mise run qs <arquivo.qs>`), o despachante [src/ui.c](../src/ui.c)
resolve o símbolo opcional `qs_tui_summary` e, ao término da simulação, abre o
explorador interativo implementado em [src/summary.zig](src/summary.zig) sem
alterar em nada o comportamento padrão quando a flag está ausente. A janela
mantém o mesmo visual Catppuccin Mocha e a mesma reatividade de mouse,
organizando os resultados em três abas navegáveis por teclado (`1`–`3` ou `Tab`)
ou clique: `Tabela` exibe 12 colunas ordenáveis (`s`/`r` ou clique no
cabeçalho), filtros rápidos por conjunto de dados, variante e tamanho (`d`, `v`,
`n`, `0`) e um inspetor lateral completo para a linha selecionada; `Barras`
compara variantes lado a lado com barras em blocos de 1/8 com gradiente animado,
indicadores de aceleração relativos à linha de base `trad` e seleção interativa
de métrica (`m`); e `Gráfico` traça curvas de escalabilidade em alta resolução
com caracteres Braille 2×4, alternância entre escalas Log-Log e Linear (`l`),
legenda clicável para destacar variantes e mira interativa sob o cursor. Caso o
plugin TUI não esteja compilado ou `--no-tui` seja passado, `--summary` imprime
uma tabela CSV alinhada e exaustiva diretamente em `stdout` sem gravar arquivos
em disco.

## Compilação e Execução

Os alvos abaixo podem ser invocados na raiz do repositório tanto via GNU Make
quanto via `mise run` (`mise run tui`, `mise run qs`, `mise run demo` e
`mise run present`), que resolvem automaticamente as versões fixadas do Bun e do
Zig.

```bash
# Compilar o plugin opcional build/libqs_tui.so (requer bun e zig)
make tui

# Executar uma simulação e abrir o explorador interativo de resultados
mise run qs simulations/00_defesa_playground.qs
./quicksort --summary simulations/00_defesa_playground.qs

# Executar o visualizador interativo em 60fps
make demo

# Executar a apresentação animada em português
make present
```
