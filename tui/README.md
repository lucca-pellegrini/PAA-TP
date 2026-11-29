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
plugin nativo de monitoramento em Zig ([src/root.zig](src/root.zig)), o
visualizador interativo em 60fps documentado em [demo/README.md](demo/README.md)
e a apresentação animada em português documentada em
[presentation/README.md](presentation/README.md).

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
[src/root.zig](src/root.zig) apresenta um painel denso e sem desperdício de
espaço em tela. Nele são acompanhados em tempo real o progresso global da suíte
e do benchmark atual, o estado individual dos núcleos lógicos ocupados pelas
threads trabalhadoras do pool de threads, a telemetria ao vivo (tempo
monotônico, comparações, trocas, IPC, erros de predição de desvio e faltas em
L1d) e o registro cronológico de eventos de execução e compilação JIT.

## Compilação e Execução

Os alvos abaixo podem ser invocados na raiz do repositório tanto via GNU Make
quanto via `mise run` (`mise run tui`, `mise run demo` e `mise run present`),
que resolvem automaticamente as versões fixadas do Bun e do Zig.

```bash
# Compilar o plugin opcional build/libqs_tui.so (requer bun e zig)
make tui

# Executar o visualizador interativo em 60fps
make demo

# Executar a apresentação animada em português
make present
```
