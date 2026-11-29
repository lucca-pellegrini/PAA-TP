// SPDX-License-Identifier: ISC

/**
 * Verified empirical metrics, code/DSL/assembly excerpts, and demo specs
 * grounded verbatim in report/main.tex and report/data/values.tex.
 */

export const GITHUB_URL = "https://github.com/lucca-pellegrini/PAA-TP";

export interface CalibrationPoint {
	m: number;
	ms: number;
	highlight?: boolean;
}

/** Empirical cutoff calibration M in [0..64] for random N = 50,000 (report/data/values.tex + calibration_m.csv). */
export const CALIBRATION_RANDOM_50K: readonly CalibrationPoint[] = [
	{ m: 0, ms: 2.6331 },
	{ m: 4, ms: 2.412 },
	{ m: 8, ms: 2.295 },
	{ m: 10, ms: 2.248 },
	{ m: 12, ms: 2.212 },
	{ m: 16, ms: 2.1804 },
	{ m: 20, ms: 2.125 },
	{ m: 24, ms: 2.088 },
	{ m: 30, ms: 2.049 },
	{ m: 40, ms: 2.028 },
	{ m: 50, ms: 2.0138, highlight: true },
	{ m: 64, ms: 2.021 },
];

export interface TpMatrixRow {
	workload: string;
	nLabel: string;
	tradMs: string;
	hybMs: string;
	medMs: string;
	fixedMs: string;
	guard: string;
	highlight?: "good" | "warn" | "danger";
}

/** Canonical TP performance matrix (report/main.tex Table 2 & report/data/values.tex). */
export const TP_OFFICIAL_ROWS: readonly TpMatrixRow[] = [
	{
		workload: "Aleatória",
		nLabel: "50k",
		tradMs: "3,10 ms",
		hybMs: "2,00 ms",
		medMs: "2,06 ms",
		fixedMs: "2,57 ms",
		guard: "Não",
		highlight: "good",
	},
	{
		workload: "Ordenada",
		nLabel: "30k",
		tradMs: "0,26 ms",
		hybMs: "0,21 ms",
		medMs: "0,17 ms",
		fixedMs: "53,31 ms†",
		guard: "Fixo† (208×)",
		highlight: "danger",
	},
	{
		workload: "Invertida",
		nLabel: "30k",
		tradMs: "0,26 ms",
		hybMs: "0,21 ms",
		medMs: "0,18 ms",
		fixedMs: "52,84 ms†",
		guard: "Fixo†",
		highlight: "danger",
	},
	{
		workload: "Repetidas (k=10)",
		nLabel: "50k",
		tradMs: "1,05 ms",
		hybMs: "0,82 ms",
		medMs: "0,85 ms",
		fixedMs: "1,07 ms",
		guard: "Não",
		highlight: "good",
	},
	{
		workload: "McIlroy Killer",
		nLabel: "30k",
		tradMs: "48,97 ms†",
		hybMs: "48,98 ms†",
		medMs: "48,94 ms†",
		fixedMs: "35,36 ms†",
		guard: "Todos† (16×)",
		highlight: "warn",
	},
];

export interface JitAppendixRow {
	variant: string;
	randMs: number;
	randInstM: number;
	randIpc: number;
	randBrPct: number;
	sortMs: number;
	sortIpc: number;
	sortBrPct: number;
	note: string;
}

/** Appendix A JIT table at N = 100,000 (report/main.tex Table 3 & values.tex). */
export const JIT_APPENDIX_100K: readonly JitAppendixRow[] = [
	{
		variant: "-O1",
		randMs: 4.9421,
		randInstM: 27.38,
		randIpc: 1.24,
		randBrPct: 19.52,
		sortMs: 0.7613,
		sortIpc: 5.14,
		sortBrPct: 0.26,
		note: "+7,4% vs base",
	},
	{
		variant: "-O2",
		randMs: 4.8934,
		randInstM: 27.74,
		randIpc: 1.27,
		randBrPct: 19.49,
		sortMs: 0.7591,
		sortIpc: 5.19,
		sortBrPct: 0.26,
		note: "+6,3% vs base",
	},
	{
		variant: "-O3 -march=native",
		randMs: 4.6035,
		randInstM: 23.27,
		randIpc: 1.14,
		randBrPct: 13.18,
		sortMs: 0.7442,
		sortIpc: 4.37,
		sortBrPct: 0.13,
		note: "Base nativa",
	},
	{
		variant: "pragma no_unroll",
		randMs: 4.8949,
		randInstM: 27.73,
		randIpc: 1.27,
		randBrPct: 19.52,
		sortMs: 0.7772,
		sortIpc: 5.07,
		sortBrPct: 0.22,
		note: "Código enxuto",
	},
	{
		variant: "pragma unroll(4)",
		randMs: 5.1932,
		randInstM: 29.09,
		randIpc: 1.26,
		randBrPct: 18.24,
		sortMs: 0.7701,
		sortIpc: 4.92,
		sortBrPct: 0.14,
		note: "PIORA +12,8%!",
	},
	{
		variant: "pragma no_vec",
		randMs: 4.9033,
		randInstM: 27.9,
		randIpc: 1.28,
		randBrPct: 20.03,
		sortMs: 0.7618,
		sortIpc: 5.22,
		sortBrPct: 0.22,
		note: "Δ < 2% (ruído)",
	},
];

export interface DemoSpec {
	id: string;
	title: string;
	file: string;
	subtitle: string;
	args: string[];
	datasetsHint: string;
}

/** Live demos spawned directly from Slide 9 via suspend() -> Bun.spawnSync -> resume(). */
export const LIVE_DEMOS: readonly DemoSpec[] = [
	{
		id: "cal",
		title: "1. Calibração do Limiar M",
		file: "simulations/calibration_m.qs",
		subtitle: "M ∈ {0, 4, 8, …, 50, 64} — efeito do Insertion Sort na base recursiva",
		args: [
			"--race",
			"--max-n",
			"128",
			"simulations/calibration_m.qs",
		],
		datasetsHint:
			"cal_random · cal_partial (0,5) · cal_repeated (k=100)",
	},
	{
		id: "tp",
		title: "2. Matriz Oficial do TP",
		file: "simulations/tp_official.qs",
		subtitle: "trad · trad_fixed (pior caso!) · hybrid · hybrid_med3",
		args: [
			"--race",
			"--max-n",
			"128",
			"simulations/tp_official.qs",
		],
		datasetsHint:
			"random · sorted · reverse · repeated · worst_case_med3",
	},
	{
		id: "ext",
		title: "3. Extensões: 3-Way, PDQSort, Ninther & Paralelo",
		file: "simulations/extensions_pdq.qs",
		subtitle: "hoare_med3 · three_way · ninther · pdq_sort · parallel_4t/6t",
		args: [
			"--race",
			"--max-n",
			"128",
			"simulations/extensions_pdq.qs",
		],
		datasetsHint:
			"ext_random · ext_repeated (k=5) · ext_organ_pipe · ext_killer_med3 · ext_partial_80",
	},
	{
		id: "jit",
		title: "4. Bônus: Compilação Dinâmica JIT (.so / .s)",
		file: "simulations/jit_assembly.qs",
		subtitle: "-O1 · -O2 · -O3 -march=native · unroll(4) · no_vec (aperte 'j' no demo!)",
		args: [
			"--race",
			"--max-n",
			"128",
			"simulations/jit_assembly.qs",
		],
		datasetsHint: "jit_random · jit_sorted",
	},
];

// Real excerpts from codebase and report Appendices B & C

export const SNIPPET_MAIN_ORCHESTRATOR: readonly string[] = [
	"// src/main.c — Orquestração completa em 2 Passagens (run_plan)",
	"rep_vecs[r] = qs_vexpr_eval(ds->expr, n, plan, seed_override); // vetores idênticos",
	"const QsJitModule *const restrict mod = qs_jit_acquire(jit_cache, &jopts);",
	"for (size_t w = 0; w < warmup; w++)                             // aquecimento descartado",
	"    mod->run_clean(work->data, work->len, &cfg, &st);",
	"for (size_t r = 0; r < reps; r++) {",
	"    QsVec *const restrict work = qs_vec_clone(&rep_vecs[r]);    // cópia isolada",
	"    if (bm_cold_cache) qs_metrics_thrash_cache(metrics);        // expurgo 64 MiB (2×LLC)",
	"    qs_metrics_begin(metrics);                                  // zera PMU + relógio ns",
	"    mod->run_clean(work->data, work->len, &cfg, &clean_st);     // 1ª PASSADA LIMPA",
	"    const QsPerfSnapshot snap = qs_metrics_end(metrics);        // ns, cycles, IPC, br-miss",
	"    qs_vec_verify(work->data, work->len, cfg.order, hash);      // is_sorted + checksum 64b",
	"    // 2ª PASSADA CONTADA: cópia idêntica → cmp, swaps, moves sem contaminar tempo/PMU",
	"    mod->run_counted(cnt_work->data, cnt_work->len, &cfg, &cnt_st);",
	"}",
];

export const SNIPPET_KERNEL_EXEC: readonly string[] = [
	"// src/quicksort_kernel.c — Motor Dual-Pass (const bool count_ops)",
	"[[gnu::always_inline]] static inline bool",
	"qs_cmp_lt(const int a, const int b, const QsOrder order,",
	"          QsRunStats *const restrict stats, const bool count_ops) {",
	"    if (count_ops) stats->comparisons++;       // removido em compile-time p/ false!",
	"    return (order == QS_ORDER_ASC) ? (a < b) : (a > b);",
	"}",
	"// Caso base híbrido (n ≤ M) + salvaguarda de profundidade / Introsort:",
	"if (len <= cfg->cutoff)    { qs_run_small_sort(...); return true; }",
	"if (depth >= cfg->max_depth) { qs_heapsort(...);     return true; }",
	"// Despacho unificado (Hoare / Lomuto / 3-Way / PDQ) + QS_LOOP_PRAGMA JIT:",
	"const QsPartResult res = qs_partition_range(arr, low, high, ..., false);",
	"// 4 modos: qs_rec_clean | qs_tail_clean (pilha O(log n)) | qs_iter | qs_parallel",
];

export const SNIPPET_METRICS_H: readonly string[] = [
	"// include/metrics.h — Telemetria limpa + Cache Frio 2×LLC",
	"typedef struct QsPerfSnapshot {",
	"    uint64_t monotonic_ns;        // CLOCK_MONOTONIC (ns)",
	"    uint64_t cpu_cycles;          // PMU cycles (user-only)",
	"    uint64_t instructions;        // PMU retired insts → IPC",
	"    uint64_t branch_instructions; // Desvios executados",
	"    uint64_t branch_misses;       // Erros de predição (14-19 cyc)",
	"    uint64_t l1d_misses;          // Faltas de cache L1d (32 KiB)",
	"    bool     pmu_available;",
	"} QsPerfSnapshot;",
	"",
	"// Expurga 2×LLC (64 MiB no Ryzen 5 5600X) antes de cada medição",
	"void qs_metrics_thrash_cache(QsMetricsCtx *restrict ctx);",
	"void qs_metrics_begin(QsMetricsCtx *restrict ctx);",
	"QsPerfSnapshot qs_metrics_end(QsMetricsCtx *restrict ctx);",
];

export const SNIPPET_DSL_ALGEBRA: readonly string[] = [
	"// Apêndice C — Linguagem .qs (Flex + Bison reentrante)",
	"host { pin_cpus = [0, 1, 2, 3]; cold_cache = true; repetitions = 5; }",
	"",
	"let head_asc  = sorted(500, order=asc, step=1);",
	"let tail_desc = ~sorted(500, order=asc, step=2);     // Inversão (~)",
	"let noisy_mid = random(500, min=-100, max=100, seed=77);",
	"",
	"dataset composicao_hibrida {",
	"    sizes = [1000, 50000];",
	"    expr  = (head_asc ++ noisy_mid ++ tail_desc)[250..1250]",
	"            |> partial_sort(factor=0.80, order=asc, seed=90005);",
	"}",
	"// Operadores: ++ concat | ** intercalar | ^ blend | ~ inv | [a..b]",
	"variant pdq_sort { partition = pdq; pivot = ninther; cutoff = 24; }",
	"benchmark estudo { datasets = [composicao_hibrida]; variants = [pdq_sort]; }",
];

export const SNIPPET_JIT_KERNEL: readonly string[] = [
	"// include/quicksort.h + include/jit.h — Dual-Pass & JIT dlopen",
	"typedef bool (*QsKernelFn)(int *restrict arr, size_t n,",
	"    const QsConfig *restrict cfg, QsRunStats *restrict stats);",
	"",
	"// Passada 1 (limpa): 0 contadores em software → PMU pura",
	"bool qs_run_clean  (int *restrict arr, size_t n, const QsConfig *restrict cfg, ...);",
	"// Passada 2 (contada): cópia idêntica → cmp, swaps, moves exatos",
	"bool qs_run_counted(int *restrict arr, size_t n, const QsConfig *restrict cfg, ...);",
	"",
	"typedef struct QsJitModule {",
	"    void      *dl_handle;          // nullptr no fast-path estático (PGO)",
	"    QsKernelFn run_clean, run_counted; // dlsym() sob demanda",
	"    uint64_t   key_hash;           // FNV-1a(cc + cflags + pragmas)",
	"    char       so_path[256], asm_path[256]; // build/jit/<hash>.{so,s}",
	"} QsJitModule;",
];

export const ASM_SCALAR_LINES: readonly string[] = [
	".LBB4_312: ; Hoare left scan (-O3 -march=native)",
	"  mov   ecx, dword ptr [rbx + 4*r15] ; elem = arr[i]",
	"  xor   esi, esi                     ; zera reg (0 cyc)",
	"  xor   edi, edi",
	"  cmp   ecx, eax                     ; elem vs pivot",
	"  setl  sil                          ; sil = (elem < p)",
	"  setg  dil                          ; dil = (elem > p)",
	"  test  edx, edx                     ; ASC ou DESC?",
	"  cmove edi, esi                     ; SEM SALTO! (1368 cmov)",
	"  inc   r15                          ; i++",
	"  test  dil, dil",
	"  jne   .LBB4_312                    ; único salto de dado",
];

export const ASM_UNROLL4_LINES: readonly string[] = [
	".LBB4_317: ; Hoare desenrolado 4x (pragma unroll(4))",
	"  mov   edx, [rbx + 4*rcx + 4]       ; réplica 1",
	"  cmp   edx, eax ; setl/setg/cmove",
	"  cmp   r8b, 1",
	"  jne   .LBB4_322                    ; saída antecipada #1!",
	"  mov   edx, [rbx + 4*rcx + 8]       ; réplica 2",
	"  ; ... cmp/setl/setg/cmove ...",
	"  jne   .LBB4_323                    ; saída antecipada #2!",
	"  mov   edx, [rbx + 4*rcx + 12]      ; réplica 3",
	"  jne   .LBB4_324                    ; saída antecipada #3!",
	"  mov   edx, [rbx + 4*rcx + 16]      ; réplica 4",
	"  add   r13, 4 ; add rcx, 4 ; jne .LBB4_317",
];

export const ASM_SIMD_AVX2_LINES: readonly string[] = [
	".LBB4_579: ; Inserção Binária (qs_tail_clean — AVX2 256-bit)",
	"  vmovups ymm0, [rsi + 4*r12 - 100]  ; carrega 8 ints",
	"  vmovups ymm1, [rsi + 4*r12 - 68]   ; carrega 8 ints",
	"  vmovups ymm2, [rsi + 4*r12 - 36]   ; carrega 8 ints",
	"  vmovups ymm3, [rsi + 4*r12 - 4]    ; carrega 8 ints",
	"  vmovups [rsi + 4*r12],      ymm3   ; desloca 128 B/iter!",
	"  vmovups [rsi + 4*r12 - 32], ymm2",
	"  vmovups [rsi + 4*r12 - 64], ymm1",
	"  vmovups [rsi + 4*r12 - 96], ymm0",
	"  add     r12, -32 ; cmp r15, r12 ; jne .LBB4_579",
];

export const ASM_NOVEC_LINES: readonly string[] = [
	".LBB4_577: ; Mesmo laço com -fno-vectorize -fno-slp-vectorize",
	"  mov   ebp, dword ptr [rsi + 4*rbx - 4] ; 1 int (4 B)",
	"  mov   dword ptr [rsi + 4*rbx], ebp     ; desloca 4 B",
	"  dec   rbx                              ; j--",
	"  cmp   r14, rbx",
	"  jne   .LBB4_577",
	"",
	"  ; Total de instruções AVX2 (256-bit) no módulo:",
	"  ;   -O3 -march=native : 173 instruções YMM",
	"  ;   pragma no_vec     :  12 instruções residuais",
	"  ;   pragma vectorize  : 480 avisos de impossibilidade",
	"  ;   Impacto no tempo  : Δ < 2% (partição domina!)",
];
