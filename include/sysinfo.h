// SPDX-License-Identifier: ISC

/**
 * @file sysinfo.h
 * @brief Detecção da topologia de processador, caches, memória e exportação do host
 *
 * Declara `QsCacheLevel` e `QsHostInfo` para representar o hardware e o ambiente de
 * compilação da máquina onde os experimentos rodam. Expõe funções de coleta em
 * tempo de execução, impressão resumida e exportação direta para CSV e tabela LaTeX.
 */

#pragma once

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

/// Metadados de um nível individual da hierarquia de cache
typedef struct {
	uint32_t level; ///< Nível numérico da cache, de um a três
	char type[16]; ///< Tipo reportado pelo sysfs, como Data, Instruction ou Unified
	size_t size_bytes; ///< Capacidade do nível de cache em bytes
	uint32_t line_size; ///< Tamanho da linha de cache em bytes
	uint32_t ways; ///< Associatividade em vias
} QsCacheLevel;

/// Inventário de processador, caches, memória, kernel e compilador do hospedeiro
typedef struct {
	char cpu_model[128]; ///< Nome do modelo do processador lido de `/proc/cpuinfo`
	char kernel_release[64]; ///< Versão do kernel Linux obtida via `uname`
	char compiler_version[128]; ///< Versão do compilador embutida na compilação
	uint32_t logical_cpus; ///< Quantidade de CPUs lógicas online
	uint32_t physical_cores; ///< Quantidade de núcleos físicos detectados
	size_t total_ram_bytes; ///< Memória RAM total do sistema em bytes
	int perf_event_paranoid; ///< Valor lido de `/proc/sys/kernel/perf_event_paranoid`
	size_t l1d_bytes; ///< Capacidade da cache de dados L1 em bytes
	size_t l1i_bytes; ///< Capacidade da cache de instruções L1 em bytes
	size_t l2_bytes; ///< Capacidade da cache L2 em bytes
	size_t l3_bytes; ///< Capacidade da cache L3 compartilhada em bytes
	uint32_t cache_line_bytes; ///< Comprimento da linha de cache coerente em bytes
	QsCacheLevel caches[8]; ///< Lista detalhada dos níveis de cache enumerados
	size_t num_caches; ///< Quantidade de entradas válidas em `caches`
} QsHostInfo;

/**
 * Coleta modelo de CPU, hierarquia de caches, memória e kernel em `out`
 *
 * @param out Estrutura preenchida com os dados detectados do hospedeiro
 * @return Zero em sucesso, menos um em erro de parâmetro
 */
[[nodiscard]] int qs_sysinfo_detect(QsHostInfo *restrict out);
void qs_sysinfo_print(const QsHostInfo *restrict info, FILE *restrict stream);

/**
 * Grava os metadados do hospedeiro `info` em formato CSV em `path`
 *
 * @param info Dados do hospedeiro
 * @param path Caminho do arquivo CSV de destino
 * @return Zero em sucesso, menos um em erro de abertura ou parâmetro
 */
[[nodiscard]] int qs_sysinfo_write_csv(const QsHostInfo *restrict info, const char *restrict path);

/**
 * Grava a tabela LaTeX do hospedeiro `info` em `path`
 *
 * @param info Dados do hospedeiro
 * @param path Caminho do arquivo TeX de destino
 * @return Zero em sucesso, menos um em erro de abertura ou parâmetro
 */
[[nodiscard]] int qs_sysinfo_write_latex(const QsHostInfo *restrict info, const char *restrict path);