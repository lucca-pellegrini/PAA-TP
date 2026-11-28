// SPDX-License-Identifier: ISC

/**
 * @file vec.h
 * @brief Vetores de inteiros, geradores de cargas, operadores algébricos e verificação
 *
 * Declara `QsOrder`, `QsVec` e todas as primitivas de construção e validação de
 * entradas experimentais. Abrange distribuições clássicas e adversárias, ordenação
 * parcial contínua, combinadores algébricos e verificação de integridade baseada em
 * hash invariante a permutações.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/// Direção de ordenação crescente ou decrescente
typedef enum QsOrder {
	QS_ORDER_ASC = 0, ///< Ordenação crescente
	QS_ORDER_DESC = 1, ///< Ordenação decrescente
} QsOrder;

/// Vetor dinâmico de inteiros acompanhado de hash de multiconjunto
typedef struct QsVec {
	int *data; ///< Ponteiro para os elementos alocados
	size_t len; ///< Quantidade atual de elementos
	size_t cap; ///< Capacidade alocada em elementos
	uint64_t multiset_hash; ///< Soma de verificação invariante a permutações
} QsVec;

/**
 * Aloca um vetor zerado com `len` elementos
 *
 * @param len Quantidade de elementos do vetor
 * @return Ponteiro para o novo vetor, ou nulo em falha de alocação
 */
[[nodiscard]] QsVec *qs_vec_create(size_t len);
void qs_vec_destroy(QsVec *restrict vec);

/**
 * Clona os dados e o hash de multiconjunto de `src`
 *
 * @param src Vetor de origem
 * @return Novo vetor independente, ou nulo em erro
 */
[[nodiscard]] QsVec *qs_vec_clone(const QsVec *restrict src);

/**
 * Copia os elementos de `src` para o buffer `dst`
 *
 * @param dst Buffer de destino com ao menos `dst_len` posições
 * @param dst_len Capacidade do buffer `dst`
 * @param src Vetor de origem
 * @return Verdadeiro quando `dst` comporta `src`, falso caso contrário
 */
bool qs_vec_copy_data(int *restrict dst, size_t dst_len, const QsVec *restrict src);

/**
 * Calcula o hash invariante a permutações dos elementos de `arr`
 *
 * @param arr Ponteiro para os elementos
 * @param n Quantidade de elementos
 * @return Soma de verificação de 64 bits do multiconjunto
 */
[[nodiscard]] uint64_t qs_vec_multiset_hash(const int *restrict arr, size_t n);
void qs_vec_rehash(QsVec *restrict vec);

/**
 * Verifica se `arr` respeita a ordenação definida por `order`
 *
 * @param arr Vetor de inteiros
 * @param n Quantidade de elementos
 * @param order Direção esperada da ordenação
 * @return Verdadeiro se estiver ordenado, falso caso contrário
 */
[[nodiscard]] bool qs_vec_is_sorted(const int *restrict arr, size_t n, QsOrder order);

/**
 * Valida ordenação e preservação do multiconjunto contra `expected_hash`
 *
 * @param sorted_arr Vetor após a ordenação
 * @param n Quantidade de elementos
 * @param order Direção esperada da ordenação
 * @param expected_hash Hash de multiconjunto calculado antes da ordenação
 * @return Verdadeiro quando ordem e elementos coincidem
 */
[[nodiscard]] bool qs_vec_verify(const int *restrict sorted_arr, size_t n, QsOrder order, uint64_t expected_hash);

[[nodiscard]] QsVec *qs_vec_preset_random(size_t n, int min_val, int max_val, uint64_t seed);
[[nodiscard]] QsVec *qs_vec_preset_sorted(size_t n, QsOrder order, int start, int step);
[[nodiscard]] QsVec *qs_vec_preset_reverse(size_t n);
[[nodiscard]] QsVec *qs_vec_preset_repeated(size_t n, size_t unique_values, uint64_t seed);
[[nodiscard]] QsVec *qs_vec_preset_constant(size_t n, int value);
[[nodiscard]] QsVec *qs_vec_preset_organ_pipe(size_t n);
[[nodiscard]] QsVec *qs_vec_preset_sawtooth(size_t n, size_t period, QsOrder order);

/**
 * Gera a permutação adversária de McIlroy contra mediana de três
 *
 * @param n Quantidade de elementos
 * @return Novo vetor adversário, ou nulo em erro
 */
[[nodiscard]] QsVec *qs_vec_preset_adversarial_med3(size_t n);

/**
 * Aplica ordenação parcial em `vec` conforme o fator `factor` de zero a um
 *
 * @param vec Vetor modificado no lugar
 * @param factor Fração de elementos mantida ordenada, limitada entre zero e um
 * @param order Direção da ordenação base
 * @param seed Semente do embaralhamento residual
 * @return Verdadeiro em sucesso, falso quando `vec` é nulo
 */
bool qs_vec_partial_sort(QsVec *restrict vec, double factor, QsOrder order, uint64_t seed);
void qs_vec_reverse_in_place(QsVec *restrict vec);
[[nodiscard]] QsVec *qs_vec_reversed(const QsVec *restrict src);
[[nodiscard]] QsVec *qs_vec_concat(const QsVec *a, const QsVec *b);
[[nodiscard]] QsVec *qs_vec_interleave(const QsVec *a, const QsVec *b);

/**
 * Intercala estocasticamente `a` e `b` escolhendo de `a` com probabilidade `ratio_a`
 *
 * @param a Primeiro vetor de entrada
 * @param b Segundo vetor de entrada
 * @param ratio_a Probabilidade de consumir o próximo elemento de `a`
 * @param seed Semente determinística da seleção
 * @return Novo vetor com o comprimento somado de `a` e `b`, ou nulo em erro
 */
[[nodiscard]] QsVec *qs_vec_blend(const QsVec *a, const QsVec *b, double ratio_a, uint64_t seed);

/**
 * Extrai a fatia semiaberta de `start` até `end` em `src`
 *
 * @param src Vetor de origem
 * @param start Índice inicial inclusivo
 * @param end Índice final exclusivo, ajustado ao limite de `src`
 * @return Novo vetor contendo a fatia, ou nulo em erro
 */
[[nodiscard]] QsVec *qs_vec_slice(const QsVec *restrict src, size_t start, size_t end);