// SPDX-License-Identifier: ISC

/**
 * @file vec.c
 * @brief Implementação dos vetores, geradores de distribuições e combinadores algébricos
 *
 * Gerencia a alocação, clonagem e verificação de `QsVec`, incluindo um hash aditivo
 * misturado via SplitMix64 que permanece invariante a permutações dos elementos.
 * Implementa geradores determinísticos para cargas aleatórias, ordenadas, reversas,
 * repetidas, constantes, tubo de órgão, dente de serra e adversária de McIlroy, além
 * de ordenação parcial contínua e operações de concatenação, intercalação, mistura e
 * fatiamento.
 */

#include "vec.h"

#include <errno.h>
#include <stdlib.h>
#include <string.h>

#include "util.h"

/**
 * Ordena `arr` internamente com Shellsort de passos Knuth para apoiar `qs_vec_partial_sort`
 *
 * @param arr Vetor de inteiros modificado no lugar
 * @param n Quantidade de elementos
 * @param order Direção da ordenação
 */
static void
internal_shell_sort(int *const restrict arr, const size_t n, const QsOrder order)
{
	if (arr == nullptr || n < 2)
		return;

	size_t gap = 1;
	while (gap < n / 3)
		gap = gap * 3 + 1;

	while (gap >= 1) {
		for (size_t i = gap; i < n; i++) {
			const int v = arr[i];
			size_t j = i;
			if (order == QS_ORDER_ASC) {
				while (j >= gap && arr[j - gap] > v) {
					arr[j] = arr[j - gap];
					j -= gap;
				}
			} else {
				while (j >= gap && arr[j - gap] < v) {
					arr[j] = arr[j - gap];
					j -= gap;
				}
			}
			arr[j] = v;
		}
		gap /= 3;
	}
}

QsVec *
qs_vec_create(const size_t len)
{
	QsVec *const restrict vec = calloc(1, sizeof(*vec));
	ERRNOCHECK(vec == nullptr, ENOMEM, err_out);

	const size_t alloc_cap = len > 0 ? len : 1;
	vec->data = calloc(alloc_cap, sizeof(*vec->data));
	ERRNOCHECK(vec->data == nullptr, ENOMEM, err_vec);

	vec->len = len;
	vec->cap = alloc_cap;
	vec->multiset_hash = qs_vec_multiset_hash(vec->data, vec->len);
	return vec;

err_vec:
	free(vec);
err_out:
	return nullptr;
}

void
qs_vec_destroy(QsVec *const restrict vec)
{
	if (vec == nullptr)
		return;
	free(vec->data);
	free(vec);
}

QsVec *
qs_vec_clone(const QsVec *const restrict src)
{
	if (src == nullptr) {
		errno = EINVAL;
		return nullptr;
	}

	QsVec *const restrict dst = qs_vec_create(src->len);
	if (dst == nullptr)
		return nullptr;

	if (src->len > 0)
		memcpy(dst->data, src->data, src->len * sizeof(*dst->data));
	dst->multiset_hash = src->multiset_hash;
	return dst;
}

bool
qs_vec_copy_data(int *const restrict dst, const size_t dst_len, const QsVec *const restrict src)
{
	if (dst == nullptr || src == nullptr || dst_len < src->len) {
		errno = EINVAL;
		return false;
	}
	if (src->len > 0)
		memcpy(dst, src->data, src->len * sizeof(*dst));
	return true;
}

uint64_t
qs_vec_multiset_hash(const int *const restrict arr, const size_t n)
{
	if (arr == nullptr || n == 0)
		return 0;

	// Combina soma e XOR com mistura SplitMix64 para detectar alterações de multiplicidade e ordem irrelevante
	uint64_t sum = 0;
	uint64_t xor_acc = 0;
	for (size_t i = 0; i < n; i++) {
		uint64_t state = (uint64_t)(uint32_t)arr[i];
		const uint64_t mix = qs_splitmix64_next(&state);
		sum += mix;
		xor_acc ^= (mix * 0xbf58476d1ce4e5b9ULL);
	}
	return sum ^ qs_rotl64(xor_acc, 1) ^ (uint64_t)n;
}

void
qs_vec_rehash(QsVec *const restrict vec)
{
	if (vec == nullptr)
		return;
	vec->multiset_hash = qs_vec_multiset_hash(vec->data, vec->len);
}

bool
qs_vec_is_sorted(const int *const restrict arr, const size_t n, const QsOrder order)
{
	if (arr == nullptr && n > 0)
		return false;
	if (n < 2)
		return true;

	if (order == QS_ORDER_ASC) {
		for (size_t i = 1; i < n; i++)
			if (arr[i - 1] > arr[i])
				return false;
	} else {
		for (size_t i = 1; i < n; i++)
			if (arr[i - 1] < arr[i])
				return false;
	}
	return true;
}

bool
qs_vec_verify(const int *const restrict sorted_arr, const size_t n, const QsOrder order, const uint64_t expected_hash)
{
	if (!qs_vec_is_sorted(sorted_arr, n, order))
		return false;
	return qs_vec_multiset_hash(sorted_arr, n) == expected_hash;
}

QsVec *
qs_vec_preset_random(const size_t n, const int min_val, const int max_val, const uint64_t seed)
{
	QsVec *const restrict vec = qs_vec_create(n);
	if (vec == nullptr)
		return nullptr;

	const int lo = max_val < min_val ? max_val : min_val;
	const int hi = max_val < min_val ? min_val : max_val;

	QsRng rng;
	qs_rng_seed(&rng, seed);
	int *const restrict data = vec->data;
	for (size_t i = 0; i < n; i++)
		data[i] = (int)qs_rng_range(&rng, (int64_t)lo, (int64_t)hi);
	qs_vec_rehash(vec);
	return vec;
}

QsVec *
qs_vec_preset_sorted(const size_t n, const QsOrder order, const int start, const int step)
{
	QsVec *const restrict vec = qs_vec_create(n);
	if (vec == nullptr)
		return nullptr;

	const int s = step == 0 ? 1 : step;
	int *const restrict data = vec->data;
	for (size_t i = 0; i < n; i++) {
		const size_t idx = (order == QS_ORDER_ASC) ? i : (n - 1 - i);
		data[i] = (int)((int64_t)start + (int64_t)idx * (int64_t)s);
	}
	qs_vec_rehash(vec);
	return vec;
}

QsVec *
qs_vec_preset_reverse(const size_t n)
{
	QsVec *const restrict vec = qs_vec_create(n);
	if (vec == nullptr)
		return nullptr;

	int *const restrict data = vec->data;
	for (size_t i = 0; i < n; i++)
		data[i] = (int)(n - i);
	qs_vec_rehash(vec);
	return vec;
}

QsVec *
qs_vec_preset_repeated(const size_t n, const size_t unique_values, const uint64_t seed)
{
	QsVec *const restrict vec = qs_vec_create(n);
	if (vec == nullptr)
		return nullptr;

	const size_t k = unique_values > 0 ? unique_values : 1;
	QsRng rng;
	qs_rng_seed(&rng, seed);
	int *const restrict data = vec->data;
	for (size_t i = 0; i < n; i++)
		data[i] = (int)qs_rng_bounded(&rng, (uint64_t)k) + 1;
	qs_vec_rehash(vec);
	return vec;
}

QsVec *
qs_vec_preset_constant(const size_t n, const int value)
{
	QsVec *const restrict vec = qs_vec_create(n);
	if (vec == nullptr)
		return nullptr;

	int *const restrict data = vec->data;
	for (size_t i = 0; i < n; i++)
		data[i] = value;
	qs_vec_rehash(vec);
	return vec;
}

QsVec *
qs_vec_preset_organ_pipe(const size_t n)
{
	QsVec *const restrict vec = qs_vec_create(n);
	if (vec == nullptr)
		return nullptr;

	int *const restrict data = vec->data;
	for (size_t i = 0; i < n; i++) {
		const size_t mirror = n - 1 - i;
		data[i] = (int)(i < mirror ? i : mirror);
	}
	qs_vec_rehash(vec);
	return vec;
}

QsVec *
qs_vec_preset_sawtooth(const size_t n, const size_t period, const QsOrder order)
{
	QsVec *const restrict vec = qs_vec_create(n);
	if (vec == nullptr)
		return nullptr;

	const size_t p = period > 0 ? period : 1;
	int *const restrict data = vec->data;
	for (size_t i = 0; i < n; i++) {
		const size_t r = i % p;
		data[i] = (int)(order == QS_ORDER_ASC ? r : (p - 1 - r));
	}
	qs_vec_rehash(vec);
	return vec;
}

QsVec *
qs_vec_preset_adversarial_med3(const size_t n)
{
	QsVec *const restrict vec = qs_vec_create(n);
	if (vec == nullptr)
		return nullptr;

	int *const restrict data = vec->data;
	// Constrói a permutação de trás para frente posicionando a segunda menor chave no meio a cada passo
	for (size_t i = 0; i < n; i++)
		data[i] = (int)(i + 1);
	if (n >= 3) {
		for (size_t i = n - 2; i > 0; i--) {
			const size_t prev = i - 1;
			const size_t mid = prev + (n - 1 - prev) / 2;
			const int tmp = data[i];
			data[i] = data[mid];
			data[mid] = tmp;
		}
	}
	qs_vec_rehash(vec);
	return vec;
}

bool
qs_vec_partial_sort(QsVec *const restrict vec, const double factor, const QsOrder order, const uint64_t seed)
{
	if (vec == nullptr) {
		errno = EINVAL;
		return false;
	}
	if (vec->len < 2)
		return true;

	int *const restrict data = vec->data;
	const size_t len = vec->len;
	internal_shell_sort(data, len, order);
	if (factor >= 1.0)
		return true;

	QsRng rng;
	qs_rng_seed(&rng, seed);

	// Fator zero ou menor embaralha completamente via Fisher-Yates
	if (factor <= 0.0) {
		for (size_t i = len - 1; i > 0; i--) {
			const size_t j = (size_t)qs_rng_bounded(&rng, (uint64_t)(i + 1));
			const int tmp = data[i];
			data[i] = data[j];
			data[j] = tmp;
		}
		return true;
	}

	// Perturba uma fração proporcional à desordem desejada mantendo o restante ordenado
	const double disorder = 1.0 - factor;
	const size_t raw_swaps = (size_t)(disorder * (double)(len / 2));
	const size_t swaps = (raw_swaps == 0 && disorder > 0.0) ? 1 : raw_swaps;
	for (size_t k = 0; k < swaps; k++) {
		const size_t i = (size_t)qs_rng_bounded(&rng, (uint64_t)len);
		const size_t j = (size_t)qs_rng_bounded(&rng, (uint64_t)len);
		const int tmp = data[i];
		data[i] = data[j];
		data[j] = tmp;
	}
	return true;
}

void
qs_vec_reverse_in_place(QsVec *const restrict vec)
{
	if (vec == nullptr || vec->len < 2)
		return;

	int *const restrict data = vec->data;
	const size_t len = vec->len;
	for (size_t i = 0; i < len / 2; i++) {
		const size_t j = len - 1 - i;
		const int tmp = data[i];
		data[i] = data[j];
		data[j] = tmp;
	}
}

QsVec *
qs_vec_reversed(const QsVec *const restrict src)
{
	QsVec *const restrict dst = qs_vec_clone(src);
	if (dst == nullptr)
		return nullptr;
	qs_vec_reverse_in_place(dst);
	return dst;
}

QsVec *
qs_vec_concat(const QsVec *const a, const QsVec *const b)
{
	if (a == nullptr || b == nullptr) {
		errno = EINVAL;
		return nullptr;
	}

	QsVec *const restrict dst = qs_vec_create(a->len + b->len);
	if (dst == nullptr)
		return nullptr;

	if (a->len > 0)
		memcpy(dst->data, a->data, a->len * sizeof(*dst->data));
	if (b->len > 0)
		memcpy(dst->data + a->len, b->data, b->len * sizeof(*dst->data));
	qs_vec_rehash(dst);
	return dst;
}

QsVec *
qs_vec_interleave(const QsVec *const a, const QsVec *const b)
{
	if (a == nullptr || b == nullptr) {
		errno = EINVAL;
		return nullptr;
	}

	QsVec *const restrict dst = qs_vec_create(a->len + b->len);
	if (dst == nullptr)
		return nullptr;

	int *const restrict dst_data = dst->data;
	const int *const a_data = a->data;
	const int *const b_data = b->data;
	const size_t a_len = a->len;
	const size_t b_len = b->len;
	size_t ia = 0;
	size_t ib = 0;
	size_t out = 0;
	while (ia < a_len && ib < b_len) {
		dst_data[out++] = a_data[ia++];
		dst_data[out++] = b_data[ib++];
	}
	while (ia < a_len)
		dst_data[out++] = a_data[ia++];
	while (ib < b_len)
		dst_data[out++] = b_data[ib++];
	qs_vec_rehash(dst);
	return dst;
}

QsVec *
qs_vec_blend(const QsVec *const a, const QsVec *const b, const double ratio_a, const uint64_t seed)
{
	if (a == nullptr || b == nullptr) {
		errno = EINVAL;
		return nullptr;
	}

	QsVec *const restrict dst = qs_vec_create(a->len + b->len);
	if (dst == nullptr)
		return nullptr;

	const double p = ratio_a < 0.0 ? 0.0 : (ratio_a > 1.0 ? 1.0 : ratio_a);

	QsRng rng;
	qs_rng_seed(&rng, seed);

	int *const restrict dst_data = dst->data;
	const int *const a_data = a->data;
	const int *const b_data = b->data;
	const size_t a_len = a->len;
	const size_t b_len = b->len;
	size_t ia = 0;
	size_t ib = 0;
	size_t out = 0;
	while (ia < a_len && ib < b_len)
		if (qs_rng_uniform01(&rng) < p)
			dst_data[out++] = a_data[ia++];
		else
			dst_data[out++] = b_data[ib++];
	while (ia < a_len)
		dst_data[out++] = a_data[ia++];
	while (ib < b_len)
		dst_data[out++] = b_data[ib++];
	qs_vec_rehash(dst);
	return dst;
}

QsVec *
qs_vec_slice(const QsVec *const restrict src, const size_t start, const size_t end)
{
	if (src == nullptr) {
		errno = EINVAL;
		return nullptr;
	}

	const size_t s = start > src->len ? src->len : start;
	const size_t clamped_e = end > src->len ? src->len : end;
	const size_t e = clamped_e < s ? s : clamped_e;

	const size_t slice_len = e - s;
	QsVec *const restrict dst = qs_vec_create(slice_len);
	if (dst == nullptr)
		return nullptr;

	if (slice_len > 0)
		memcpy(dst->data, src->data + s, slice_len * sizeof(*dst->data));
	qs_vec_rehash(dst);
	return dst;
}