// SPDX-License-Identifier: ISC

/**
 * @file jit.h
 * @brief Compilação dinâmica sob demanda do kernel e cache de bibliotecas carregadas
 *
 * Declara `QsJitOptions`, `QsJitModule` e o cache opaco `QsJitCache` usados para
 * selecionar entre os símbolos estáticos `qs_run_clean` e `qs_run_counted` ou
 * bibliotecas compartilhadas compiladas em tempo de execução. Variantes com flags
 * de compilação ou pragmas de laço personalizados são identificadas por hash e
 * reutilizadas entre execuções sem recompilação redundante.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "quicksort.h"

/// Parâmetros de compilador, flags e pragmas de laço para compilação JIT
typedef struct QsJitOptions {
	const char *cc; ///< Compilador C invocado na recompilação sob demanda
	const char *cflags; ///< Flags adicionais repassadas ao compilador
	unsigned int pragma_unroll_count; ///< Fator de desenrolamento de laço, zero para padrão
	bool pragma_no_unroll; ///< Desabilita desenrolamento automático de laços
	bool pragma_vectorize; ///< Solicita vetorização explícita nos laços do kernel
	bool pragma_no_vectorize; ///< Desabilita vetorização automática nos laços do kernel
	bool emit_asm; ///< Emite listagem assembly `.s` ao lado da biblioteca `.so`
	bool force_recompile; ///< Ignora artefatos existentes em disco e recompila
} QsJitOptions;

/// Descritor de um módulo carregado via `dlopen` ou caminho estático
typedef struct QsJitModule {
	void *dl_handle; ///< Manipulador `dlopen`, nulo no caminho estático
	QsKernelFn run_clean; ///< Ponteiro para a versão sem contadores `qs_run_clean`
	QsKernelFn run_counted; ///< Ponteiro para a versão instrumentada `qs_run_counted`
	uint64_t key_hash; ///< Hash FNV-1a das opções de compilação do módulo
	char so_path[256]; ///< Caminho da biblioteca compartilhada gerada
	char asm_path[256]; ///< Caminho da listagem assembly gerada, vazio se omitida
	bool is_static_fastpath; ///< Verdadeiro quando aponta para os símbolos embutidos
} QsJitModule;

/// Contexto opaco do cache de módulos JIT
typedef struct QsJitCache QsJitCache;

/**
 * Retorna as opções padrão de compilação para o caminho estático
 *
 * @return Estrutura `QsJitOptions` com `clang` e `-O3 -march=native`
 */
[[nodiscard]] QsJitOptions qs_jit_options_default(void);

/**
 * Cria o cache de módulos JIT armazenando artefatos em `build_dir`
 *
 * @param build_dir Diretório de saída para bibliotecas e listagens, ou nulo para o padrão
 * @return Ponteiro para o cache criado, ou nulo em falha
 */
[[nodiscard]] QsJitCache *qs_jit_cache_create(const char *restrict build_dir);
void qs_jit_cache_destroy(QsJitCache *restrict cache);

/**
 * Obtém o módulo compilado para `opts`, usando caminho estático, cache ou recompilação
 *
 * @param cache Cache de módulos previamente criado
 * @param opts Opções de compilador e pragmas, ou nulo para o caminho estático
 * @return Ponteiro imutável para o módulo carregado, ou nulo em falha
 */
[[nodiscard]] const QsJitModule *qs_jit_acquire(QsJitCache *restrict cache, const QsJitOptions *restrict opts);