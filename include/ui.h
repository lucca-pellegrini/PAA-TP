// SPDX-License-Identifier: ISC

/**
 * @file ui.h
 * @brief Interface opaca de saída com carregamento dinâmico de OpenTUI e fallback para `pbar`
 *
 * Define `QsUiTelemetry`, os tipos de backend e as assinaturas de símbolos ABI
 * esperados de `libqs_tui.so`. Abstrai a camada de apresentação para que o motor de
 * benchmarks reporte progresso, métricas da PMU e logs sem acoplamento ao terminal.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/// Instantâneo de progresso e telemetria enviado aos backends de interface
typedef struct {
	const char *benchmark_name; ///< Nome do bloco `benchmark` em execução
	const char *dataset_name; ///< Nome do conjunto de dados atual
	const char *variant_name; ///< Nome da variante de ordenação atual
	size_t current_step; ///< Passo global concluído
	size_t total_steps; ///< Total global de passos planejados
	size_t current_rep; ///< Índice da repetição em andamento
	size_t total_reps; ///< Total de repetições configuradas para o experimento
	size_t array_size; ///< Comprimento `n` do vetor ordenado na etapa
	uint32_t active_threads; ///< Quantidade de threads ativas na variante
	int pinned_cpu; ///< Núcleo lógico fixado, negativo quando não fixado
	double last_time_ns; ///< Duração da última execução limpa em nanossegundos
	uint64_t comparisons; ///< Comparações medidas na última execução instrumentada
	uint64_t swaps; ///< Trocas medidas na última execução instrumentada
	uint64_t cycles; ///< Ciclos de CPU coletados pela PMU
	uint64_t instructions; ///< Instruções retiradas coletadas pela PMU
	uint64_t branch_misses; ///< Desvios mal previstos coletados pela PMU
	uint64_t l1d_misses; ///< Faltas de cache L1d coletadas pela PMU
	uint64_t llc_misses; ///< Faltas de cache LLC coletadas pela PMU
} QsUiTelemetry;

/// Registro consolidado de uma configuração concluída para o resumo final (`--summary`)
typedef struct {
	char benchmark[64]; ///< Nome do bloco `benchmark`
	char dataset[64]; ///< Nome do conjunto de dados
	char variant[64]; ///< Nome da variante executada
	char partition[24]; ///< Esquema de particionamento (`hoare`, `lomuto`, `three_way`, `pdq`)
	char pivot[24]; ///< Estratégia de pivô (`first`, `middle`, `median3`, `ninther`, ...)
	char small_sort[24]; ///< Algoritmo auxiliar de base (`none`, `insertion`, `shell`, ...)
	char execution[24]; ///< Modelo de execução (`recursive`, `tail_call`, `iterative`, `parallel`)
	size_t cutoff; ///< Limiar de hibridização `M`
	size_t threads; ///< Quantidade de threads utilizadas
	size_t n; ///< Comprimento do vetor ordenado
	size_t repetitions; ///< Repetições cronometradas
	bool sorted_ok; ///< Indica se todas as repetições passaram na verificação de ordenação
	bool depth_exceeded; ///< Indica disparo da salvaguarda de profundidade recursiva
	uint64_t max_depth; ///< Profundidade máxima observada
	uint64_t comparisons; ///< Média de comparações por execução
	uint64_t swaps; ///< Média de trocas/deslocamentos por execução
	uint64_t moves; ///< Média de movimentações por execução
	double mean_ns; ///< Tempo médio em nanossegundos
	double stddev_ns; ///< Desvio padrão amostral em nanossegundos
	double min_ns; ///< Tempo mínimo em nanossegundos
	double max_ns; ///< Tempo máximo em nanossegundos
	double mean_cycles; ///< Ciclos médios de CPU (PMU)
	double mean_instructions; ///< Instruções médias retiradas (PMU)
	double ipc; ///< Instruções por ciclo médias
	double mean_branches; ///< Desvios médios executados (PMU)
	double mean_branch_misses; ///< Falhas médias de predição de desvios (PMU)
	double branch_miss_pct; ///< Taxa percentual média de falhas de desvio
	double mean_l1d_misses; ///< Faltas médias na cache L1d (PMU)
	double mean_llc_misses; ///< Faltas médias na cache LLC (PMU)
	uint64_t jit_hash; ///< Chave FNV-1a do módulo JIT/estático utilizado
} QsUiSummaryRow;

/// Backend ativo da interface de acompanhamento
typedef enum {
	QS_UI_BACKEND_TUI, ///< Painel interativo carregado de `libqs_tui.so`
	QS_UI_BACKEND_PBAR, ///< Barra de progresso Unicode nativa em `stderr`
	QS_UI_BACKEND_HEADLESS, ///< Modo silencioso sem saída interativa
} QsUiBackend;

/// Assinatura do símbolo de inicialização exportado por `libqs_tui.so`
typedef void *(*init_fn)(size_t total_steps);
/// Assinatura do símbolo de atualização de telemetria exportado por `libqs_tui.so`
typedef void (*update_fn)(void *ctx, const QsUiTelemetry *telemetry);
/// Assinatura do símbolo de registro de log exportado por `libqs_tui.so`
typedef void (*log_fn)(void *ctx, const char *msg);
/// Assinatura do símbolo de finalização exportado por `libqs_tui.so`
typedef void (*finish_fn)(void *ctx, const char *summary);
/// Assinatura do símbolo de destruição exportado por `libqs_tui.so`
typedef void (*destroy_fn)(void *ctx);
/// Assinatura opcional do explorador interativo de resumo exportado por `libqs_tui.so`
typedef bool (*summary_fn)(void *ctx, const QsUiSummaryRow *rows, size_t count);

/// Manipulador opaco da interface de acompanhamento
typedef struct QsUi QsUi;

/**
 * Cria a interface de acompanhamento tentando carregar `so_path` quando `prefer_tui` está ativo
 *
 * @param total_steps Total previsto de passos de execução
 * @param prefer_tui Solicita o carregamento da biblioteca OpenTUI em TTY
 * @param so_path Caminho opcional da biblioteca compartilhada, ou nulo para busca padrão
 * @return Ponteiro opaco para a interface criada, ou nulo em falha de alocação
 */
[[nodiscard("Using UI requires holding its opaque handle")]]
QsUi *qs_ui_create(size_t total_steps, bool prefer_tui, const char *restrict so_path);

void qs_ui_update(QsUi *restrict ui, const QsUiTelemetry *restrict telemetry);
void qs_ui_log(QsUi *restrict ui, const char *restrict fmt, ...) __attribute__((format(printf, 2, 3)));
void qs_ui_finish(QsUi *restrict ui, const char *restrict summary);
bool qs_ui_show_summary(QsUi *restrict ui, const QsUiSummaryRow *restrict rows, size_t count);
void qs_ui_destroy(QsUi *restrict ui);

[[nodiscard]]
bool qs_ui_is_tui(const QsUi *restrict ui);