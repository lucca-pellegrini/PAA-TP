// SPDX-License-Identifier: ISC

/**
 * @file util.h
 * @brief Macros de controle de erro, gerador xoshiro256, hash FNV-1a e relógio monotônico
 *
 * Reúne utilitários inline sem dependências internas usados em toda a base C23.
 * Inclui a macro `ERRNOCHECK` para limpeza estruturada com `goto`, o gerador
 * determinístico `QsRng` inicializado por SplitMix64, funções de hash FNV-1a de
 * 64 bits e leitura de tempo em nanossegundos via `CLOCK_MONOTONIC`.
 */

#pragma once

#include <errno.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

/// Define `errno` como `val` e salta para `label` quando `cond` ocorre
#define ERRNOCHECK(cond, val, label) \
	do {                         \
		if (cond) {          \
			errno = val; \
			goto label;  \
		}                    \
	} while (0)

/// Estado interno do gerador pseudoaleatório xoshiro256**
typedef struct {
	uint64_t s[4]; ///< Quatro palavras de 64 bits do estado do gerador
} QsRng;

static inline uint64_t
qs_rotl64(const uint64_t x, const int k)
{
	return (x << k) | (x >> (64 - k));
}

/**
 * Avança o gerador SplitMix64 usado para expandir sementes de 64 bits
 *
 * @param state Ponteiro para o estado interno atualizado a cada chamada
 * @return Próximo valor pseudoaleatório de 64 bits
 */
static inline uint64_t
qs_splitmix64_next(uint64_t *const restrict state)
{
	uint64_t z = (*state += 0x9e3779b97f4a7c15ULL);
	z = (z ^ (z >> 30)) * 0xbf58476d1ce4e5b9ULL;
	z = (z ^ (z >> 27)) * 0x94d049bb133111ebULL;
	return z ^ (z >> 31);
}

/**
 * Inicializa o estado de `rng` a partir de `seed` via SplitMix64
 *
 * @param rng Gerador a inicializar
 * @param seed Semente determinística de 64 bits
 */
static inline void
qs_rng_seed(QsRng *const restrict rng, const uint64_t seed)
{
	uint64_t sm = seed;
	rng->s[0] = qs_splitmix64_next(&sm);
	rng->s[1] = qs_splitmix64_next(&sm);
	rng->s[2] = qs_splitmix64_next(&sm);
	rng->s[3] = qs_splitmix64_next(&sm);
}

/**
 * Gera o próximo inteiro sem sinal de 64 bits com xoshiro256**
 *
 * @param rng Gerador previamente inicializado
 * @return Valor pseudoaleatório de 64 bits
 */
static inline uint64_t
qs_rng_next_u64(QsRng *const restrict rng)
{
	const uint64_t result = qs_rotl64(rng->s[1] * 5ULL, 7) * 9ULL;
	const uint64_t t = rng->s[1] << 17;

	rng->s[2] ^= rng->s[0];
	rng->s[3] ^= rng->s[1];
	rng->s[1] ^= rng->s[2];
	rng->s[0] ^= rng->s[3];

	rng->s[2] ^= t;
	rng->s[3] = qs_rotl64(rng->s[3], 45);

	return result;
}

/**
 * Gera um inteiro uniforme menor que `bound` sem viés de módulo por rejeição
 *
 * @param rng Gerador previamente inicializado
 * @param bound Limite superior exclusivo
 * @return Valor uniforme menor que `bound`, ou zero quando `bound` vale zero ou um
 */
static inline uint64_t
qs_rng_bounded(QsRng *const restrict rng, const uint64_t bound)
{
	if (bound <= 1)
		return 0;
	const uint64_t threshold = (0ULL - bound) % bound;
	for (;;) {
		const uint64_t r = qs_rng_next_u64(rng);
		if (r >= threshold)
			return r % bound;
	}
}

/**
 * Gera um inteiro com sinal uniforme no intervalo fechado de `min_val` a `max_val`
 *
 * @param rng Gerador previamente inicializado
 * @param min_val Limite inferior inclusivo
 * @param max_val Limite superior inclusivo
 * @return Valor sorteado no intervalo, ou `min_val` quando `max_val` não excede `min_val`
 */
static inline int64_t
qs_rng_range(QsRng *const restrict rng, const int64_t min_val, const int64_t max_val)
{
	if (max_val <= min_val)
		return min_val;
	const uint64_t span = (uint64_t)max_val - (uint64_t)min_val;
	if (span == UINT64_MAX)
		return (int64_t)qs_rng_next_u64(rng);
	return (int64_t)((uint64_t)min_val + qs_rng_bounded(rng, span + 1ULL));
}

/**
 * Gera um ponto flutuante uniforme no intervalo semiaberto de zero a um
 *
 * @param rng Gerador previamente inicializado
 * @return Valor em precisão dupla com 53 bits de mantissa
 */
static inline double
qs_rng_uniform01(QsRng *const restrict rng)
{
	return (double)(qs_rng_next_u64(rng) >> 11) * 0x1.0p-53;
}

/// Valor base inicial do hash FNV-1a de 64 bits
constexpr uint64_t QS_FNV1A_OFFSET = 14695981039346656037ULL;
/// Fator primo multiplicador do hash FNV-1a de 64 bits
constexpr uint64_t QS_FNV1A_PRIME = 1099511628211ULL;

/**
 * Calcula ou continua um hash FNV-1a de 64 bits sobre `data`
 *
 * @param data Ponteiro para os bytes de entrada
 * @param len Quantidade de bytes a processar
 * @param basis Valor acumulado anterior, ou zero para iniciar do offset padrão
 * @return Hash FNV-1a resultante
 */
static inline uint64_t
qs_hash_bytes(const void *const restrict data, const size_t len, const uint64_t basis)
{
	const uint8_t *const restrict bytes = (const uint8_t *)data;
	uint64_t h = basis ? basis : QS_FNV1A_OFFSET;
	for (size_t i = 0; i < len; i++) {
		h ^= (uint64_t)bytes[i];
		h *= QS_FNV1A_PRIME;
	}
	return h;
}

/**
 * Calcula ou continua um hash FNV-1a de 64 bits sobre a string `s`
 *
 * @param s String terminada em nulo, podendo ser nula
 * @param basis Valor acumulado anterior, ou zero para iniciar do offset padrão
 * @return Hash FNV-1a resultante
 */
static inline uint64_t
qs_hash_str(const char *const restrict s, const uint64_t basis)
{
	if (s == nullptr)
		return basis ? basis : QS_FNV1A_OFFSET;
	return qs_hash_bytes(s, strlen(s), basis);
}

/**
 * Lê o relógio monotônico do sistema em nanossegundos
 *
 * @return Marca temporal monotônica em nanossegundos
 */
static inline uint64_t
qs_monotonic_ns(void)
{
	struct timespec ts = { 0 };
	clock_gettime(CLOCK_MONOTONIC, &ts);
	return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
}