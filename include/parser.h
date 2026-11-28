// SPDX-License-Identifier: ISC

/**
 * @file parser.h
 * @brief AST da linguagem de simulação, plano de execução e avaliador de expressões vetoriais
 *
 * Define os tipos públicos produzidos pelo analisador `.qs`, incluindo `QsSimPlan`,
 * especificações de `host`, `let`, `dataset`, `variant` e `benchmark`, além dos nós
 * `QsVecExpr` da álgebra vetorial. Declara as funções de leitura de arquivo ou
 * string e o avaliador `qs_vexpr_eval` que materializa vetores para cada tamanho `n`.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "jit.h"
#include "quicksort.h"
#include "vec.h"

/// Tipo de nó na árvore de expressões algébricas de vetores
typedef enum QsVecExprKind : uint8_t {
	QS_VEXPR_RANDOM = 0, ///< Gerador uniforme pseudoaleatório
	QS_VEXPR_SORTED, ///< Gerador de progressão ordenada
	QS_VEXPR_REVERSE, ///< Gerador estritamente decrescente
	QS_VEXPR_REPEATED, ///< Gerador com cardinalidade restrita de chaves
	QS_VEXPR_CONSTANT, ///< Gerador de vetor preenchido com valor constante
	QS_VEXPR_ORGAN_PIPE, ///< Gerador crescente até a metade e decrescente depois
	QS_VEXPR_SAWTOOTH, ///< Gerador periódico em dente de serra
	QS_VEXPR_ADVERSARIAL_MED3, ///< Permutação adversária de McIlroy para mediana de três
	QS_VEXPR_VAR, ///< Referência a uma vinculação nomeada `let`
	QS_VEXPR_CONCAT, ///< Operador binário de concatenação `++`
	QS_VEXPR_INTERLEAVE, ///< Operador binário de intercalação `**`
	QS_VEXPR_BLEND, ///< Operador binário de mistura probabilística `^`
	QS_VEXPR_REVERSED, ///< Operador unário de inversão `~`
	QS_VEXPR_PARTIAL_SORT, ///< Transformação encadeada de ordenação parcial
	QS_VEXPR_SLICE, ///< Extração de fatia por índices absolutos ou fracionários
} QsVecExprKind;

/// Especificação de tamanho fixa em `fixed_len` ou proporcional a `n` via `n_scale`
typedef struct QsSizeSpec {
	bool is_relative; ///< Verdadeiro quando o tamanho depende de `target_n`
	size_t fixed_len; ///< Comprimento absoluto quando `is_relative` é falso
	double n_scale; ///< Fator multiplicador aplicado sobre `target_n`
} QsSizeSpec;

/// Nó da AST de expressões vetoriais
typedef struct QsVecExpr QsVecExpr;

struct QsVecExpr {
	QsVecExprKind kind; ///< Tipo do gerador ou operador representado pelo nó
	QsSizeSpec size; ///< Especificação de tamanho para nós geradores
	int min_val; ///< Limite inferior ou valor inicial do gerador
	int max_val; ///< Limite superior do gerador aleatório
	int step; ///< Incremento entre elementos em `sorted`
	int value; ///< Valor repetido no gerador `constant`
	size_t unique_count; ///< Quantidade de chaves distintas em `repeated`
	size_t period; ///< Período de repetição em `sawtooth`
	double factor; ///< Fração usada por `partial_sort` ou `blend`
	QsOrder order; ///< Direção de ordenação para geradores orientados
	uint64_t seed; ///< Semente explícita do nó quando `has_seed` é verdadeiro
	bool has_seed; ///< Indica se `seed` substitui a semente global da execução
	size_t slice_start; ///< Índice inicial absoluto de `slice`
	size_t slice_end; ///< Índice final exclusivo absoluto de `slice`
	bool slice_rel; ///< Verdadeiro quando a fatia usa razões relativas a `n`
	double slice_start_ratio; ///< Fração inicial da fatia relativa
	double slice_end_ratio; ///< Fração final da fatia relativa
	char var_name[64]; ///< Nome da vinculação `let` referenciada em `QS_VEXPR_VAR`
	QsVecExpr *left; ///< Operando único ou esquerdo dos combinadores
	QsVecExpr *right; ///< Operando direito dos combinadores binários
};

/// Máscara de bits das métricas selecionadas por um bloco `benchmark`
typedef enum QsMetricFlags : uint32_t {
	QS_METRIC_MONOTONIC_NS = 1u << 0, ///< Tempo monotônico em nanossegundos
	QS_METRIC_COMPARISONS = 1u << 1, ///< Contagem de comparações
	QS_METRIC_SWAPS = 1u << 2, ///< Contagem de trocas
	QS_METRIC_MOVES = 1u << 3, ///< Contagem de movimentações
	QS_METRIC_CYCLES = 1u << 4, ///< Ciclos de CPU da PMU
	QS_METRIC_INSTRUCTIONS = 1u << 5, ///< Instruções retiradas da PMU
	QS_METRIC_BRANCHES = 1u << 6, ///< Desvios executados da PMU
	QS_METRIC_BRANCH_MISSES = 1u << 7, ///< Desvios mal previstos da PMU
	QS_METRIC_L1D_MISSES = 1u << 8, ///< Faltas de cache L1d da PMU
	QS_METRIC_LLC_MISSES = 1u << 9, ///< Faltas de cache LLC da PMU
	QS_METRIC_ALL = 0x3FFu, ///< Combinação de todas as métricas suportadas
} QsMetricFlags;

/// Configurações globais do bloco `host` da simulação
typedef struct QsHostConfig {
	int pin_cpus[64]; ///< Lista de núcleos lógicos para afinidade de threads
	size_t num_pin_cpus; ///< Quantidade de núcleos declarados em `pin_cpus`
	bool cold_cache; ///< Ativa expurgo da LLC antes de cada medição limpa
	bool enable_pmu; ///< Ativa abertura dos contadores `perf_event_open`
	size_t repetitions; ///< Número padrão de repetições por ponto experimental
	size_t warmup; ///< Número de execuções de aquecimento descartadas
	uint64_t seed; ///< Semente determinística base da simulação
} QsHostConfig;

/// Vinculação nomeada `let` que associa um identificador a uma expressão vetorial
typedef struct QsLetBinding {
	char name[64]; ///< Identificador da expressão reutilizável
	QsVecExpr *expr; ///< Raiz da subárvore associada ao nome
} QsLetBinding;

/// Especificação de um conjunto de dados com tamanhos alvo e expressão geradora
typedef struct QsDatasetSpec {
	char name[64]; ///< Nome único do dataset no plano
	size_t sizes[32]; ///< Lista de tamanhos `n` avaliados
	size_t num_sizes; ///< Quantidade de tamanhos válidos em `sizes`
	QsVecExpr *expr; ///< Expressão vetorial que produz os dados de entrada
} QsDatasetSpec;

/// Especificação de uma variante de Quicksort e suas opções de compilação JIT
typedef struct QsVariantSpec {
	char name[64]; ///< Nome único da variante no plano
	QsConfig cfg; ///< Parâmetros algorítmicos da variante
	QsJitOptions jit; ///< Opções de compilador e pragmas associadas
	char cflags_buf[256]; ///< Armazenamento próprio da string apontada por `jit.cflags`
	char cc_buf[64]; ///< Armazenamento próprio da string apontada por `jit.cc`
} QsVariantSpec;

/// Especificação de um experimento combinando datasets, variantes, métricas e saídas
typedef struct QsBenchmarkSpec {
	char name[64]; ///< Nome único do benchmark
	char dataset_names[32][64]; ///< Nomes dos datasets incluídos no experimento
	size_t num_datasets; ///< Quantidade de datasets em `dataset_names`
	char variant_names[32][64]; ///< Nomes das variantes incluídas no experimento
	size_t num_variants; ///< Quantidade de variantes em `variant_names`
	uint32_t metrics_mask; ///< Máscara `QsMetricFlags` das métricas habilitadas
	char output_csv[256]; ///< Caminho opcional do arquivo CSV de saída
	char output_latex[256]; ///< Caminho opcional da saída LaTeX
	char output_asm_dir[256]; ///< Diretório ou flag sentinela para emissão de assembly
	size_t repetitions; ///< Sobrescrita local de repetições, zero usa `host.repetitions`
	int cold_cache_override; ///< Sobrescrita de cache fria, menos um herda `host.cold_cache`
} QsBenchmarkSpec;

/// Plano completo de simulação produzido pelo analisador `.qs`
typedef struct QsSimPlan {
	QsHostConfig host; ///< Configurações globais do hospedeiro
	QsLetBinding bindings[64]; ///< Tabela de vinculações `let`
	size_t num_bindings; ///< Quantidade de entradas em `bindings`
	QsDatasetSpec datasets[64]; ///< Tabela de blocos `dataset`
	size_t num_datasets; ///< Quantidade de entradas em `datasets`
	QsVariantSpec variants[64]; ///< Tabela de blocos `variant`
	size_t num_variants; ///< Quantidade de entradas em `variants`
	QsBenchmarkSpec benchmarks[32]; ///< Tabela de blocos `benchmark`
	size_t num_benchmarks; ///< Quantidade de entradas em `benchmarks`
} QsSimPlan;

/**
 * Inicializa `plan` com valores padrão de hospedeiro e listas vazias
 *
 * @param plan Plano de simulação a inicializar
 */
void qs_sim_plan_init(QsSimPlan *restrict plan);
void qs_sim_plan_destroy(QsSimPlan *restrict plan);

/**
 * Analisa o arquivo DSL em `path` e preenche `plan`
 *
 * @param path Caminho do arquivo de simulação
 * @param plan Plano preenchido com blocos e expressões analisados
 * @return Zero em sucesso, valor diferente de zero em erro léxico, sintático ou de leitura
 */
[[nodiscard("check parse result")]]
int qs_parse_file(const char *restrict path, QsSimPlan *restrict plan);

/**
 * Analisa o texto DSL em `src` usando `virtual_filename` nos diagnósticos
 *
 * @param src Código fonte da simulação terminado em nulo
 * @param virtual_filename Nome exibido em mensagens de erro e aviso
 * @param plan Plano preenchido com os blocos analisados
 * @return Zero em sucesso, valor diferente de zero em erro
 */
[[nodiscard("check parse result")]]
int qs_parse_string(const char *restrict src, const char *restrict virtual_filename, QsSimPlan *restrict plan);

int qs_parse_last_warning_count(void);
void qs_parse_set_quiet(bool quiet);

/**
 * Avalia recursivamente a expressão vetorial `expr` para o tamanho alvo `target_n`
 *
 * @param expr Raiz da expressão algébrica de vetor
 * @param target_n Dimensão alvo para expressões relativas a `n`
 * @param plan Plano contendo as vinculações `let` referenciáveis
 * @param run_seed Semente base aplicada quando o nó não fixa semente própria
 * @return Vetor por valor cujo campo `data` deve ser liberado com `free`
 */
[[nodiscard("evaluated vector must be freed with qs_vec_free")]]
QsVec qs_vexpr_eval(const QsVecExpr *restrict expr, size_t target_n, const QsSimPlan *restrict plan, uint64_t run_seed);