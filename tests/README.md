# Suíte de Testes Unitários e de Fuzzing

[![Testes em Zig 0.17.1](https://img.shields.io/badge/Zig-0.17.1-f7a41d.svg?logo=zig)](https://ziglang.org/)
[![Código testado em C23](https://img.shields.io/badge/C-23-a8b9cc.svg?logo=c)](https://en.cppreference.com/c/23)
[![Parser Flex](https://img.shields.io/badge/Flex-2.6.4-4b8bbe.svg?logo=gnu)](https://github.com/westes/flex)
[![Parser GNU Bison](https://img.shields.io/badge/GNU_Bison-3.8.2-a42e2b.svg?logo=gnu)](https://www.gnu.org/software/bison/)
[![Cobertura Clang/LLVM](https://img.shields.io/badge/LLVM_Coverage-llvm--cov-2ea44f.svg?logo=llvm)](https://clang.llvm.org/docs/SourceBasedCodeCoverage.html)
[![Instrumentação LLVM](https://img.shields.io/badge/LLVM-23.1.5-262d3a.svg?logo=llvm)](https://llvm.org/)

Este diretório isola toda a suíte de testes automatizados do projeto, escrita em
Zig 0.17.1 e mantida separada do código-fonte principal em C23. O script de
construção [build.zig](build.zig) invoca o Flex e o Bison para gerar os arquivos
do parser, compila diretamente os módulos C sob o padrão C23 com avisos estritos
e vincula tudo a um executável conduzido pelo executor customizado
[runner.zig](runner.zig), que formata as seções com temporização individual e
resumo colorido no terminal.

## Execução dos Testes e Cobertura

A suíte pode ser executada diretamente pela raiz do repositório com `make test`
ou por meio do gerenciador de ambiente com `mise run test`; ambos os caminhos
invocam o alvo de testes do Zig com a interface visual silenciada para manter a
saída limpa.

```bash
make test
# ou via mise:
mise run test
```

Para auditar a cobertura de código baseada em fonte sobre os testes unitários em
Zig e a execução completa das simulações em
[simulations/README.md](../simulations/README.md), utilize `mise run cov` (ou o
alias `mise run coverage`). Nesse fluxo, [build.zig](build.zig) aceita as opções
`-Dcov-lib` e `-Dprofile-rt` para vincular a biblioteca estática instrumentada
pelo Clang (`-fprofile-instr-generate -fcoverage-mapping`) ao runtime de perfil
LLVM; em seguida, os perfis `.profraw` gerados pelo executor de testes e pelo
binário principal sobre todas as simulações são consolidados via `llvm-profdata`
e renderizados com `llvm-cov` em relatórios HTML navegáveis sob
`build/coverage/merged/index.html`.

```bash
mise run cov
# ou:
mise run coverage
```

## Organização das Suítes

Todas as baterias são agregadas em tempo de compilação por [tests.zig](tests.zig)
e cobrem desde a geração vetorial até a carga dinâmica de módulos compilados em
tempo de execução. A suíte [suite/vec_ops.zig](suite/vec_ops.zig) verifica todos
os geradores sintéticos, o pipeline contínuo de ordenação parcial, os
combinadores algébricos e a validação de ordenação acompanhada da soma de
verificação de 64 bits. Em seguida, [suite/sorting.zig](suite/sorting.zig)
comprova a corretude estrita e a preservação do multiconjunto de chaves ao
cruzar todos os esquemas de particionamento, políticas de pivô, cortes
auxiliares e modos de execução (inclusive o modo paralelo).

Os casos degenerados e extremos são exercitados em
[suite/adversarial.zig](suite/adversarial.zig), que submete as variantes a
arranjos constantes, ordenados, inversos, tubo de órgão e ao adversário
determinístico de McIlroy para confirmar o acionamento seguro do limite de
profundidade com comutação para Heapsort. A camada declarativa é validada em
[suite/parser.zig](suite/parser.zig), que testa produções válidas e inválidas da
gramática `.qs`, o rastreamento preciso de linha e coluna, as vinculações `let`
e o fuzzing estrutural de entradas malformadas. Por fim,
[suite/jit_metrics.zig](suite/jit_metrics.zig) assegura a compilação e o
recarregamento dinâmico via `dlopen` em [src/jit.c](../src/jit.c), a paridade
exata de resultados entre a passada limpa e a passada contada, a coleta de
métricas monotônicas e PMU em [src/metrics.c](../src/metrics.c) e o fallback
transparente da interface de terminal entre [src/ui.c](../src/ui.c) e
[src/pbar.c](../src/pbar.c).
