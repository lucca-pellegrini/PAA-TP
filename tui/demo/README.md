# Visualizador Interativo do Quicksort em 60fps

[![Bun 1.4.4](https://img.shields.io/badge/Bun-1.4.4-fbf0df.svg?logo=bun)](https://bun.sh/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6.svg?logo=typescript)](https://www.typescriptlang.org/)
[![OpenTUI](https://img.shields.io/badge/OpenTUI-0.7.0-000000.svg?logo=opentui)](https://opentui.com/)
[![Ponte C23 via bun:ffi](https://img.shields.io/badge/C23-bun%3Affi-a8b9cc.svg?logo=c)](https://en.cppreference.com/c/23)
[![Tema Catppuccin Mocha](https://img.shields.io/badge/Catppuccin-Mocha-1e1e2e.svg?logo=catppuccin)](https://catppuccin.com/)

O visualizador em [tui/demo](README.md) permite acompanhar em tempo real o
comportamento interno dos algoritmos de ordenação diretamente sobre o código C23
real do projeto. Qualquer arquivo `.qs` pode ser carregado pelo parser
reentrante Flex e Bison, ter seus vetores avaliados pela álgebra de
[src/vec.c](../../src/vec.c) e ser reproduzido passo a passo ou em corrida
paralela lado a lado no terminal.

## Arquitetura da Ponte FFI

Em lugar de duplicar a lógica de ordenação em TypeScript, [bridge.c](bridge.c)
empacota os módulos C originais do parser, do motor vetorial, do kernel do
Quicksort, do compilador JIT e do pool de threads em uma biblioteca
compartilhada dedicada. O módulo [ffi.ts](ffi.ts) importa os símbolos nativos
por meio de `bun:ffi` para viabilizar tanto a avaliação dos conjuntos de dados
quanto a medição nativa em nanossegundos. A partir dos vetores reais,
[tracer.ts](tracer.ts) registra cada comparação, troca, escolha de pivô,
subpartição e inserção, enquanto [controller.ts](controller.ts) coordena a
reprodução interativa renderizada a 60fps pelo canvas [canvas.ts](canvas.ts).
Quando nenhum arquivo `.qs` é informado na linha de comando, o visualizador
carrega automaticamente as suítes didáticas
[demo_tp_official.qs](../simulations/demo_tp_official.qs),
[demo_extensions_pdq.qs](../simulations/demo_extensions_pdq.qs) e
[demo_jit_assembly.qs](../simulations/demo_jit_assembly.qs).

## Execução, Opções e Controles

A inicialização padrão compila a ponte C e abre a interface em tela cheia via
`make demo` ou `mise run demo`. É possível passar qualquer plano `.qs` pela
variável `SIM` e customizar a visualização inicial por `DEMO_ARGS` ou pela
chamada direta de [index.ts](index.ts) pelo Bun.

```bash
# Modo padrão via Makefile ou mise
make demo
mise run demo

# Executando sobre um arquivo .qs e parâmetros específicos
make demo SIM=simulations/tp_official.qs DEMO_ARGS="--race -d random"
bun tui/demo/index.ts --single -v hybrid_med3 --max-n 128 --paused
```

Na linha de comando, `--max-n` limita a dimensão exibida do vetor para preservar
a legibilidade visual (padrão de 160 elementos), `--single` e `--race` escolhem
respectivamente a inspeção detalhada de uma única variante ou a corrida
sincronizada entre múltiplas variantes, `--dataset` e `--variant` selecionam de
imediato a carga e o algoritmo iniciais e `--paused` inicia a sessão estacionada
no passo zero.

Durante a execução, a barra de espaço pausa ou retoma a animação e `r` inverte o
sentido de reprodução entre avanço e retrocesso. As setas horizontais (ou `h`/`l`
e `,`/`.`) avançam ou recuam um passo por vez — ou dez passos com Shift —,
enquanto `[` e `]` saltam 5% do rastro completo e `0`, `G`, Home ou End levam
instantaneamente ao estado inicial ou ao vetor ordenado final. As setas
verticais (ou `+` e `-`) ajustam a taxa de operações por segundo, Tab ou `m`
alternam entre os modos Single e Race, `?` exibe o painel de ajuda rápida e `q`
ou Esc encerram o visualizador.

A interface oferece ainda suporte completo a mouse em modo SGR com animações
discretas que preservam a densidade do layout: a barra temporal conta com
gradiente animado, brilho contínuo e pré-visualização do passo sob o ponteiro
(`▲`), além de permitir arrastar ou clicar para navegar diretamente pela linha
do tempo. Os botões `SINGLE`/`RACE` e `PLAY`/`PAUSE` no cabeçalho respondem a
cliques diretos; no modo Single, passar o ponteiro sobre as barras destaca a
coluna e exibe `arr[idx] = val` enquanto as linhas do inspetor lateral permitem
trocar de variante com um clique; no modo Race, pairar sobre um cartão realça
sua borda com o indicador `▸ inspect` para abri-lo em detalhe, acompanhado de
uma aura sutil de cursor e ondulações de clique. Os testes automatizados do
controlador e da ponte FFI ficam em [demo.test.ts](demo.test.ts).
