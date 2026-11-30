// SPDX-License-Identifier: ISC

/**
 * @file main.c
 * @brief Ponto de entrada da CLI, execução em duas passagens e gravação dos CSVs de benchmark
 *
 * Orquestra a leitura de argumentos da linha de comando, a detecção de topologia do
 * host, o carregamento dos planos `.qs`, a compilação JIT das variantes e o laço
 * experimental. Para cada combinação de dataset, tamanho e variante, executa a
 * passagem limpa sob PMU e relógio monotônico seguida da passagem instrumentada para
 * comparações e trocas, validando a ordenação antes de gravar resultados em CSV e
 * atualizar a interface de progresso.
 */

#include "jit.h"
#include "metrics.h"
#include "parser.h"
#include "quicksort.h"
#include "sysinfo.h"
#include "threadpool.h"
#include "ui.h"
#include "util.h"
#include "vec.h"

#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>

static void
mkdir_parents(const char *const restrict file_path)
{
	if (!file_path)
		return;
	char tmp[512];
	snprintf(tmp, sizeof(tmp), "%s", file_path);
	for (char *p = tmp + 1; *p; p++) {
		if (*p == '/') {
			*p = '\0';
			(void)mkdir(tmp, 0755);
			*p = '/';
		}
	}
}

/**
 * Calcula o total de passos entre aquecimento e repetições para dimensionar o progresso
 *
 * @param plan Plano de simulação já analisado
 * @return Total de passos previstos, no mínimo um
 */
static size_t
count_plan_steps(const QsSimPlan *const restrict plan)
{
	size_t total = 0;
	const size_t default_reps = plan->host.repetitions > 0 ? plan->host.repetitions : 5;
	const size_t warmup = plan->host.warmup;

	for (size_t bi = 0; bi < plan->num_benchmarks; bi++) {
		const QsBenchmarkSpec *const restrict bm = &plan->benchmarks[bi];
		const size_t reps = bm->repetitions > 0 ? bm->repetitions : default_reps;
		for (size_t di = 0; di < bm->num_datasets; di++) {
			const char *const restrict ds_name = bm->dataset_names[di];
			const QsDatasetSpec *ds = nullptr;
			for (size_t k = 0; k < plan->num_datasets; k++) {
				if (strcmp(plan->datasets[k].name, ds_name) == 0) {
					ds = &plan->datasets[k];
					break;
				}
			}
			if (!ds)
				continue;
			const size_t n_sizes = ds->num_sizes > 0 ? ds->num_sizes : 1;
			total += n_sizes * bm->num_variants * (warmup + reps);
		}
	}
	return total > 0 ? total : 1;
}

/// Opções e caminhos de simulação extraídos da linha de comando
typedef struct {
	bool no_tui; ///< Força fallback para a barra `pbar` em vez de OpenTUI
	bool headless; ///< Desativa toda saída interativa de progresso
	bool force_static_jit; ///< Ignora recompilação JIT e força o kernel estático
	bool dry_run; ///< Apenas analisa e valida os arquivos `.qs` sem executar
	bool summary; ///< Exibe explorador TUI interativo ou tabela completa em `stdout` ao final
	const char *sysinfo_csv; ///< Caminho opcional para exportar topologia em CSV
	const char *sysinfo_tex; ///< Caminho opcional para exportar topologia em LaTeX
	const char **files; ///< Lista de arquivos `.qs` informados como argumentos posicionais
	size_t n_files; ///< Quantidade de entradas em `files`
} CliArgs;

/// Lista dinâmica de registros consolidados coletados quando `--summary` está ativo
typedef struct {
	QsUiSummaryRow *rows; ///< Vetor contíguo de linhas de resumo
	size_t count; ///< Quantidade de linhas registradas
	size_t cap; ///< Capacidade alocada em `rows`
} QsSummaryList;

static void
summary_list_push(QsSummaryList *const restrict list, const QsUiSummaryRow *const restrict row)
{
	if (!list || !row)
		return;
	if (list->count >= list->cap) {
		const size_t new_cap = list->cap > 0 ? list->cap * 2 : 32;
		QsUiSummaryRow *const grown = realloc(list->rows, new_cap * sizeof(*grown));
		if (!grown)
			return;
		list->rows = grown;
		list->cap = new_cap;
	}
	list->rows[list->count++] = *row;
}

/**
 * Imprime os resultados exaustivos em formato CSV tabular alinhado diretamente em `stdout`
 * (fallback utilizado com `--summary` quando o plugin TUI não está disponível)
 */
static void
print_summary_stdout(const QsUiSummaryRow *const restrict rows, const size_t count)
{
	if (!rows || count == 0)
		return;

	size_t w_bm = strlen("benchmark");
	size_t w_ds = strlen("dataset");
	size_t w_var = strlen("variant");
	size_t w_cfg = strlen("config");

	for (size_t i = 0; i < count; i++) {
		const size_t lb = strlen(rows[i].benchmark);
		const size_t ld = strlen(rows[i].dataset);
		const size_t lv = strlen(rows[i].variant);
		char cfg_buf[128];
		const int lc = snprintf(cfg_buf, sizeof(cfg_buf), "%s/%s/M%zu/%s/%s/%zut", rows[i].partition, rows[i].pivot, rows[i].cutoff, rows[i].small_sort,
					rows[i].execution, rows[i].threads);
		if (lb > w_bm)
			w_bm = lb;
		if (ld > w_ds)
			w_ds = ld;
		if (lv > w_var)
			w_var = lv;
		if (lc > 0 && (size_t)lc > w_cfg)
			w_cfg = (size_t)lc;
	}

	printf("\n%-*s, %-*s, %-*s, %-*s, %10s, %4s, %2s, %3s, %5s, %11s, %10s, %10s, %10s, %10s, %10s, %10s, %12s, %12s, %5s, %7s, %10s, %16s\n", (int)w_bm,
	       "benchmark", (int)w_ds, "dataset", (int)w_var, "variant", (int)w_cfg, "config", "n", "reps", "ok", "dep", "max_d", "mean_ms", "stddev_ms",
	       "min_ms", "max_ms", "comps", "swaps", "moves", "cycles", "instrs", "ipc", "brmiss%", "l1d_miss", "jit_hash");

	for (size_t i = 0; i < count; i++) {
		const QsUiSummaryRow *const r = &rows[i];
		char cfg_buf[128];
		snprintf(cfg_buf, sizeof(cfg_buf), "%s/%s/M%zu/%s/%s/%zut", r->partition, r->pivot, r->cutoff, r->small_sort, r->execution, r->threads);
		printf("%-*s, %-*s, %-*s, %-*s, %10zu, %4zu, %2d, %3d, %5llu, %11.4f, %10.4f, %10.4f, %10.4f, %10llu, %10llu, %10llu, %12.0f, %12.0f, %5.2f, %6.2f%%, %10.0f, %016llx\n",
		       (int)w_bm, r->benchmark, (int)w_ds, r->dataset, (int)w_var, r->variant, (int)w_cfg, cfg_buf, r->n, r->repetitions, r->sorted_ok ? 1 : 0,
		       r->depth_exceeded ? 1 : 0, (unsigned long long)r->max_depth, r->mean_ns / 1e6, r->stddev_ns / 1e6, r->min_ns / 1e6, r->max_ns / 1e6,
		       (unsigned long long)r->comparisons, (unsigned long long)r->swaps, (unsigned long long)r->moves, r->mean_cycles, r->mean_instructions,
		       r->ipc, r->branch_miss_pct, r->mean_l1d_misses, (unsigned long long)r->jit_hash);
	}
	fflush(stdout);
}

static void
print_usage(const char *const restrict prog)
{
	fprintf(stderr,
		"Usage: %s [options] <simulation.qs> [more.qs ...]\n"
		"Options:\n"
		"  --summary, -S        Show interactive TUI summary (or formatted stdout table) at end\n"
		"  --no-tui             Force fallback to stderr progress bar\n"
		"  --headless, -q       Disable interactive progress UI\n"
		"  --no-jit             Use static built-in kernels even with custom flags\n"
		"  --dry-run, --check   Parse and validate .qs files without running\n"
		"  --sysinfo-csv <f>    Write host topology CSV to <f>\n"
		"  --sysinfo-tex <f>    Write host topology LaTeX table to <f>\n"
		"  --help, -h           Show this help message\n",
		prog);
}

/**
 * Analisa `sim_path` e executa todos os benchmarks declarados com telemetria e verificação
 *
 * @param sim_path Caminho do arquivo de simulação `.qs`
 * @param cli Opções de linha de comando ativas
 * @param host_info Topologia detectada do hospedeiro
 * @param jit_cache Cache compartilhado de módulos compilados sob demanda
 * @param ui Interface de progresso ativa, ou nulo no modo silencioso
 * @return Zero em sucesso, menos um em erro de leitura, análise ou alocação
 */
static int
run_simulation_file(const char *const restrict sim_path, const CliArgs *const restrict cli, const QsHostInfo *const restrict host_info,
		    QsJitCache *const restrict jit_cache, QsUi *const restrict ui, QsSummaryList *const restrict summary_out)
{
	QsSimPlan *const restrict plan = calloc(1, sizeof(*plan));
	if (!plan)
		return -1;

	if (qs_parse_file(sim_path, plan) != 0) {
		free(plan);
		return -1;
	}

	if (cli->dry_run) {
		qs_sim_plan_destroy(plan);
		free(plan);
		return 0;
	}

	if (plan->host.num_pin_cpus > 0)
		(void)qs_pin_current_thread(plan->host.pin_cpus[0]);
	else
		(void)qs_pin_current_thread(0);

	size_t max_threads = 1;
	for (size_t vi = 0; vi < plan->num_variants; vi++)
		if (plan->variants[vi].cfg.exec_mode == QS_EXEC_PARALLEL && plan->variants[vi].cfg.parallel_threshold > max_threads)
			max_threads = plan->variants[vi].cfg.parallel_threshold;

	QsThreadPool *const restrict pool = max_threads > 1 ? qs_threadpool_create(max_threads, plan->host.pin_cpus, plan->host.num_pin_cpus) : nullptr;

	const size_t llc_bytes = host_info->l3_bytes > 0 ? host_info->l3_bytes : (32ULL * 1024ULL * 1024ULL);
	QsMetricsCtx *const restrict metrics = qs_metrics_create(plan->host.enable_pmu, llc_bytes);
	if (!metrics) {
		qs_threadpool_destroy(pool);
		qs_sim_plan_destroy(plan);
		free(plan);
		return -1;
	}

	const size_t total_steps = count_plan_steps(plan);
	size_t completed_steps = 0;
	const size_t default_reps = plan->host.repetitions > 0 ? plan->host.repetitions : 5;
	const size_t warmup = plan->host.warmup;

	for (size_t bi = 0; bi < plan->num_benchmarks; bi++) {
		const QsBenchmarkSpec *const restrict bm = &plan->benchmarks[bi];
		const size_t reps = bm->repetitions > 0 ? bm->repetitions : default_reps;
		const bool bm_cold_cache = (bm->cold_cache_override >= 0) ? (bool)bm->cold_cache_override : plan->host.cold_cache;

		FILE *restrict csv_fp = nullptr;
		if (bm->output_csv[0] != '\0') {
			mkdir_parents(bm->output_csv);
			csv_fp = fopen(bm->output_csv, "w");
			if (csv_fp) {
				fprintf(csv_fp, "benchmark,dataset,variant,partition,pivot,cutoff,"
						"small_sort,execution,threads,n,repetitions,sorted_ok,"
						"depth_exceeded,max_depth,comparisons,swaps,moves,"
						"mean_ns,stddev_ns,min_ns,max_ns,mean_ms,mean_us,"
						"mean_cycles,mean_instructions,ipc,mean_branches,"
						"mean_branch_misses,branch_miss_pct,mean_l1d_misses,"
						"mean_llc_misses,jit_hash\n");
			}
		}

		for (size_t di = 0; di < bm->num_datasets; di++) {
			const char *const restrict ds_name = bm->dataset_names[di];
			const QsDatasetSpec *ds = nullptr;
			for (size_t k = 0; k < plan->num_datasets; k++) {
				if (strcmp(plan->datasets[k].name, ds_name) == 0) {
					ds = &plan->datasets[k];
					break;
				}
			}
			if (!ds)
				continue;

			const size_t default_sz = 1000;
			const size_t *const restrict sizes = ds->num_sizes > 0 ? ds->sizes : &default_sz;
			const size_t n_sizes = ds->num_sizes > 0 ? ds->num_sizes : 1;

			for (size_t si = 0; si < n_sizes; si++) {
				const size_t n = sizes[si];

				// Pré-gera vetores de entrada idênticos para comparar todas as variantes sobre os mesmos dados
				QsVec *const restrict rep_vecs = calloc(reps, sizeof(*rep_vecs));
				if (!rep_vecs)
					continue;

				bool gen_ok = true;
				for (size_t r = 0; r < reps; r++) {
					const uint64_t seed_override = (r == 0) ? 0 : (0x9E3779B97F4A7C15ULL * (r + 1));
					rep_vecs[r] = qs_vexpr_eval(ds->expr, n, plan, seed_override);
					if (n > 0 && !rep_vecs[r].data) {
						gen_ok = false;
						break;
					}
				}
				if (!gen_ok) {
					for (size_t r = 0; r < reps; r++)
						free(rep_vecs[r].data);
					free(rep_vecs);
					continue;
				}

				for (size_t vi = 0; vi < bm->num_variants; vi++) {
					const char *const restrict var_name = bm->variant_names[vi];
					const QsVariantSpec *var = nullptr;
					for (size_t k = 0; k < plan->num_variants; k++) {
						if (strcmp(plan->variants[k].name, var_name) == 0) {
							var = &plan->variants[k];
							break;
						}
					}
					if (!var)
						continue;

					const QsJitOptions jopts = cli->force_static_jit ? qs_jit_options_default() : var->jit;
					const QsJitModule *const restrict mod = qs_jit_acquire(jit_cache, &jopts);
					if (!mod)
						continue;

					QsConfig cfg = var->cfg;
					cfg.pool = pool;
					cfg.seed = 0xC0FFEE123456ULL;
					const size_t threads = (cfg.exec_mode == QS_EXEC_PARALLEL && cfg.parallel_threshold > 0) ? cfg.parallel_threshold : 1;

					// Executa passadas de aquecimento descartadas antes da medição cronometrada
					for (size_t w = 0; w < warmup; w++) {
						QsVec *const restrict work = qs_vec_clone(&rep_vecs[0]);
						if (work) {
							QsRunStats st = { 0 };
							(void)mod->run_clean(work->data, work->len, &cfg, &st);
							qs_vec_destroy(work);
						}
						completed_steps++;
					}

					double *const restrict ns_samples = calloc(reps, sizeof(double));
					double sum_ns = 0.0;
					double min_ns = 1e30;
					double max_ns = 0.0;
					double sum_cycles = 0.0;
					double sum_inst = 0.0;
					double sum_branches = 0.0;
					double sum_bmisses = 0.0;
					double sum_l1d = 0.0;
					double sum_llc = 0.0;
					uint64_t total_cmp = 0;
					uint64_t total_swp = 0;
					uint64_t total_mov = 0;
					uint64_t max_depth_obs = 0;
					bool all_sorted = true;
					bool any_depth_exceeded = false;

					for (size_t r = 0; r < reps; r++) {
						QsVec *const restrict work = qs_vec_clone(&rep_vecs[r]);
						if (!work)
							continue;

						if (bm_cold_cache)
							qs_metrics_thrash_cache(metrics);

						cfg.seed = 0xC0FFEE123456ULL + r;
						QsRunStats clean_st = { 0 };

						qs_metrics_begin(metrics);
						(void)mod->run_clean(work->data, work->len, &cfg, &clean_st);
						const QsPerfSnapshot snap = qs_metrics_end(metrics);

						if (clean_st.depth_limit_exceeded)
							any_depth_exceeded = true;
						if (clean_st.max_depth_reached > max_depth_obs)
							max_depth_obs = clean_st.max_depth_reached;

						if (!clean_st.depth_limit_exceeded &&
						    !qs_vec_verify(work->data, work->len, cfg.order, rep_vecs[r].multiset_hash)) {
							all_sorted = false;
							fprintf(stderr,
								"[error] sort verification failed: "
								"benchmark=%s dataset=%s variant=%s "
								"n=%zu rep=%zu\n",
								bm->name, ds->name, var->name, n, r);
						}
						qs_vec_destroy(work);

						// Segunda passada instrumentada para contagens exatas sem contaminar tempo nem PMU
						uint64_t rep_cmp = 0;
						uint64_t rep_swp = 0;
						uint64_t rep_mov = 0;
						if (bm->metrics_mask & (QS_METRIC_COMPARISONS | QS_METRIC_SWAPS | QS_METRIC_MOVES)) {
							QsVec *const restrict cwork = qs_vec_clone(&rep_vecs[r]);
							if (cwork) {
								cfg.seed = 0xC0FFEE123456ULL + r;
								QsRunStats cnt_st = { 0 };
								(void)mod->run_counted(cwork->data, cwork->len, &cfg, &cnt_st);
								rep_cmp = cnt_st.comparisons;
								rep_swp = cnt_st.swaps;
								rep_mov = cnt_st.moves;
								if (cnt_st.max_depth_reached > max_depth_obs)
									max_depth_obs = cnt_st.max_depth_reached;
								qs_vec_destroy(cwork);
							}
						}

						const double dns = (double)snap.monotonic_ns;
						if (ns_samples)
							ns_samples[r] = dns;
						sum_ns += dns;
						if (dns < min_ns)
							min_ns = dns;
						if (dns > max_ns)
							max_ns = dns;
						sum_cycles += (double)snap.cpu_cycles;
						sum_inst += (double)snap.instructions;
						sum_branches += (double)snap.branch_instructions;
						sum_bmisses += (double)snap.branch_misses;
						sum_l1d += (double)snap.l1d_misses;
						sum_llc += (double)snap.llc_misses;
						total_cmp += rep_cmp;
						total_swp += rep_swp;
						total_mov += rep_mov;

						completed_steps++;
						if (ui) {
							const int pin = plan->host.num_pin_cpus > 0 ? plan->host.pin_cpus[0] : 0;
							const QsUiTelemetry tel = {
								.benchmark_name = bm->name,
								.dataset_name = ds->name,
								.variant_name = var->name,
								.current_step = completed_steps,
								.total_steps = total_steps,
								.current_rep = r + 1,
								.total_reps = reps,
								.array_size = n,
								.active_threads = (uint32_t)threads,
								.pinned_cpu = pin,
								.last_time_ns = dns,
								.comparisons = rep_cmp,
								.swaps = rep_swp,
								.cycles = snap.cpu_cycles,
								.instructions = snap.instructions,
								.branch_misses = snap.branch_misses,
								.l1d_misses = snap.l1d_misses,
								.llc_misses = snap.llc_misses,
							};
							qs_ui_update(ui, &tel);
						}
					}

					const double mean_ns = sum_ns / (double)reps;
					double var_ns = 0.0;
					if (ns_samples && reps > 1) {
						for (size_t r = 0; r < reps; r++) {
							const double d = ns_samples[r] - mean_ns;
							var_ns += d * d;
						}
						var_ns /= (double)(reps - 1);
					}
					const double stddev_ns = sqrt(var_ns);
					free(ns_samples);

					const double mean_cyc = sum_cycles / (double)reps;
					const double mean_ins = sum_inst / (double)reps;
					const double ipc = mean_cyc > 0.0 ? (mean_ins / mean_cyc) : 0.0;
					const double mean_br = sum_branches / (double)reps;
					const double mean_bm = sum_bmisses / (double)reps;
					const double bm_pct = mean_br > 0.0 ? (100.0 * mean_bm / mean_br) : 0.0;

					if (csv_fp) {
						fprintf(csv_fp,
							"%s,%s,%s,%s,%s,%zu,%s,%s,%zu,%zu,%zu,"
							"%d,%d,%llu,%llu,%llu,%llu,"
							"%.2f,%.2f,%.2f,%.2f,%.6f,%.3f,"
							"%.1f,%.1f,%.3f,%.1f,%.1f,%.3f,%.1f,%.1f,"
							"%016llx\n",
							bm->name, ds->name, var->name, qs_partition_name(cfg.partition), qs_pivot_name(cfg.pivot), cfg.cutoff,
							qs_small_sort_name(cfg.small_sort), qs_exec_mode_name(cfg.exec_mode), threads, n, reps,
							all_sorted ? 1 : 0, any_depth_exceeded ? 1 : 0, (unsigned long long)max_depth_obs,
							(unsigned long long)(total_cmp / reps), (unsigned long long)(total_swp / reps),
							(unsigned long long)(total_mov / reps), mean_ns, stddev_ns, min_ns, max_ns, mean_ns / 1e6,
							mean_ns / 1e3, mean_cyc, mean_ins, ipc, mean_br, mean_bm, bm_pct, sum_l1d / (double)reps,
							sum_llc / (double)reps, (unsigned long long)mod->key_hash);
						fflush(csv_fp);
					}

					if (summary_out) {
						QsUiSummaryRow row = { 0 };
						snprintf(row.benchmark, sizeof(row.benchmark), "%s", bm->name);
						snprintf(row.dataset, sizeof(row.dataset), "%s", ds->name);
						snprintf(row.variant, sizeof(row.variant), "%s", var->name);
						snprintf(row.partition, sizeof(row.partition), "%s", qs_partition_name(cfg.partition));
						snprintf(row.pivot, sizeof(row.pivot), "%s", qs_pivot_name(cfg.pivot));
						snprintf(row.small_sort, sizeof(row.small_sort), "%s", qs_small_sort_name(cfg.small_sort));
						snprintf(row.execution, sizeof(row.execution), "%s", qs_exec_mode_name(cfg.exec_mode));
						row.cutoff = cfg.cutoff;
						row.threads = threads;
						row.n = n;
						row.repetitions = reps;
						row.sorted_ok = all_sorted;
						row.depth_exceeded = any_depth_exceeded;
						row.max_depth = max_depth_obs;
						row.comparisons = total_cmp / reps;
						row.swaps = total_swp / reps;
						row.moves = total_mov / reps;
						row.mean_ns = mean_ns;
						row.stddev_ns = stddev_ns;
						row.min_ns = min_ns;
						row.max_ns = max_ns;
						row.mean_cycles = mean_cyc;
						row.mean_instructions = mean_ins;
						row.ipc = ipc;
						row.mean_branches = mean_br;
						row.mean_branch_misses = mean_bm;
						row.branch_miss_pct = bm_pct;
						row.mean_l1d_misses = sum_l1d / (double)reps;
						row.mean_llc_misses = sum_llc / (double)reps;
						row.jit_hash = mod->key_hash;
						summary_list_push(summary_out, &row);
					}
				}

				for (size_t r = 0; r < reps; r++)
					free(rep_vecs[r].data);
				free(rep_vecs);
			}
		}

		if (csv_fp)
			fclose(csv_fp);
	}

	qs_metrics_destroy(metrics);
	qs_threadpool_destroy(pool);
	qs_sim_plan_destroy(plan);
	free(plan);
	return 0;
}

/**
 * Interpreta argumentos da CLI, exporta `sysinfo` opcional e executa os planos de simulação
 *
 * @param argc Quantidade de argumentos recebidos
 * @param argv Vetor de strings de argumentos
 * @return `EXIT_SUCCESS` quando todas as simulações concluem sem erro, `EXIT_FAILURE` caso contrário
 */
int
main(const int argc, char **const restrict argv)
{
	CliArgs cli = { 0 };
	const char **const restrict files = calloc((size_t)argc, sizeof(*files));
	if (!files)
		return EXIT_FAILURE;
	cli.files = files;

	for (int i = 1; i < argc; i++) {
		const char *const arg = argv[i];
		if (strcmp(arg, "--no-tui") == 0) {
			cli.no_tui = true;
		} else if (strcmp(arg, "--summary") == 0 || strcmp(arg, "-S") == 0) {
			cli.summary = true;
		} else if (strcmp(arg, "--headless") == 0 || strcmp(arg, "-q") == 0) {
			cli.headless = true;
		} else if (strcmp(arg, "--no-jit") == 0) {
			cli.force_static_jit = true;
		} else if (strcmp(arg, "--dry-run") == 0 || strcmp(arg, "--check") == 0) {
			cli.dry_run = true;
		} else if (strcmp(arg, "--sysinfo-csv") == 0 && i + 1 < argc) {
			cli.sysinfo_csv = argv[++i];
		} else if (strcmp(arg, "--sysinfo-tex") == 0 && i + 1 < argc) {
			cli.sysinfo_tex = argv[++i];
		} else if (strcmp(arg, "--help") == 0 || strcmp(arg, "-h") == 0) {
			print_usage(argv[0]);
			free(files);
			return EXIT_SUCCESS;
		} else if (arg[0] == '-') {
			fprintf(stderr, "Unknown option: %s\n", arg);
			print_usage(argv[0]);
			free(files);
			return EXIT_FAILURE;
		} else {
			cli.files[cli.n_files++] = arg;
		}
	}

	QsHostInfo host_info = { 0 };
	(void)qs_sysinfo_detect(&host_info);

	if (cli.sysinfo_csv) {
		mkdir_parents(cli.sysinfo_csv);
		(void)qs_sysinfo_write_csv(&host_info, cli.sysinfo_csv);
	}
	if (cli.sysinfo_tex) {
		mkdir_parents(cli.sysinfo_tex);
		(void)qs_sysinfo_write_latex(&host_info, cli.sysinfo_tex);
	}

	if (cli.n_files == 0) {
		if (cli.sysinfo_csv || cli.sysinfo_tex) {
			free(files);
			return EXIT_SUCCESS;
		}
		print_usage(argv[0]);
		free(files);
		return EXIT_FAILURE;
	}

	QsJitCache *const restrict jit_cache = qs_jit_cache_create("build/jit");
	if (!jit_cache) {
		free(files);
		return EXIT_FAILURE;
	}

	QsUi *const restrict ui = (!cli.headless && !cli.dry_run) ? qs_ui_create(0, !cli.no_tui, nullptr) : nullptr;

	QsSummaryList summary = { 0 };
	QsSummaryList *const summary_ptr = (cli.summary && !cli.dry_run) ? &summary : nullptr;

	int status = EXIT_SUCCESS;
	for (size_t i = 0; i < cli.n_files; i++)
		if (run_simulation_file(cli.files[i], &cli, &host_info, jit_cache, ui, summary_ptr) != 0)
			status = EXIT_FAILURE;

	bool shown_in_tui = false;
	if (ui) {
		qs_ui_finish(ui, "done");
		if (cli.summary && summary.count > 0)
			shown_in_tui = qs_ui_show_summary(ui, summary.rows, summary.count);
		qs_ui_destroy(ui);
	}
	if (cli.summary && summary.count > 0 && !shown_in_tui)
		print_summary_stdout(summary.rows, summary.count);

	free(summary.rows);
	qs_jit_cache_destroy(jit_cache);
	free(files);
	return status;
}