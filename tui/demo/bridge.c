// SPDX-License-Identifier: ISC

/**
 * @file bridge.c
 * @brief Ponte C23 para o demonstrador OpenTUI reutilizando o parser `.qs`, o avaliador vetorial e o kernel JIT
 *
 * Exporta funções C simples consumidas via `bun:ffi` a partir de `build/libqs_demo_bridge.so`,
 * permitindo que o demonstrador em TypeScript carregue qualquer arquivo `.qs` usando o analisador
 * Flex/Bison real e o avaliador `qs_vexpr_eval` sem alterar nenhum fonte em `src/` ou `include/`.
 */

#include "jit.h"
#include "parser.h"
#include "quicksort.h"
#include "util.h"
#include "vec.h"

#include <dlfcn.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static QsJitCache *g_demo_jit_cache = nullptr;
static bool g_bridge_symbols_promoted = false;

/**
 * Promove `libqs_demo_bridge.so` para `RTLD_GLOBAL` para que módulos JIT compilados
 * dinamicamente resolvam `qs_threadpool_submit` e `qs_threadpool_wait_all` sob `bun:ffi`
 */
static void
ensure_bridge_symbols_global(void)
{
	if (g_bridge_symbols_promoted)
		return;
	Dl_info info;
	if (dladdr((void *)(uintptr_t)ensure_bridge_symbols_global, &info) != 0 && info.dli_fname != nullptr)
		(void)dlopen(info.dli_fname, RTLD_NOW | RTLD_GLOBAL | RTLD_NOLOAD);
	g_bridge_symbols_promoted = true;
}

typedef struct {
	char *data;
	size_t len;
	size_t cap;
	bool oom;
} StrBuf;

static void
sb_reserve(StrBuf *const restrict sb, const size_t extra)
{
	if (sb->oom)
		return;
	if (sb->len + extra + 1 <= sb->cap)
		return;
	size_t new_cap = sb->cap ? sb->cap * 2 : 4096;
	while (new_cap < sb->len + extra + 1)
		new_cap *= 2;
	char *const grown = realloc(sb->data, new_cap);
	if (!grown) {
		sb->oom = true;
		return;
	}
	sb->data = grown;
	sb->cap = new_cap;
}

static void
sb_puts(StrBuf *const restrict sb, const char *const restrict s)
{
	const size_t n = strlen(s);
	sb_reserve(sb, n);
	if (sb->oom)
		return;
	memcpy(sb->data + sb->len, s, n);
	sb->len += n;
	sb->data[sb->len] = '\0';
}

static void
sb_putc(StrBuf *const restrict sb, const char c)
{
	sb_reserve(sb, 1);
	if (sb->oom)
		return;
	sb->data[sb->len++] = c;
	sb->data[sb->len] = '\0';
}

static void
sb_printf(StrBuf *const restrict sb, const char *const restrict fmt, ...)
{
	if (sb->oom)
		return;
	char tmp[256];
	va_list ap;
	va_start(ap, fmt);
	const int n = vsnprintf(tmp, sizeof(tmp), fmt, ap);
	va_end(ap);
	if (n < 0)
		return;
	if ((size_t)n < sizeof(tmp)) {
		sb_reserve(sb, (size_t)n);
		if (sb->oom)
			return;
		memcpy(sb->data + sb->len, tmp, (size_t)n);
		sb->len += (size_t)n;
		sb->data[sb->len] = '\0';
	}
}

static void
sb_json_str(StrBuf *const restrict sb, const char *const restrict s)
{
	sb_putc(sb, '"');
	if (s) {
		for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
			switch (*p) {
			case '"':
				sb_puts(sb, "\\\"");
				break;
			case '\\':
				sb_puts(sb, "\\\\");
				break;
			case '\n':
				sb_puts(sb, "\\n");
				break;
			case '\r':
				sb_puts(sb, "\\r");
				break;
			case '\t':
				sb_puts(sb, "\\t");
				break;
			default:
				if (*p < 0x20)
					sb_printf(sb, "\\u%04x", (unsigned int)*p);
				else
					sb_putc(sb, (char)*p);
				break;
			}
		}
	}
	sb_putc(sb, '"');
}

static void
sb_json_int_array(StrBuf *const restrict sb, const int *const restrict data, const size_t len)
{
	sb_putc(sb, '[');
	for (size_t i = 0; i < len; i++) {
		if (i > 0)
			sb_putc(sb, ',');
		sb_printf(sb, "%d", data[i]);
	}
	sb_putc(sb, ']');
}

/**
 * Analisa o arquivo `.qs` em `path` e devolve uma string JSON com plano e amostras vetoriais
 *
 * @param path Caminho do arquivo `.qs`
 * @param max_n Limite máximo de elementos avaliados por dataset para visualização interativa
 * @return String JSON alocada em heap que deve ser liberada com `qs_demo_free_string`
 */
char *
qs_demo_load_plan_json(const char *const restrict path, const size_t max_n)
{
	StrBuf sb = { 0 };
	if (!path || path[0] == '\0') {
		sb_puts(&sb, "{\"error\":\"missing .qs file path\"}");
		return sb.data;
	}

	QsSimPlan *const restrict plan = calloc(1, sizeof(*plan));
	if (!plan) {
		sb_puts(&sb, "{\"error\":\"out of memory\"}");
		return sb.data;
	}

	qs_parse_set_quiet(true);
	const int rc = qs_parse_file(path, plan);
	if (rc != 0) {
		sb_puts(&sb, "{\"error\":\"failed to parse ");
		sb_puts(&sb, path);
		sb_puts(&sb, "\"}");
		free(plan);
		return sb.data;
	}

	const size_t cap_n = max_n > 0 ? max_n : 160;

	sb_puts(&sb, "{\"path\":");
	sb_json_str(&sb, path);

	sb_printf(&sb, ",\"host\":{\"cold_cache\":%s,\"repetitions\":%zu,\"warmup\":%zu,\"seed\":%llu}", plan->host.cold_cache ? "true" : "false",
		  plan->host.repetitions, plan->host.warmup, (unsigned long long)plan->host.seed);

	// Benchmarks
	sb_puts(&sb, ",\"benchmarks\":[");
	for (size_t bi = 0; bi < plan->num_benchmarks; bi++) {
		const QsBenchmarkSpec *const bm = &plan->benchmarks[bi];
		if (bi > 0)
			sb_putc(&sb, ',');
		sb_puts(&sb, "{\"name\":");
		sb_json_str(&sb, bm->name);
		sb_puts(&sb, ",\"datasets\":[");
		for (size_t di = 0; di < bm->num_datasets; di++) {
			if (di > 0)
				sb_putc(&sb, ',');
			sb_json_str(&sb, bm->dataset_names[di]);
		}
		sb_puts(&sb, "],\"variants\":[");
		for (size_t vi = 0; vi < bm->num_variants; vi++) {
			if (vi > 0)
				sb_putc(&sb, ',');
			sb_json_str(&sb, bm->variant_names[vi]);
		}
		sb_puts(&sb, "]}");
	}
	sb_putc(&sb, ']');

	// Variantes
	sb_puts(&sb, ",\"variants\":[");
	for (size_t vi = 0; vi < plan->num_variants; vi++) {
		const QsVariantSpec *const v = &plan->variants[vi];
		const size_t threads = (v->cfg.exec_mode == QS_EXEC_PARALLEL && v->cfg.parallel_threshold > 0) ? v->cfg.parallel_threshold : 1;
		if (vi > 0)
			sb_putc(&sb, ',');
		sb_puts(&sb, "{\"name\":");
		sb_json_str(&sb, v->name);
		sb_puts(&sb, ",\"partition\":");
		sb_json_str(&sb, qs_partition_name(v->cfg.partition));
		sb_puts(&sb, ",\"pivot\":");
		sb_json_str(&sb, qs_pivot_name(v->cfg.pivot));
		sb_puts(&sb, ",\"small_sort\":");
		sb_json_str(&sb, qs_small_sort_name(v->cfg.small_sort));
		sb_puts(&sb, ",\"execution\":");
		sb_json_str(&sb, qs_exec_mode_name(v->cfg.exec_mode));
		sb_puts(&sb, ",\"order\":");
		sb_json_str(&sb, v->cfg.order == QS_ORDER_DESC ? "desc" : "asc");
		sb_printf(&sb, ",\"cutoff\":%zu,\"max_depth\":%zu,\"threads\":%zu,\"introsort_fallback\":%s,\"seed\":%llu", v->cfg.cutoff, v->cfg.max_depth,
			  threads, v->cfg.introsort_fallback ? "true" : "false", (unsigned long long)v->cfg.seed);
		sb_puts(&sb, ",\"cc\":");
		sb_json_str(&sb, (v->jit.cc && v->jit.cc[0]) ? v->jit.cc : "clang");
		sb_puts(&sb, ",\"cflags\":");
		sb_json_str(&sb, (v->jit.cflags && v->jit.cflags[0]) ? v->jit.cflags : "-O3 -march=native");
		sb_printf(&sb, ",\"pragma_unroll_count\":%u,\"pragma_no_unroll\":%s,\"pragma_vectorize\":%s,\"pragma_no_vectorize\":%s}",
			  v->jit.pragma_unroll_count, v->jit.pragma_no_unroll ? "true" : "false", v->jit.pragma_vectorize ? "true" : "false",
			  v->jit.pragma_no_vectorize ? "true" : "false");
	}
	sb_putc(&sb, ']');

	// Datasets e vetores avaliados pela álgebra vetorial real em C
	sb_puts(&sb, ",\"datasets\":[");
	for (size_t di = 0; di < plan->num_datasets; di++) {
		const QsDatasetSpec *const ds = &plan->datasets[di];
		if (di > 0)
			sb_putc(&sb, ',');
		sb_puts(&sb, "{\"name\":");
		sb_json_str(&sb, ds->name);

		const size_t fallback_sizes[3] = { 64, 96, 128 };
		const size_t *const sizes = ds->num_sizes > 0 ? ds->sizes : fallback_sizes;
		const size_t n_sizes = ds->num_sizes > 0 ? ds->num_sizes : 3;

		sb_puts(&sb, ",\"samples\":[");
		size_t emitted = 0;
		bool emitted_cap = false;
		for (size_t si = 0; si < n_sizes; si++) {
			const size_t req_n = sizes[si];
			const bool capped = req_n > cap_n;
			const size_t eff_n = capped ? cap_n : req_n;
			if (capped && emitted_cap)
				continue;
			if (capped)
				emitted_cap = true;

			const QsVec vec = qs_vexpr_eval(ds->expr, eff_n, plan, 0);
			if (emitted > 0)
				sb_putc(&sb, ',');
			sb_printf(&sb, "{\"requested_n\":%zu,\"effective_n\":%zu,\"capped\":%s,\"data\":", req_n, vec.len, capped ? "true" : "false");
			sb_json_int_array(&sb, vec.data, vec.len);
			sb_putc(&sb, '}');
			free(vec.data);
			emitted++;
		}
		sb_puts(&sb, "]}");
	}
	sb_puts(&sb, "]}");

	qs_sim_plan_destroy(plan);
	free(plan);

	if (sb.oom) {
		free(sb.data);
		return nullptr;
	}
	return sb.data;
}

/**
 * Avalia um dataset específico do arquivo `.qs` em tamanho e semente arbitrários
 *
 * @param path Caminho do arquivo `.qs`
 * @param dataset_name Nome do dataset no plano
 * @param n Comprimento desejado do vetor
 * @param seed_override Deslocamento de semente para gerar nova permutação
 * @return String JSON com o vetor gerado, ou objeto de erro
 */
char *
qs_demo_eval_dataset_json(const char *const restrict path, const char *const restrict dataset_name, const size_t n, const uint64_t seed_override)
{
	StrBuf sb = { 0 };
	QsSimPlan *const restrict plan = calloc(1, sizeof(*plan));
	if (!plan) {
		sb_puts(&sb, "{\"error\":\"out of memory\"}");
		return sb.data;
	}

	qs_parse_set_quiet(true);
	if (!path || !dataset_name || qs_parse_file(path, plan) != 0) {
		sb_puts(&sb, "{\"error\":\"parse failed\"}");
		free(plan);
		return sb.data;
	}

	const QsDatasetSpec *ds = nullptr;
	for (size_t i = 0; i < plan->num_datasets; i++) {
		if (strcmp(plan->datasets[i].name, dataset_name) == 0) {
			ds = &plan->datasets[i];
			break;
		}
	}

	if (!ds) {
		sb_puts(&sb, "{\"error\":\"dataset not found\"}");
	} else {
		const QsVec vec = qs_vexpr_eval(ds->expr, n, plan, seed_override);
		sb_printf(&sb, "{\"effective_n\":%zu,\"data\":", vec.len);
		sb_json_int_array(&sb, vec.data, vec.len);
		sb_putc(&sb, '}');
		free(vec.data);
	}

	qs_sim_plan_destroy(plan);
	free(plan);
	return sb.data;
}

/**
 * Mede o tempo médio nativo em C de uma variante sobre o dataset escolhido usando opcionalmente JIT real
 *
 * @param path Caminho do arquivo `.qs`
 * @param dataset_name Nome do dataset avaliado
 * @param variant_name Nome da variante a medir
 * @param bench_n Tamanho do vetor de medição nativa
 * @param use_jit Compila via `qs_jit_acquire` quando verdadeiro, senão usa caminho estático
 * @return Tempo médio em nanossegundos por execução, ou valor negativo em erro
 */
double
qs_demo_bench_native_ns(const char *const restrict path, const char *const restrict dataset_name, const char *const restrict variant_name, const size_t bench_n,
			const bool use_jit)
{
	QsSimPlan *const restrict plan = calloc(1, sizeof(*plan));
	if (!plan)
		return -1.0;

	qs_parse_set_quiet(true);
	if (!path || !dataset_name || !variant_name || qs_parse_file(path, plan) != 0) {
		free(plan);
		return -1.0;
	}

	const QsDatasetSpec *ds = nullptr;
	for (size_t i = 0; i < plan->num_datasets; i++)
		if (strcmp(plan->datasets[i].name, dataset_name) == 0)
			ds = &plan->datasets[i];

	const QsVariantSpec *var = nullptr;
	for (size_t i = 0; i < plan->num_variants; i++)
		if (strcmp(plan->variants[i].name, variant_name) == 0)
			var = &plan->variants[i];

	if (!ds || !var) {
		qs_sim_plan_destroy(plan);
		free(plan);
		return -1.0;
	}

	ensure_bridge_symbols_global();
	if (!g_demo_jit_cache)
		g_demo_jit_cache = qs_jit_cache_create("build/jit");
	const QsJitOptions jopts = use_jit ? var->jit : qs_jit_options_default();
	const QsJitModule *const restrict mod = g_demo_jit_cache ? qs_jit_acquire(g_demo_jit_cache, &jopts) : nullptr;
	if (!mod) {
		qs_sim_plan_destroy(plan);
		free(plan);
		return -1.0;
	}

	const QsVec base = qs_vexpr_eval(ds->expr, bench_n, plan, 0);
	int *const restrict work = malloc((base.len > 0 ? base.len : 1) * sizeof(*work));
	double mean_ns = -1.0;

	if (work && base.data) {
		QsConfig cfg = var->cfg;
		cfg.pool = nullptr;
		if (cfg.exec_mode == QS_EXEC_PARALLEL)
			cfg.exec_mode = QS_EXEC_TAIL_CALL;

		constexpr size_t reps = 15;
		uint64_t total_ns = 0;
		for (size_t r = 0; r < reps; r++) {
			memcpy(work, base.data, base.len * sizeof(*work));
			QsRunStats st = { 0 };
			const uint64_t t0 = qs_monotonic_ns();
			(void)mod->run_clean(work, base.len, &cfg, &st);
			const uint64_t t1 = qs_monotonic_ns();
			total_ns += (t1 >= t0) ? (t1 - t0) : 0;
		}
		mean_ns = (double)total_ns / (double)reps;
	}

	free(work);
	free(base.data);
	qs_sim_plan_destroy(plan);
	free(plan);
	return mean_ns;
}

void
qs_demo_free_string(char *const restrict s)
{
	free(s);
}
