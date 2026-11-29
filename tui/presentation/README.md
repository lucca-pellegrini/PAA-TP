# Apresentação Animada em OpenTUI

[![Bun 1.4.4](https://img.shields.io/badge/Bun-1.4.4-fbf0df.svg?logo=bun)](https://bun.sh/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178c6.svg?logo=typescript)](https://www.typescriptlang.org/)
[![OpenTUI](https://img.shields.io/badge/OpenTUI-0.7.0-000000.svg?logo=opentui)](https://opentui.com/)
[![Tema Catppuccin Mocha](https://img.shields.io/badge/Catppuccin-Mocha-1e1e2e.svg?logo=catppuccin)](https://catppuccin.com/)

Este diretório implementa a apresentação interativa em 60fps, escrita em
português brasileiro, utilizada na demonstração e no [vídeo do projeto no
YouTube](https://youtu.be/n53kpE2JVlk). Toda a composição visual ocorre
diretamente no terminal sob a paleta Catppuccin Mocha definida em
[palette.ts](palette.ts), com suporte a mouse, sprites RGBA carregados em
[logos.ts](logos.ts) a partir de [assets/pucminas.png](assets/pucminas.png),
diagramas arquiteturais animados em [graph.ts](graph.ts) e geração nativa de QR
Code em [qr.ts](qr.ts).

## Execução e Estrutura dos 14 Slides

A apresentação é iniciada na raiz do repositório com `make present` (com
suporte à variável `SLIDE=1..14` para abrir diretamente em um slide específico)
ou via `mise run present`.

```bash
make present
# Abrir diretamente no lançador de demonstrações ao vivo:
make present SLIDE=9
```

O percurso narrativo codificado em [slides.ts](slides.ts), alimentado pelos
dados empíricos espelhados do artigo em [data.ts](data.ts), evolui de forma
progressiva ao longo de quatorze slides divididos em vinte e cinco _beats_. A
abertura traz a capa institucional e introduz o paradoxo da microarquitetura AMD
Zen 3 para mostrar por que contagens assintóticas isoladas não explicam o tempo
real quando falhas de predição de desvios e faltas na cache L1d dominam o
pipeline. Em seguida, os fundamentos teóricos revisitam os esquemas de
particionamento e seleção de pivô (Hoare, Lomuto, três vias de Bentley-McIlroy,
PDQSort, mediana de três e ninther de Tukey) e a anatomia dos piores casos
quadráticos, com destaque para o vetor assassino determinístico de McIlroy e a
salvaguarda de profundidade em 4096 níveis com comutação para Heapsort.

A segunda parte constrói a arquitetura do sistema em quatro camadas incrementais:
o núcleo obrigatório do trabalho prático, a dissociação em duas passagens entre
a execução limpa e a execução contada com contadores de hardware e expurgo de
cache de 2×LLC, a linguagem declarativa suportada por Flex e Bison reentrantes
com álgebra vetorial e, por fim, a arquitetura completa com compilação JIT sob
demanda e pool de threads C23 com afinidade estática de núcleos. No nono slide,
um lançador embutido suspende limpadamente o renderizador da apresentação, abre
o visualizador interativo [tui/demo/README.md](../demo/README.md) sobre as
cargas reais e retoma exatamente do ponto anterior ao encerrar a demonstração.

O encerramento consolida os resultados experimentais em três blocos: a calibração
independente que determinou M = 50 junto à matriz oficial do enunciado, o
comportamento das extensões avançadas com ênfase em 3-Way, PDQSort e paralelismo
em múltiplos núcleos, e a correlação direta entre flags, diretivas de laço e o
código assembly Intel x86-64 gerado dinamicamente no confronto entre código
escalar, desenrolamento de fator quatro, vetorização AVX2 e versão não
vetorizada. Os dois últimos slides apresentam a síntese conclusiva e os créditos
finais com o QR Code do repositório.

## Controles e Testes

Em [controller.ts](controller.ts), barra de espaço, Enter, seta direita e `l`
avançam um _beat_ por vez, enquanto seta esquerda, `h` e Backspace recuam. As
teclas `n`/PgDn e `p`/PgUp saltam slides inteiros, os dígitos 1 a 9, Home e End
permitem acesso direto, `g` abre a grade panorâmica de todos os slides, `r`
reinicia as animações do slide corrente, `?` alterna o quadro de ajuda e `q` ou
Esc encerram a sessão. A suíte de regressão em
[presentation.test.ts](presentation.test.ts) pode ser executada com `bun test`.
