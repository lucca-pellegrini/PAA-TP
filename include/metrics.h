// SPDX-License-Identifier: ISC

/**
 * @file metrics.h
 * @brief Medição monotônica, contadores de desempenho da PMU e expurgo de cache LLC
 *
 * Expõe `QsPerfSnapshot` e o contexto opaco `QsMetricsCtx` para instrumentar
 * execuções do kernel com tempo de relógio monotônico e eventos de hardware do
 * Linux via `perf_event_open`. Também disponibiliza o expurgo controlado de cache
 * sobre um buffer dimensionado pelo tamanho da L3 para medições a frio.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/// Amostra consolidada de tempo monotônico e contadores de hardware da PMU
typedef struct QsPerfSnapshot {
	uint64_t monotonic_ns; ///< Tempo decorrido em nanossegundos no relógio monotônico
	uint64_t cpu_cycles; ///< Ciclos de relógio de CPU medidos no espaço de usuário
	uint64_t instructions; ///< Instruções retiradas no espaço de usuário
	uint64_t branch_instructions; ///< Instruções de desvio executadas
	uint64_t branch_misses; ///< Desvios mal previstos pelo preditor da CPU
	uint64_t l1d_misses; ///< Faltas de leitura na cache de dados L1
	uint64_t llc_misses; ///< Faltas de leitura na cache de último nível
	bool pmu_available; ///< Verdadeiro quando ao menos um contador da PMU abriu com sucesso
} QsPerfSnapshot;

/// Contexto opaco de telemetria e expurgo de cache
typedef struct QsMetricsCtx QsMetricsCtx;

/**
 * Cria o contexto de telemetria com buffer de expurgo dimensionado para o dobro de `llc_bytes`
 *
 * @param enable_pmu Habilita a abertura dos descritores `perf_event_open` quando verdadeiro
 * @param llc_bytes Tamanho detectado da cache L3 em bytes
 * @return Ponteiro para o contexto criado, ou nulo em falha de alocação
 */
[[nodiscard]] QsMetricsCtx *qs_metrics_create(bool enable_pmu, size_t llc_bytes);
void qs_metrics_destroy(QsMetricsCtx *restrict ctx);

/**
 * Sobrescreve o buffer de expurgo de `ctx` para evictar linhas da hierarquia de cache
 *
 * @param ctx Contexto de métricas com buffer alocado
 */
void qs_metrics_thrash_cache(QsMetricsCtx *restrict ctx);

/**
 * Reinicia os contadores da PMU e registra o instante inicial em `ctx`
 *
 * @param ctx Contexto de métricas ativo
 */
void qs_metrics_begin(QsMetricsCtx *restrict ctx);

/**
 * Encerra a medição ativa em `ctx` e consolida os contadores coletados
 *
 * @param ctx Contexto de métricas ativo
 * @return Instantâneo contendo tempo monotônico e eventos de hardware
 */
[[nodiscard]] QsPerfSnapshot qs_metrics_end(QsMetricsCtx *restrict ctx);
[[nodiscard]] bool qs_metrics_pmu_supported(const QsMetricsCtx *restrict ctx);