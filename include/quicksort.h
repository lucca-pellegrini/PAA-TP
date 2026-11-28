// SPDX-License-Identifier: ISC

/**
 * @file quicksort.h
 * @brief Interface das variantes de Quicksort, configurações e estatísticas de execução
 *
 * Define as enumerações de particionamento, pivô, algoritmo de corte e modo de
 * execução, reunidas em `QsConfig`, bem como os contadores de `QsRunStats`.
 * Exporta os pontos de entrada em duas passagens `qs_run_clean` e `qs_run_counted`
 * compartilhados entre a ligação estática e os módulos compilados via JIT.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "threadpool.h"
#include "vec.h"

/// Esquema de particionamento aplicado pelo kernel Quicksort
typedef enum QsPartition {
	QS_PART_HOARE = 0, ///< Particionamento bidirecional de Hoare
	QS_PART_LOMUTO = 1, ///< Particionamento unidirecional de Lomuto
	QS_PART_THREE_WAY = 2, ///< Particionamento em três vias de Bentley e McIlroy
	QS_PART_PDQ = 3, ///< Particionamento adaptativo Pattern-Defeating Quicksort
} QsPartition;

/// Estratégia de escolha do pivô em cada partição
typedef enum QsPivot {
	QS_PIVOT_FIRST = 0, ///< Primeiro elemento do subintervalo
	QS_PIVOT_LAST = 1, ///< Último elemento do subintervalo
	QS_PIVOT_MIDDLE = 2, ///< Elemento central do subintervalo
	QS_PIVOT_RANDOM = 3, ///< Elemento sorteado pelo PRNG determinístico
	QS_PIVOT_MEDIAN3 = 4, ///< Mediana entre início, meio e fim
	QS_PIVOT_NINTHER = 5, ///< Mediana de três medianas de três elementos
} QsPivot;

/// Algoritmo auxiliar empregado em subvetores abaixo do corte
typedef enum QsSmallSort {
	QS_SMALL_NONE = 0, ///< Sem algoritmo auxiliar de corte
	QS_SMALL_INSERTION = 1, ///< Ordenação por inserção direta
	QS_SMALL_BINARY_INSERTION = 2, ///< Ordenação por inserção com busca binária
	QS_SMALL_SHELL = 3, ///< Shellsort com sequência de Knuth
	QS_SMALL_HEAPSORT = 4, ///< Heapsort no lugar
} QsSmallSort;

/// Modo de controle de recursão ou paralelismo do kernel
typedef enum QsExecMode {
	QS_EXEC_RECURSIVE = 0, ///< Recursão direta nas duas subpartições
	QS_EXEC_TAIL_CALL = 1, ///< Eliminação de recursão de cauda no lado maior
	QS_EXEC_ITERATIVE = 2, ///< Pilha explícita alocada em memória heap
	QS_EXEC_PARALLEL = 3, ///< Despacho de subpartições ao pool de threads C23
} QsExecMode;

/// Parâmetros completos que definem uma variante de ordenação
typedef struct QsConfig {
	QsPartition partition; ///< Esquema de particionamento ativo
	QsPivot pivot; ///< Estratégia de seleção do pivô
	QsSmallSort small_sort; ///< Algoritmo base aplicado abaixo de `cutoff`
	QsExecMode exec_mode; ///< Modo de execução recursivo, iterativo ou paralelo
	QsOrder order; ///< Direção alvo da ordenação
	size_t cutoff; ///< Limiar máximo de tamanho para acionar `small_sort`
	size_t max_depth; ///< Limite de profundidade recursiva, zero para ilimitado
	size_t parallel_threshold; ///< Tamanho mínimo de subpartição para despacho paralelo
	bool introsort_fallback; ///< Ativa desvio para Heapsort ao atingir o limite Introsort
	uint64_t seed; ///< Semente inicial usada em pivôs aleatórios e embaralhamento PDQ
	QsThreadPool *pool; ///< Pool de threads usado apenas no modo paralelo
} QsConfig;

/// Contadores algorítmicos e eventos estruturais coletados na execução
typedef struct QsRunStats {
	uint64_t comparisons; ///< Total de comparações entre elementos
	uint64_t swaps; ///< Total de trocas entre duas posições
	uint64_t moves; ///< Total de movimentações individuais de elementos
	size_t max_depth_reached; ///< Maior profundidade de recursão ou pilha atingida
	size_t bad_partitions; ///< Partições altamente desbalanceadas detectadas no PDQSort
	size_t heapsort_fallbacks; ///< Quantidade de desvios para Heapsort por Introsort ou PDQ
	bool depth_limit_exceeded; ///< Indica se a salvaguarda `max_depth` foi acionada
} QsRunStats;

/// Assinatura comum dos pontos de entrada limpo e instrumentado do kernel
typedef bool (*QsKernelFn)(int *restrict arr, size_t n, const QsConfig *restrict cfg, QsRunStats *restrict stats);

/**
 * Retorna a configuração padrão com Hoare, mediana de três e inserção
 *
 * @return Estrutura `QsConfig` inicializada com valores padrão
 */
[[nodiscard]] QsConfig qs_config_default(void);

/**
 * Ordena `arr` sem instrumentação de contagem para medição limpa de tempo e PMU
 *
 * @param arr Vetor de inteiros a ordenar
 * @param n Quantidade de elementos em `arr`
 * @param cfg Configuração da variante selecionada
 * @param stats Estrutura opcional que recebe flags de profundidade e fallback
 * @return Verdadeiro em sucesso, falso em parâmetro inválido ou erro de alocação
 */
bool qs_run_clean(int *restrict arr, size_t n, const QsConfig *restrict cfg, QsRunStats *restrict stats);

/**
 * Ordena `arr` contabilizando comparações, trocas e movimentações em `stats`
 *
 * @param arr Vetor de inteiros a ordenar
 * @param n Quantidade de elementos em `arr`
 * @param cfg Configuração da variante selecionada
 * @param stats Estrutura opcional que recebe contadores e profundidade máxima
 * @return Verdadeiro em sucesso, falso em parâmetro inválido ou erro de alocação
 */
bool qs_run_counted(int *restrict arr, size_t n, const QsConfig *restrict cfg, QsRunStats *restrict stats);

[[nodiscard]] const char *qs_partition_name(QsPartition part);
[[nodiscard]] const char *qs_pivot_name(QsPivot pivot);
[[nodiscard]] const char *qs_small_sort_name(QsSmallSort small);
[[nodiscard]] const char *qs_exec_mode_name(QsExecMode mode);