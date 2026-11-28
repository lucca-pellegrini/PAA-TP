// SPDX-License-Identifier: ISC

/**
 * @file quicksort_kernel.c
 * @brief Núcleo de ordenação em duas passagens compilado estaticamente e sob demanda via JIT
 *
 * Implementa as estratégias de pivô, os esquemas de particionamento Hoare, Lomuto,
 * três vias de Bentley e McIlroy e PDQSort, além dos algoritmos auxiliares para
 * subvetores pequenos e os modos recursivo, eliminação de cauda, iterativo em heap e
 * paralelo via `QsThreadPool`. Todas as rotinas recebem `count_ops` como constante de
 * compilação para que `qs_run_clean` elimine integralmente o custo dos contadores
 * enquanto `qs_run_counted` registra comparações, trocas e movimentações.
 */

#include "quicksort.h"

#include <errno.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>

#include "util.h"

#if defined(QS_PRAGMA_UNROLL_COUNT) && (QS_PRAGMA_UNROLL_COUNT > 1)
#	define QS_STR_HELPER(x) #x
#	define QS_STR(x) QS_STR_HELPER(x)
#	define QS_PRAGMA_UNROLL_PART _Pragma(QS_STR(clang loop unroll_count(QS_PRAGMA_UNROLL_COUNT)))
#elif defined(QS_PRAGMA_UNROLL_FULL)
#	define QS_PRAGMA_UNROLL_PART _Pragma("clang loop unroll_count(4)")
#elif defined(QS_PRAGMA_NO_UNROLL)
#	define QS_PRAGMA_UNROLL_PART _Pragma("clang loop unroll(disable)")
#else
#	define QS_PRAGMA_UNROLL_PART
#endif

#if defined(QS_PRAGMA_VECTORIZE)
#	define QS_PRAGMA_VEC_PART _Pragma("clang loop vectorize(enable)")
#elif defined(QS_PRAGMA_NO_VECTORIZE)
#	define QS_PRAGMA_VEC_PART _Pragma("clang loop vectorize(disable)")
#else
#	define QS_PRAGMA_VEC_PART
#endif

#define QS_LOOP_PRAGMA QS_PRAGMA_UNROLL_PART QS_PRAGMA_VEC_PART

/// Limite máximo de tarefas paralelas pré-alocadas em `QsParallelShared`
constexpr size_t QS_MAX_PARALLEL_TASKS = 256;
/// Profundidade máxima na qual subpartições são despachadas ao pool de threads
constexpr size_t QS_MAX_PARALLEL_DEPTH = 6;
/// Tamanho mínimo padrão de subpartição para despacho paralelo
constexpr size_t QS_DEFAULT_PARALLEL_THRESHOLD = 2048;
/// Capacidade inicial da pilha explícita no modo iterativo
constexpr size_t QS_ITER_STACK_INIT_CAP = 128;

/// Limites das subpartições esquerda e direita retornados por um particionamento
typedef struct {
	size_t l1; ///< Índice inicial inclusivo da subpartição esquerda
	size_t h1; ///< Índice final inclusivo da subpartição esquerda
	bool has_left; ///< Indica se a subpartição esquerda possui ao menos dois elementos
	size_t l2; ///< Índice inicial inclusivo da subpartição direita
	size_t h2; ///< Índice final inclusivo da subpartição direita
	bool has_right; ///< Indica se a subpartição direita possui ao menos dois elementos
} QsPartResult;

/// Quadro armazenado na pilha explícita do modo iterativo
typedef struct {
	size_t low; ///< Índice inicial inclusivo do subintervalo
	size_t high; ///< Índice final inclusivo do subintervalo
	size_t depth; ///< Profundidade lógica acumulada do subintervalo
	bool leftmost; ///< Indica ausência de elemento anterior ao intervalo no vetor
} QsStackFrame;

struct QsParallelShared;

/// Descritor de uma tarefa submetida ao pool de threads com PRNG e estatísticas locais
typedef struct {
	struct QsParallelShared *shared; ///< Estado imutável e fila de tarefas compartilhados
	int *arr; ///< Ponteiro base do vetor em ordenação
	size_t low; ///< Índice inicial inclusivo atribuído à tarefa
	size_t high; ///< Índice final inclusivo atribuído à tarefa
	size_t depth; ///< Profundidade atual de particionamento
	bool leftmost; ///< Indica se o subintervalo inicia na fronteira esquerda do vetor
	QsRng rng; ///< Gerador independente derivado para evitar contenção entre threads
	QsRunStats stats; ///< Contadores acumulados localmente e agregados após a barreira
} QsParallelTask;

/// Estado compartilhado entre tarefas paralelas de uma mesma execução do kernel
typedef struct QsParallelShared {
	const QsConfig *cfg; ///< Configuração da variante executada
	size_t introsort_limit; ///< Profundidade máxima antes de acionar Heapsort
	size_t bad_allowed; ///< Orçamento de partições desbalanceadas para PDQSort
	size_t parallel_threshold; ///< Limiar mínimo de elementos para despachar nova tarefa
	bool count_ops; ///< Controla se as tarefas executam o caminho instrumentado
	atomic_size_t task_count; ///< Próximo slot livre no vetor pré-alocado `tasks`
	QsParallelTask tasks[QS_MAX_PARALLEL_TASKS]; ///< Armazenamento fixo dos descritores de tarefa
} QsParallelShared;

static inline size_t
qs_floor_log2(size_t n)
{
	size_t log = 0;
	while (n > 1) {
		n >>= 1;
		log++;
	}
	return log;
}

[[gnu::always_inline]] static inline bool
qs_cmp_lt(const int a, const int b, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	if (count_ops)
		stats->comparisons++;
	return (order == QS_ORDER_ASC) ? (a < b) : (a > b);
}

[[gnu::always_inline]] static inline bool
qs_cmp_gt(const int a, const int b, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	if (count_ops)
		stats->comparisons++;
	return (order == QS_ORDER_ASC) ? (a > b) : (a < b);
}

[[gnu::always_inline]] static inline void
qs_swap(int *const a, int *const b, QsRunStats *const restrict stats, const bool count_ops)
{
	const int tmp = *a;
	*a = *b;
	*b = tmp;
	if (count_ops) {
		stats->swaps++;
		stats->moves += 3;
	}
}

[[gnu::always_inline]] static inline void
qs_move(int *const restrict dst, const int val, QsRunStats *const restrict stats, const bool count_ops)
{
	*dst = val;
	if (count_ops)
		stats->moves++;
}

/**
 * Ordena no lugar os três elementos nas posições `a`, `b` e `c` de `arr`
 *
 * @param arr Vetor de inteiros
 * @param a Primeiro índice
 * @param b Índice central que recebe a mediana
 * @param c Terceiro índice
 * @param order Direção da ordenação
 * @param stats Acumulador de estatísticas quando `count_ops` é verdadeiro
 * @param count_ops Habilita a contagem em tempo de compilação quando inlined
 */
[[gnu::always_inline]] static inline void
qs_sort3(int *const restrict arr, const size_t a, const size_t b, const size_t c, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	if (qs_cmp_lt(arr[b], arr[a], order, stats, count_ops))
		qs_swap(&arr[a], &arr[b], stats, count_ops);
	if (qs_cmp_lt(arr[c], arr[b], order, stats, count_ops)) {
		qs_swap(&arr[b], &arr[c], stats, count_ops);
		if (qs_cmp_lt(arr[b], arr[a], order, stats, count_ops))
			qs_swap(&arr[a], &arr[b], stats, count_ops);
	}
}

[[gnu::always_inline]] static inline void
qs_insertion_sort(int *const restrict arr, const size_t len, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	for (size_t i = 1; i < len; i++) {
		const int key = arr[i];
		size_t j = i;
		QS_LOOP_PRAGMA
		while (j > 0 && qs_cmp_gt(arr[j - 1], key, order, stats, count_ops)) {
			qs_move(&arr[j], arr[j - 1], stats, count_ops);
			if (count_ops)
				stats->swaps++;
			j--;
		}
		if (j != i) {
			qs_move(&arr[j], key, stats, count_ops);
			if (count_ops)
				stats->moves++;
		}
	}
}

/**
 * Ordena um subvetor pequeno por inserção binária com deslocamento contíguo vetorizável
 *
 * @param arr Início do subvetor
 * @param len Quantidade de elementos
 * @param order Direção da ordenação
 * @param stats Acumulador de estatísticas
 * @param count_ops Habilita instrumentação de contagens
 */
[[gnu::always_inline]] static inline void
qs_binary_insertion_sort(int *const restrict arr, const size_t len, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	for (size_t i = 1; i < len; i++) {
		const int key = arr[i];
		size_t lo = 0;
		size_t hi = i;
		while (lo < hi) {
			const size_t mid = lo + (hi - lo) / 2;
			if (qs_cmp_lt(key, arr[mid], order, stats, count_ops))
				hi = mid;
			else
				lo = mid + 1;
		}
		if (lo < i) {
			QS_LOOP_PRAGMA
			for (size_t j = i; j > lo; j--) {
				qs_move(&arr[j], arr[j - 1], stats, count_ops);
				if (count_ops)
					stats->swaps++;
			}
			qs_move(&arr[lo], key, stats, count_ops);
			if (count_ops)
				stats->moves++;
		}
	}
}

[[gnu::always_inline]] static inline void
qs_shell_sort(int *const restrict arr, const size_t len, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	// Sequência empírica de passos de Ciura
	static constexpr size_t gaps[] = { 701, 301, 132, 57, 23, 10, 4, 1 };
	for (size_t g = 0; g < sizeof(gaps) / sizeof(gaps[0]); g++) {
		const size_t gap = gaps[g];
		if (gap >= len)
			continue;
		for (size_t i = gap; i < len; i++) {
			const int key = arr[i];
			size_t j = i;
			QS_LOOP_PRAGMA
			while (j >= gap && qs_cmp_gt(arr[j - gap], key, order, stats, count_ops)) {
				qs_move(&arr[j], arr[j - gap], stats, count_ops);
				if (count_ops)
					stats->swaps++;
				j -= gap;
			}
			if (j != i) {
				qs_move(&arr[j], key, stats, count_ops);
				if (count_ops)
					stats->moves++;
			}
		}
	}
}

[[gnu::always_inline]] static inline void
qs_sift_down(int *const restrict arr, const size_t start, const size_t end, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	size_t root = start;
	QS_LOOP_PRAGMA
	while (2 * root + 1 <= end) {
		const size_t child = 2 * root + 1;
		size_t swap_idx = root;
		if (qs_cmp_lt(arr[swap_idx], arr[child], order, stats, count_ops))
			swap_idx = child;
		if (child + 1 <= end && qs_cmp_lt(arr[swap_idx], arr[child + 1], order, stats, count_ops))
			swap_idx = child + 1;
		if (swap_idx == root)
			return;
		qs_swap(&arr[root], &arr[swap_idx], stats, count_ops);
		root = swap_idx;
	}
}

[[gnu::always_inline]] static inline void
qs_heapsort(int *const restrict arr, const size_t len, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	if (len < 2)
		return;
	for (size_t start = (len - 2) / 2 + 1; start > 0; start--)
		qs_sift_down(arr, start - 1, len - 1, order, stats, count_ops);
	for (size_t end = len - 1; end > 0; end--) {
		qs_swap(&arr[end], &arr[0], stats, count_ops);
		qs_sift_down(arr, 0, end - 1, order, stats, count_ops);
	}
}

[[gnu::always_inline]] static inline void
qs_run_small_sort(int *const restrict arr, const size_t len, const QsSmallSort small, const QsOrder order, QsRunStats *const restrict stats,
		  const bool count_ops)
{
	if (len < 2)
		return;
	switch (small) {
	case QS_SMALL_INSERTION:
		qs_insertion_sort(arr, len, order, stats, count_ops);
		break;
	case QS_SMALL_BINARY_INSERTION:
		qs_binary_insertion_sort(arr, len, order, stats, count_ops);
		break;
	case QS_SMALL_SHELL:
		qs_shell_sort(arr, len, order, stats, count_ops);
		break;
	case QS_SMALL_HEAPSORT:
		qs_heapsort(arr, len, order, stats, count_ops);
		break;
	case QS_SMALL_NONE:
	default:
		break;
	}
}

/**
 * Tenta concluir a ordenação por inserção abortando após 8 elementos fora de ordem ou 64 deslocamentos
 *
 * @param arr Início do subvetor
 * @param len Quantidade de elementos
 * @param order Direção da ordenação
 * @param stats Acumulador de estatísticas
 * @param count_ops Habilita instrumentação de contagens
 * @return Verdadeiro quando o subvetor termina ordenado dentro do orçamento, falso se abortado
 */
[[gnu::always_inline]] static inline bool
qs_partial_insertion_sort(int *const restrict arr, const size_t len, const QsOrder order, QsRunStats *const restrict stats, const bool count_ops)
{
	if (len < 2)
		return true;
	size_t misplaced = 0;
	size_t shifts = 0;
	for (size_t i = 1; i < len; i++) {
		if (qs_cmp_gt(arr[i - 1], arr[i], order, stats, count_ops)) {
			if (++misplaced > 8)
				return false;
			const int key = arr[i];
			size_t j = i;
			do {
				qs_move(&arr[j], arr[j - 1], stats, count_ops);
				if (count_ops)
					stats->swaps++;
				j--;
				if (++shifts > 64) {
					qs_move(&arr[j], key, stats, count_ops);
					if (count_ops)
						stats->moves++;
					return false;
				}
			} while (j > 0 && qs_cmp_gt(arr[j - 1], key, order, stats, count_ops));
			qs_move(&arr[j], key, stats, count_ops);
			if (count_ops)
				stats->moves++;
		}
	}
	return true;
}

/**
 * Seleciona o índice do pivô em `arr` conforme a estratégia `pivot`
 *
 * @param arr Vetor de inteiros
 * @param low Índice inicial inclusivo do subvetor
 * @param high Índice final inclusivo do subvetor
 * @param pivot Heurística de seleção do pivô
 * @param order Direção da ordenação
 * @param rng Gerador pseudoaleatório usado em `QS_PIVOT_RANDOM`
 * @param stats Acumulador de estatísticas
 * @param count_ops Habilita instrumentação de contagens
 * @return Índice do elemento escolhido como pivô
 */
[[gnu::always_inline]] static inline size_t
qs_select_pivot_idx(int *const restrict arr, const size_t low, const size_t high, const QsPivot pivot, const QsOrder order, QsRng *const restrict rng,
		    QsRunStats *const restrict stats, const bool count_ops)
{
	const size_t len = high - low + 1;
	const size_t mid = low + (high - low) / 2;

	switch (pivot) {
	case QS_PIVOT_FIRST:
		return low;
	case QS_PIVOT_LAST:
		return high;
	case QS_PIVOT_MIDDLE:
		return mid;
	case QS_PIVOT_RANDOM:
		return low + (size_t)qs_rng_bounded(rng, (uint64_t)len);
	case QS_PIVOT_NINTHER:
		if (len >= 40) {
			const size_t step = len / 8;
			qs_sort3(arr, low, low + step, low + 2 * step, order, stats, count_ops);
			qs_sort3(arr, mid - step, mid, mid + step, order, stats, count_ops);
			qs_sort3(arr, high - 2 * step, high - step, high, order, stats, count_ops);
			qs_sort3(arr, low + step, mid, high - step, order, stats, count_ops);
			return mid;
		}
		qs_sort3(arr, low, mid, high, order, stats, count_ops);
		return mid;
	case QS_PIVOT_MEDIAN3:
	default:
		qs_sort3(arr, low, mid, high, order, stats, count_ops);
		return mid;
	}
}

/**
 * Particiona o intervalo de `low` a `high` em `arr` pelo esquema bidirecional de Hoare
 *
 * @param arr Vetor de inteiros
 * @param low Índice inicial inclusivo
 * @param high Índice final inclusivo
 * @param cfg Configuração ativa
 * @param rng Gerador pseudoaleatório
 * @param stats Acumulador de estatísticas
 * @param count_ops Habilita instrumentação de contagens
 * @return Limites das subpartições esquerda e direita geradas
 */
[[gnu::always_inline]] static inline QsPartResult
qs_partition_hoare(int *const restrict arr, const size_t low, const size_t high, const QsConfig *const restrict cfg, QsRng *const restrict rng,
		   QsRunStats *const restrict stats, const bool count_ops)
{
	const size_t p_idx = qs_select_pivot_idx(arr, low, high, cfg->pivot, cfg->order, rng, stats, count_ops);
	const int pivot = arr[p_idx];
	size_t i = low;
	size_t j = high;

	QS_LOOP_PRAGMA
	while (i <= j) {
		QS_LOOP_PRAGMA
		while (qs_cmp_lt(arr[i], pivot, cfg->order, stats, count_ops))
			i++;
		QS_LOOP_PRAGMA
		while (qs_cmp_gt(arr[j], pivot, cfg->order, stats, count_ops))
			j--;
		if (i <= j) {
			qs_swap(&arr[i], &arr[j], stats, count_ops);
			i++;
			// Evita underflow de `size_t` quando o ponteiro direito alcança o índice zero
			if (j == 0) {
				j = SIZE_MAX;
				break;
			}
			j--;
		}
	}

	return (QsPartResult){
		.l1 = low,
		.h1 = j,
		.has_left = (j != SIZE_MAX && low < j),
		.l2 = i,
		.h2 = high,
		.has_right = (i < high),
	};
}

[[gnu::always_inline]] static inline QsPartResult
qs_partition_lomuto(int *const restrict arr, const size_t low, const size_t high, const QsConfig *const restrict cfg, QsRng *const restrict rng,
		    QsRunStats *const restrict stats, const bool count_ops)
{
	const size_t p_idx = qs_select_pivot_idx(arr, low, high, cfg->pivot, cfg->order, rng, stats, count_ops);
	if (p_idx != high)
		qs_swap(&arr[p_idx], &arr[high], stats, count_ops);
	const int pivot = arr[high];
	size_t i = low;

	QS_LOOP_PRAGMA
	for (size_t j = low; j < high; j++) {
		if (qs_cmp_lt(arr[j], pivot, cfg->order, stats, count_ops)) {
			qs_swap(&arr[i], &arr[j], stats, count_ops);
			i++;
		}
	}
	qs_swap(&arr[i], &arr[high], stats, count_ops);

	return (QsPartResult){
		.l1 = low,
		.h1 = i > 0 ? i - 1 : 0,
		.has_left = (i > low),
		.l2 = i + 1,
		.h2 = high,
		.has_right = (i < high),
	};
}

/**
 * Particiona em três vias no esquema de Bentley e McIlroy segregando chaves iguais ao pivô
 *
 * @param arr Vetor de inteiros
 * @param low Índice inicial inclusivo
 * @param high Índice final inclusivo
 * @param cfg Configuração ativa
 * @param rng Gerador pseudoaleatório
 * @param stats Acumulador de estatísticas
 * @param count_ops Habilita instrumentação de contagens
 * @return Limites das subpartições estritamente menor e maior que o pivô
 */
[[gnu::always_inline]] static inline QsPartResult
qs_partition_three_way(int *const restrict arr, const size_t low, const size_t high, const QsConfig *const restrict cfg, QsRng *const restrict rng,
		       QsRunStats *const restrict stats, const bool count_ops)
{
	const size_t p_idx = qs_select_pivot_idx(arr, low, high, cfg->pivot, cfg->order, rng, stats, count_ops);
	if (p_idx != low)
		qs_swap(&arr[low], &arr[p_idx], stats, count_ops);
	const int pivot = arr[low];
	size_t lt = low;
	size_t i = low + 1;
	size_t gt = high;

	QS_LOOP_PRAGMA
	while (i <= gt) {
		if (qs_cmp_lt(arr[i], pivot, cfg->order, stats, count_ops)) {
			qs_swap(&arr[lt], &arr[i], stats, count_ops);
			lt++;
			i++;
		} else if (qs_cmp_gt(arr[i], pivot, cfg->order, stats, count_ops)) {
			qs_swap(&arr[i], &arr[gt], stats, count_ops);
			if (gt == 0)
				break;
			gt--;
		} else {
			i++;
		}
	}

	return (QsPartResult){
		.l1 = low,
		.h1 = lt > 0 ? lt - 1 : 0,
		.has_left = (lt > low),
		.l2 = gt + 1,
		.h2 = high,
		.has_right = (gt < high),
	};
}

/**
 * Executa o particionamento adaptativo PDQSort com detecção de duplicatas, quebra de padrões e fallback
 *
 * @param arr Vetor de inteiros
 * @param low Índice inicial inclusivo
 * @param high Índice final inclusivo
 * @param leftmost Verdadeiro quando não existe pivô anterior em `arr[low - 1]`
 * @param bad_allowed Orçamento de partições desbalanceadas antes de comutar para Heapsort
 * @param cfg Configuração ativa
 * @param rng Gerador pseudoaleatório
 * @param stats Acumulador de estatísticas
 * @param count_ops Habilita instrumentação de contagens
 * @return Limites das subpartições restantes, ou estrutura vazia quando já concluído
 */
[[gnu::always_inline]] static inline QsPartResult
qs_partition_pdq(int *const restrict arr, const size_t low, const size_t high, const bool leftmost, const size_t bad_allowed,
		 const QsConfig *const restrict cfg, QsRng *const restrict rng, QsRunStats *const restrict stats, const bool count_ops)
{
	const size_t len = high - low + 1;
	const size_t mid = low + len / 2;

	if (cfg->pivot == QS_PIVOT_FIRST || cfg->pivot == QS_PIVOT_LAST || cfg->pivot == QS_PIVOT_RANDOM) {
		const size_t p_idx = qs_select_pivot_idx(arr, low, high, cfg->pivot, cfg->order, rng, stats, count_ops);
		if (p_idx != low)
			qs_swap(&arr[low], &arr[p_idx], stats, count_ops);
	} else if (len >= 64 || cfg->pivot == QS_PIVOT_NINTHER) {
		const size_t step = len / 8;
		if (step > 0) {
			qs_sort3(arr, low, low + step, low + 2 * step, cfg->order, stats, count_ops);
			qs_sort3(arr, mid - step, mid, mid + step, cfg->order, stats, count_ops);
			qs_sort3(arr, high - 2 * step, high - step, high, cfg->order, stats, count_ops);
			qs_sort3(arr, low + step, mid, high - step, cfg->order, stats, count_ops);
		} else {
			qs_sort3(arr, low, mid, high, cfg->order, stats, count_ops);
		}
		qs_swap(&arr[low], &arr[mid], stats, count_ops);
	} else {
		qs_sort3(arr, mid, low, high, cfg->order, stats, count_ops);
	}

	const int pivot = arr[low];

	/* Quando o pivô iguala o elemento imediatamente anterior, agrupa todas as
	 * ocorrências iguais à esquerda e descarta a subpartição esquerda */
	if (!leftmost && !qs_cmp_lt(arr[low - 1], pivot, cfg->order, stats, count_ops)) {
		size_t i = low + 1;
		size_t j = high;
		for (;;) {
			QS_LOOP_PRAGMA
			while (i <= j && !qs_cmp_lt(pivot, arr[i], cfg->order, stats, count_ops))
				i++;
			QS_LOOP_PRAGMA
			while (i <= j && qs_cmp_lt(pivot, arr[j], cfg->order, stats, count_ops))
				j--;
			if (i > j)
				break;
			qs_swap(&arr[i], &arr[j], stats, count_ops);
			i++;
			j--;
		}
		return (QsPartResult){
			.l1 = 0,
			.h1 = 0,
			.has_left = false,
			.l2 = i,
			.h2 = high,
			.has_right = (i < high),
		};
	}

	size_t i = low + 1;
	size_t j = high;
	QS_LOOP_PRAGMA
	while (i <= j && qs_cmp_lt(arr[i], pivot, cfg->order, stats, count_ops))
		i++;
	QS_LOOP_PRAGMA
	while (i <= j && !qs_cmp_lt(arr[j], pivot, cfg->order, stats, count_ops))
		j--;

	const bool already_partitioned = (i > j);

	while (i < j) {
		qs_swap(&arr[i], &arr[j], stats, count_ops);
		i++;
		j--;
		QS_LOOP_PRAGMA
		while (qs_cmp_lt(arr[i], pivot, cfg->order, stats, count_ops))
			i++;
		QS_LOOP_PRAGMA
		while (!qs_cmp_lt(arr[j], pivot, cfg->order, stats, count_ops))
			j--;
	}

	const size_t pivot_pos = i - 1;
	if (pivot_pos != low)
		qs_swap(&arr[low], &arr[pivot_pos], stats, count_ops);

	const size_t left_len = pivot_pos - low;
	const size_t right_len = high - pivot_pos;
	const bool unbalanced = (left_len < len / 8) || (right_len < len / 8);

	if (unbalanced) {
		stats->bad_partitions++;
		if (stats->bad_partitions > bad_allowed) {
			stats->heapsort_fallbacks++;
			qs_heapsort(arr + low, len, cfg->order, stats, count_ops);
			return (QsPartResult){ 0 };
		}

		// Permuta posições estratégicas para romper padrões adversariais na próxima iteração
		if (left_len >= 8) {
			qs_swap(&arr[low], &arr[low + left_len / 4], stats, count_ops);
			qs_swap(&arr[pivot_pos - 1], &arr[pivot_pos - left_len / 4], stats, count_ops);
			if (left_len > 64) {
				qs_swap(&arr[low + 1], &arr[low + left_len / 4 + 1], stats, count_ops);
				qs_swap(&arr[low + 2], &arr[low + left_len / 4 + 2], stats, count_ops);
				qs_swap(&arr[pivot_pos - 2], &arr[pivot_pos - left_len / 4 - 1], stats, count_ops);
				qs_swap(&arr[pivot_pos - 3], &arr[pivot_pos - left_len / 4 - 2], stats, count_ops);
			}
		}
		if (right_len >= 8) {
			qs_swap(&arr[pivot_pos + 1], &arr[pivot_pos + 1 + right_len / 4], stats, count_ops);
			qs_swap(&arr[high], &arr[high - right_len / 4], stats, count_ops);
			if (right_len > 64) {
				qs_swap(&arr[pivot_pos + 2], &arr[pivot_pos + 2 + right_len / 4], stats, count_ops);
				qs_swap(&arr[pivot_pos + 3], &arr[pivot_pos + 3 + right_len / 4], stats, count_ops);
				qs_swap(&arr[high - 1], &arr[high - right_len / 4 - 1], stats, count_ops);
				qs_swap(&arr[high - 2], &arr[high - right_len / 4 - 2], stats, count_ops);
			}
		}
	} else if (already_partitioned) {
		// Aproveita partição sem trocas para tentar finalizar em tempo quase linear
		const bool left_ok = qs_partial_insertion_sort(arr + low, left_len, cfg->order, stats, count_ops);
		const bool right_ok = left_ok && qs_partial_insertion_sort(arr + pivot_pos + 1, right_len, cfg->order, stats, count_ops);
		if (left_ok && right_ok)
			return (QsPartResult){ 0 };
	}

	return (QsPartResult){
		.l1 = low,
		.h1 = pivot_pos > 0 ? pivot_pos - 1 : 0,
		.has_left = (left_len > 1),
		.l2 = pivot_pos + 1,
		.h2 = high,
		.has_right = (right_len > 1),
	};
}

[[gnu::always_inline]] static inline QsPartResult
qs_partition_range(int *const restrict arr, const size_t low, const size_t high, const bool leftmost, const size_t bad_allowed,
		   const QsConfig *const restrict cfg, QsRng *const restrict rng, QsRunStats *const restrict stats, const bool count_ops)
{
	switch (cfg->partition) {
	case QS_PART_LOMUTO:
		return qs_partition_lomuto(arr, low, high, cfg, rng, stats, count_ops);
	case QS_PART_THREE_WAY:
		return qs_partition_three_way(arr, low, high, cfg, rng, stats, count_ops);
	case QS_PART_PDQ:
		return qs_partition_pdq(arr, low, high, leftmost, bad_allowed, cfg, rng, stats, count_ops);
	case QS_PART_HOARE:
	default:
		return qs_partition_hoare(arr, low, high, cfg, rng, stats, count_ops);
	}
}

/**
 * Trata casos base pequenos e salvaguardas de profundidade máxima e Introsort
 *
 * @param arr Vetor de inteiros
 * @param low Índice inicial inclusivo
 * @param high Índice final inclusivo
 * @param depth Profundidade atual de particionamento
 * @param introsort_limit Teto de profundidade do Introsort
 * @param cfg Configuração ativa
 * @param stats Acumulador de estatísticas
 * @param count_ops Habilita instrumentação de contagens
 * @return Verdadeiro quando o intervalo já foi concluído e não exige particionamento
 */
[[gnu::always_inline]] static inline bool
qs_check_leaf_or_fallback(int *const restrict arr, const size_t low, const size_t high, const size_t depth, const size_t introsort_limit,
			  const QsConfig *const restrict cfg, QsRunStats *const restrict stats, const bool count_ops)
{
	if (depth > stats->max_depth_reached)
		stats->max_depth_reached = depth;
	if (low >= high)
		return true;

	const size_t len = high - low + 1;
	if (cfg->small_sort != QS_SMALL_NONE && cfg->cutoff > 1 && len <= cfg->cutoff) {
		qs_run_small_sort(arr + low, len, cfg->small_sort, cfg->order, stats, count_ops);
		return true;
	}

	if (cfg->max_depth > 0 && depth >= cfg->max_depth) {
		stats->depth_limit_exceeded = true;
		stats->heapsort_fallbacks++;
		qs_heapsort(arr + low, len, cfg->order, stats, count_ops);
		return true;
	}

	if (cfg->introsort_fallback && depth > introsort_limit) {
		stats->heapsort_fallbacks++;
		qs_heapsort(arr + low, len, cfg->order, stats, count_ops);
		return true;
	}

	return false;
}

static void
qs_rec_clean(int *const restrict arr, const size_t low, const size_t high, const size_t depth, const bool leftmost, const size_t introsort_limit,
	     const size_t bad_allowed, const QsConfig *const restrict cfg, QsRng *const restrict rng, QsRunStats *const restrict stats)
{
	if (qs_check_leaf_or_fallback(arr, low, high, depth, introsort_limit, cfg, stats, false))
		return;
	const QsPartResult res = qs_partition_range(arr, low, high, leftmost, bad_allowed, cfg, rng, stats, false);
	if (res.has_left)
		qs_rec_clean(arr, res.l1, res.h1, depth + 1, leftmost, introsort_limit, bad_allowed, cfg, rng, stats);
	if (res.has_right)
		qs_rec_clean(arr, res.l2, res.h2, depth + 1, false, introsort_limit, bad_allowed, cfg, rng, stats);
}

static void
qs_rec_counted(int *const restrict arr, const size_t low, const size_t high, const size_t depth, const bool leftmost, const size_t introsort_limit,
	       const size_t bad_allowed, const QsConfig *const restrict cfg, QsRng *const restrict rng, QsRunStats *const restrict stats)
{
	if (qs_check_leaf_or_fallback(arr, low, high, depth, introsort_limit, cfg, stats, true))
		return;
	const QsPartResult res = qs_partition_range(arr, low, high, leftmost, bad_allowed, cfg, rng, stats, true);
	if (res.has_left)
		qs_rec_counted(arr, res.l1, res.h1, depth + 1, leftmost, introsort_limit, bad_allowed, cfg, rng, stats);
	if (res.has_right)
		qs_rec_counted(arr, res.l2, res.h2, depth + 1, false, introsort_limit, bad_allowed, cfg, rng, stats);
}

/**
 * Ordena com eliminação de recursão de cauda priorizando o menor subintervalo na pilha
 *
 * @param arr Vetor de inteiros
 * @param low Índice inicial inclusivo
 * @param high Índice final inclusivo
 * @param depth Profundidade atual
 * @param leftmost Verdadeiro quando não há pivô anterior à esquerda
 * @param introsort_limit Limite de profundidade do Introsort
 * @param bad_allowed Orçamento de partições desbalanceadas do PDQSort
 * @param cfg Configuração ativa
 * @param rng Gerador pseudoaleatório
 * @param stats Acumulador de estatísticas
 */
static void
qs_tail_clean(int *const restrict arr, size_t low, size_t high, size_t depth, bool leftmost, const size_t introsort_limit, const size_t bad_allowed,
	      const QsConfig *const restrict cfg, QsRng *const restrict rng, QsRunStats *const restrict stats)
{
	while (low < high) {
		if (qs_check_leaf_or_fallback(arr, low, high, depth, introsort_limit, cfg, stats, false))
			return;
		const QsPartResult res = qs_partition_range(arr, low, high, leftmost, bad_allowed, cfg, rng, stats, false);
		depth++;
		if (res.has_left && res.has_right) {
			if (res.h1 - res.l1 < res.h2 - res.l2) {
				qs_tail_clean(arr, res.l1, res.h1, depth, leftmost, introsort_limit, bad_allowed, cfg, rng, stats);
				low = res.l2;
				high = res.h2;
				leftmost = false;
			} else {
				qs_tail_clean(arr, res.l2, res.h2, depth, false, introsort_limit, bad_allowed, cfg, rng, stats);
				low = res.l1;
				high = res.h1;
			}
		} else if (res.has_left) {
			low = res.l1;
			high = res.h1;
		} else if (res.has_right) {
			low = res.l2;
			high = res.h2;
			leftmost = false;
		} else {
			return;
		}
	}
}

static void
qs_tail_counted(int *const restrict arr, size_t low, size_t high, size_t depth, bool leftmost, const size_t introsort_limit, const size_t bad_allowed,
		const QsConfig *const restrict cfg, QsRng *const restrict rng, QsRunStats *const restrict stats)
{
	while (low < high) {
		if (qs_check_leaf_or_fallback(arr, low, high, depth, introsort_limit, cfg, stats, true))
			return;
		const QsPartResult res = qs_partition_range(arr, low, high, leftmost, bad_allowed, cfg, rng, stats, true);
		depth++;
		if (res.has_left && res.has_right) {
			if (res.h1 - res.l1 < res.h2 - res.l2) {
				qs_tail_counted(arr, res.l1, res.h1, depth, leftmost, introsort_limit, bad_allowed, cfg, rng, stats);
				low = res.l2;
				high = res.h2;
				leftmost = false;
			} else {
				qs_tail_counted(arr, res.l2, res.h2, depth, false, introsort_limit, bad_allowed, cfg, rng, stats);
				low = res.l1;
				high = res.h1;
			}
		} else if (res.has_left) {
			low = res.l1;
			high = res.h1;
		} else if (res.has_right) {
			low = res.l2;
			high = res.h2;
			leftmost = false;
		} else {
			return;
		}
	}
}

/**
 * Ordena iterativamente com pilha explícita em heap empilhando sempre o maior subintervalo
 *
 * @param arr Vetor de inteiros
 * @param n Quantidade de elementos
 * @param introsort_limit Limite de profundidade do Introsort
 * @param bad_allowed Orçamento de partições desbalanceadas do PDQSort
 * @param cfg Configuração ativa
 * @param rng Gerador pseudoaleatório
 * @param stats Acumulador de estatísticas
 * @param count_ops Habilita instrumentação de contagens
 * @return Verdadeiro em sucesso, falso em falha de alocação da pilha
 */
[[gnu::always_inline]] static inline bool
qs_iterative_impl(int *const restrict arr, const size_t n, const size_t introsort_limit, const size_t bad_allowed, const QsConfig *const restrict cfg,
		  QsRng *const restrict rng, QsRunStats *const restrict stats, const bool count_ops)
{
	size_t cap = QS_ITER_STACK_INIT_CAP;
	QsStackFrame *stack = calloc(cap, sizeof(*stack));
	if (stack == nullptr) {
		errno = ENOMEM;
		return false;
	}

	size_t sp = 0;
	stack[sp++] = (QsStackFrame){ .low = 0, .high = n - 1, .depth = 0, .leftmost = true };

	while (sp > 0) {
		const QsStackFrame frame = stack[--sp];
		size_t low = frame.low;
		size_t high = frame.high;
		size_t depth = frame.depth;
		bool leftmost = frame.leftmost;

		while (low < high) {
			if (qs_check_leaf_or_fallback(arr, low, high, depth, introsort_limit, cfg, stats, count_ops))
				break;
			const QsPartResult res = qs_partition_range(arr, low, high, leftmost, bad_allowed, cfg, rng, stats, count_ops);
			depth++;
			if (res.has_left && res.has_right) {
				if (sp == cap) {
					const size_t new_cap = cap * 2;
					QsStackFrame *const grown = realloc(stack, new_cap * sizeof(*stack));
					if (grown == nullptr) {
						free(stack);
						errno = ENOMEM;
						return false;
					}
					stack = grown;
					cap = new_cap;
				}
				if (res.h1 - res.l1 < res.h2 - res.l2) {
					stack[sp++] = (QsStackFrame){
						.low = res.l2,
						.high = res.h2,
						.depth = depth,
						.leftmost = false,
					};
					low = res.l1;
					high = res.h1;
				} else {
					stack[sp++] = (QsStackFrame){
						.low = res.l1,
						.high = res.h1,
						.depth = depth,
						.leftmost = leftmost,
					};
					low = res.l2;
					high = res.h2;
					leftmost = false;
				}
			} else if (res.has_left) {
				low = res.l1;
				high = res.h1;
			} else if (res.has_right) {
				low = res.l2;
				high = res.h2;
				leftmost = false;
			} else {
				break;
			}
		}
	}

	free(stack);
	return true;
}

static void qs_parallel_worker(void *arg);

/**
 * Particiona um intervalo despachando subpartições elegíveis ao pool de threads
 *
 * @param shared Estado compartilhado entre tarefas paralelas
 * @param arr Vetor de inteiros
 * @param low Índice inicial inclusivo
 * @param high Índice final inclusivo
 * @param depth Profundidade atual
 * @param leftmost Verdadeiro quando não há pivô anterior à esquerda
 * @param rng Gerador pseudoaleatório local da tarefa
 * @param stats Acumulador local de estatísticas sem contenção entre threads
 */
static void
qs_parallel_range(QsParallelShared *const restrict shared, int *const restrict arr, size_t low, size_t high, size_t depth, bool leftmost,
		  QsRng *const restrict rng, QsRunStats *const restrict stats)
{
	const QsConfig *const restrict cfg = shared->cfg;
	const bool count_ops = shared->count_ops;

	while (low < high) {
		const bool done = count_ops ? qs_check_leaf_or_fallback(arr, low, high, depth, shared->introsort_limit, cfg, stats, true) :
					      qs_check_leaf_or_fallback(arr, low, high, depth, shared->introsort_limit, cfg, stats, false);
		if (done)
			return;

		const QsPartResult res = count_ops ? qs_partition_range(arr, low, high, leftmost, shared->bad_allowed, cfg, rng, stats, true) :
						     qs_partition_range(arr, low, high, leftmost, shared->bad_allowed, cfg, rng, stats, false);
		depth++;

		if (res.has_left && res.has_right) {
			const size_t len1 = res.h1 - res.l1 + 1;
			const size_t len2 = res.h2 - res.l2 + 1;
			const bool can_spawn = (cfg->pool != nullptr) && (depth <= QS_MAX_PARALLEL_DEPTH) && (len1 >= shared->parallel_threshold) &&
					       (len2 >= shared->parallel_threshold);

			if (can_spawn) {
				const size_t idx = atomic_fetch_add_explicit(&shared->task_count, 1, memory_order_relaxed);
				if (idx < QS_MAX_PARALLEL_TASKS) {
					QsParallelTask *const task = &shared->tasks[idx];
					task->shared = shared;
					task->arr = arr;
					task->low = res.l1;
					task->high = res.h1;
					task->depth = depth;
					task->leftmost = leftmost;
					qs_rng_seed(&task->rng, cfg->seed ^ ((uint64_t)res.l1 * 0x9e3779b9ULL) ^ ((uint64_t)depth << 32));
					memset(&task->stats, 0, sizeof(task->stats));
					if (qs_threadpool_submit(cfg->pool, qs_parallel_worker, task)) {
						low = res.l2;
						high = res.h2;
						leftmost = false;
						continue;
					}
				}
			}

			if (len1 < len2) {
				qs_parallel_range(shared, arr, res.l1, res.h1, depth, leftmost, rng, stats);
				low = res.l2;
				high = res.h2;
				leftmost = false;
			} else {
				qs_parallel_range(shared, arr, res.l2, res.h2, depth, false, rng, stats);
				low = res.l1;
				high = res.h1;
			}
		} else if (res.has_left) {
			low = res.l1;
			high = res.h1;
		} else if (res.has_right) {
			low = res.l2;
			high = res.h2;
			leftmost = false;
		} else {
			return;
		}
	}
}

static void
qs_parallel_worker(void *const restrict arg)
{
	QsParallelTask *const restrict task = (QsParallelTask *)arg;
	qs_parallel_range(task->shared, task->arr, task->low, task->high, task->depth, task->leftmost, &task->rng, &task->stats);
}

static bool
qs_run_parallel(int *const restrict arr, const size_t n, const size_t introsort_limit, const size_t bad_allowed, const QsConfig *const restrict cfg,
		QsRng *const restrict rng, QsRunStats *const restrict stats, const bool count_ops)
{
	QsParallelShared *const restrict shared = calloc(1, sizeof(*shared));
	if (shared == nullptr) {
		errno = ENOMEM;
		return false;
	}

	shared->cfg = cfg;
	shared->introsort_limit = introsort_limit;
	shared->bad_allowed = bad_allowed;
	shared->parallel_threshold = cfg->parallel_threshold > 0 ? cfg->parallel_threshold : QS_DEFAULT_PARALLEL_THRESHOLD;
	shared->count_ops = count_ops;
	atomic_init(&shared->task_count, 0);

	qs_parallel_range(shared, arr, 0, n - 1, 0, true, rng, stats);

	if (cfg->pool != nullptr)
		qs_threadpool_wait_all(cfg->pool);

	// Agrega os contadores locais de cada tarefa concluída após a barreira `wait_all`
	const size_t raw_spawned = atomic_load_explicit(&shared->task_count, memory_order_acquire);
	const size_t spawned = raw_spawned > QS_MAX_PARALLEL_TASKS ? QS_MAX_PARALLEL_TASKS : raw_spawned;
	for (size_t i = 0; i < spawned; i++) {
		const QsRunStats *const ts = &shared->tasks[i].stats;
		stats->comparisons += ts->comparisons;
		stats->swaps += ts->swaps;
		stats->moves += ts->moves;
		stats->bad_partitions += ts->bad_partitions;
		stats->heapsort_fallbacks += ts->heapsort_fallbacks;
		if (ts->max_depth_reached > stats->max_depth_reached)
			stats->max_depth_reached = ts->max_depth_reached;
		if (ts->depth_limit_exceeded)
			stats->depth_limit_exceeded = true;
	}

	free(shared);
	return true;
}

QsConfig
qs_config_default(void)
{
	return (QsConfig){
		.partition = QS_PART_HOARE,
		.pivot = QS_PIVOT_MEDIAN3,
		.small_sort = QS_SMALL_INSERTION,
		.exec_mode = QS_EXEC_TAIL_CALL,
		.order = QS_ORDER_ASC,
		.cutoff = 16,
		.max_depth = 0,
		.parallel_threshold = QS_DEFAULT_PARALLEL_THRESHOLD,
		.introsort_fallback = false,
		.seed = 42,
		.pool = nullptr,
	};
}

bool
qs_run_clean(int *const restrict arr, const size_t n, const QsConfig *const restrict cfg, QsRunStats *const restrict stats)
{
	if (cfg == nullptr || (arr == nullptr && n > 0)) {
		errno = EINVAL;
		return false;
	}

	QsRunStats local_stats = { 0 };
	QsRunStats *const restrict st = stats != nullptr ? stats : &local_stats;
	memset(st, 0, sizeof(*st));

	if (n < 2)
		return true;

	QsRng rng;
	qs_rng_seed(&rng, cfg->seed);

	const size_t log_n = qs_floor_log2(n);
	const size_t introsort_limit = 2 * log_n;
	const size_t bad_allowed = log_n;

	switch (cfg->exec_mode) {
	case QS_EXEC_RECURSIVE:
		qs_rec_clean(arr, 0, n - 1, 0, true, introsort_limit, bad_allowed, cfg, &rng, st);
		return true;
	case QS_EXEC_ITERATIVE:
		return qs_iterative_impl(arr, n, introsort_limit, bad_allowed, cfg, &rng, st, false);
	case QS_EXEC_PARALLEL:
		return qs_run_parallel(arr, n, introsort_limit, bad_allowed, cfg, &rng, st, false);
	case QS_EXEC_TAIL_CALL:
	default:
		qs_tail_clean(arr, 0, n - 1, 0, true, introsort_limit, bad_allowed, cfg, &rng, st);
		return true;
	}
}

bool
qs_run_counted(int *const restrict arr, const size_t n, const QsConfig *const restrict cfg, QsRunStats *const restrict stats)
{
	if (cfg == nullptr || (arr == nullptr && n > 0)) {
		errno = EINVAL;
		return false;
	}

	QsRunStats local_stats = { 0 };
	QsRunStats *const restrict st = stats != nullptr ? stats : &local_stats;
	memset(st, 0, sizeof(*st));

	if (n < 2)
		return true;

	QsRng rng;
	qs_rng_seed(&rng, cfg->seed);

	const size_t log_n = qs_floor_log2(n);
	const size_t introsort_limit = 2 * log_n;
	const size_t bad_allowed = log_n;

	switch (cfg->exec_mode) {
	case QS_EXEC_RECURSIVE:
		qs_rec_counted(arr, 0, n - 1, 0, true, introsort_limit, bad_allowed, cfg, &rng, st);
		return true;
	case QS_EXEC_ITERATIVE:
		return qs_iterative_impl(arr, n, introsort_limit, bad_allowed, cfg, &rng, st, true);
	case QS_EXEC_PARALLEL:
		return qs_run_parallel(arr, n, introsort_limit, bad_allowed, cfg, &rng, st, true);
	case QS_EXEC_TAIL_CALL:
	default:
		qs_tail_counted(arr, 0, n - 1, 0, true, introsort_limit, bad_allowed, cfg, &rng, st);
		return true;
	}
}

const char *
qs_partition_name(const QsPartition part)
{
	switch (part) {
	case QS_PART_HOARE:
		return "hoare";
	case QS_PART_LOMUTO:
		return "lomuto";
	case QS_PART_THREE_WAY:
		return "three_way";
	case QS_PART_PDQ:
		return "pdq";
	default:
		return "unknown";
	}
}

const char *
qs_pivot_name(const QsPivot pivot)
{
	switch (pivot) {
	case QS_PIVOT_FIRST:
		return "first";
	case QS_PIVOT_LAST:
		return "last";
	case QS_PIVOT_MIDDLE:
		return "middle";
	case QS_PIVOT_RANDOM:
		return "random";
	case QS_PIVOT_MEDIAN3:
		return "median3";
	case QS_PIVOT_NINTHER:
		return "ninther";
	default:
		return "unknown";
	}
}

const char *
qs_small_sort_name(const QsSmallSort small)
{
	switch (small) {
	case QS_SMALL_NONE:
		return "none";
	case QS_SMALL_INSERTION:
		return "insertion";
	case QS_SMALL_BINARY_INSERTION:
		return "binary_insertion";
	case QS_SMALL_SHELL:
		return "shell";
	case QS_SMALL_HEAPSORT:
		return "heapsort";
	default:
		return "unknown";
	}
}

const char *
qs_exec_mode_name(const QsExecMode mode)
{
	switch (mode) {
	case QS_EXEC_RECURSIVE:
		return "recursive";
	case QS_EXEC_TAIL_CALL:
		return "tail_call";
	case QS_EXEC_ITERATIVE:
		return "iterative";
	case QS_EXEC_PARALLEL:
		return "parallel";
	default:
		return "unknown";
	}
}