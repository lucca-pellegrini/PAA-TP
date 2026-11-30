# ==============================================================================
# 00_defesa_playground.qs — Guia Interativo da DSL (.qs) para Defesa Prática
# ==============================================================================
#
# Como executar durante a apresentacao / defesa:
#   mise run qs simulations/00_defesa_playground.qs
#   ./quicksort --summary simulations/00_defesa_playground.qs
#   ./quicksort --summary --no-tui simulations/00_defesa_playground.qs
#
# Visualizacao passo a passo (OpenTUI):
#   mise run demo -- simulations/00_defesa_playground.qs
#
# Comentarios aceitos pela gramatica Flex/Bison: `# ...`, `// ...` e `/* ... */`.
# Identificadores sao normalizados (maiusculas/minusculas e `-`/`_` equivalem).
# ==============================================================================

# ------------------------------------------------------------------------------
# 1. BLOCO `host`: Controle de isolamento, cache frio, PMU e repeticoes
# ------------------------------------------------------------------------------
# Opcoes disponiveis:
#   pin_cpus    = [0, 1, 2, 3];  // Nucleos fixados via sched_setaffinity()
#   cold_cache  = true | false;  // Expurgo de 2xLLC (64 MiB) antes de cada passada
#   enable_pmu  = true | false;  // Contadores de hardware Linux perf_event_open
#   repetitions = 5;             // Repeticoes cronometradas por configuracao
#   warmup      = 1;             // Passadas de aquecimento descartadas
#   seed        = 2026;          // Semente padrao do PRNG xoshiro256**
host {
	pin_cpus = [0, 1, 2, 3];
	cold_cache = true;
	enable_pmu = true;
	repetitions = 5;
	warmup = 1;
	seed = 2026;
}

# ------------------------------------------------------------------------------
# 2. VINCULACOES `let` E ALGEBRA VETORIAL (composicao declarativa de entradas)
# ------------------------------------------------------------------------------
# Geradores nativos disponiveis (use `n` para adaptar ao tamanho de `sizes`):
#   random(n, min=0, max=1000000, seed=42)  -> distribuicao uniforme de inteiros
#   sorted(n, order=asc|desc, step=1)       -> sequencia estritamente ordenada
#   reverse(n, step=1)                      -> sequencia decrescente
#   repeated(n, unique=10, seed=42)         -> alta multiplicidade (k chaves)
#   constant(n, value=7)                    -> todos os elementos iguais
#   organ_pipe(n)                           -> cresce ate o meio e decresce
#   sawtooth(n, period=32)                  -> ondas periodicas (dente de serra)
#   adversarial_med3(n)                     -> vetor assassino de McIlroy (med3)
#
# Operadores algebricos (da maior para a menor precedencia):
#   expr[a..b]   -> fatiamento (slice) do intervalo [a, b)
#   ~expr        -> inversao pontual (espelhamento do vetor)
#   a ^ b        -> mistura estocastica (blend) elemento a elemento
#   a ** b       -> intercalacao alternada (interleave) de a e b
#   a ++ b       -> concatenacao sequencial de a seguido de b
#   expr |> partial_sort(factor=0.8, order=asc|desc, seed=42)
#                -> ordenacao parcial continua (0.0 = aleatorio, 1.0 = ordenado)

let metade_ordenada = sorted(2500, order=asc, step=1);
let metade_reversa  = ~sorted(2500, order=asc, step=2);
let ruido_local     = random(2500, min=-500, max=500, seed=77);

# ------------------------------------------------------------------------------
# 3. BLOCOS `dataset`: Massas de teste (edite `sizes` ou descomente extras)
# ------------------------------------------------------------------------------
dataset aleatorio {
	sizes = [2000, 10000, 30000];
	expr = random(n, min=0, max=1000000, seed=42001);
}

dataset ordenado {
	sizes = [2000, 10000, 30000];
	expr = sorted(n, order=asc, step=1);
}

dataset invertido {
	sizes = [2000, 10000, 30000];
	expr = reverse(n, step=1);
}

dataset repetido_k5 {
	sizes = [2000, 10000, 30000];
	expr = repeated(n, unique=5, seed=42004);
}

dataset adversario_mcilroy {
	sizes = [2000, 10000, 30000];
	expr = adversarial_med3(n);
}

# Exemplo usando ordenacao parcial via pipe `|>` (fator 0.80 = 80% ordenado):
dataset parcial_80 {
	sizes = [2000, 10000, 30000];
	expr = random(n, min=0, max=1000000, seed=90005)
	       |> partial_sort(factor=0.80, order=asc, seed=90005);
}

# Exemplo combinando operadores algebricos (`let`, `++`, `**`, `^`, `~`, slice):
# (Para ativar, adicione `composto_algebra` na lista `datasets` do benchmark.)
dataset composto_algebra {
	sizes = [5000];
	expr = (metade_ordenada ++ (ruido_local ^ metade_reversa))[0..5000];
}

# Outros geradores prontos para testar ao vivo (basta incluir no benchmark):
dataset tubo_de_orgao {
	sizes = [2000, 10000, 30000];
	expr = organ_pipe(n);
}

dataset dente_de_serra {
	sizes = [2000, 10000, 30000];
	expr = sawtooth(n, period=64);
}

dataset constante {
	sizes = [2000, 10000, 30000];
	expr = constant(n, value=42);
}

# ------------------------------------------------------------------------------
# 4. BLOCOS `variant`: Algoritmos, cortes, paralelismo e compilacao JIT
# ------------------------------------------------------------------------------
# Todos os campos aceitos em `variant`:
#   partition       = hoare | lomuto | three_way | pdq;
#   pivot           = first | last | middle | random | median3 | ninther;
#   cutoff          = 0 .. N;      // Limiar M para chamar `small_sort`
#   small_sort      = none | insertion | binary_insertion | shell | heapsort;
#   execution       = recursive | tail_call | iterative | parallel;
#   threads         = 1 .. N;      // Numero de workers (usado se execution=parallel)
#   max_depth       = 4096;        // Teto de profundidade -> fallback p/ Heapsort
#   cflags          = "-O3 -march=native";  // Aciona JIT dinamico (.so) se custom
#   pragmas         = ["unroll(4)", "no_unroll", "vectorize", "no_vectorize"];
#   emit_asm        = true | false;         // Salva listagem .s em build/jit/
#   force_recompile = true | false;         // Ignora cache JIT em disco

# --- Variantes obrigatorias do TP ---
variant trad_centro {
	partition = hoare;
	pivot = middle;
	cutoff = 0;
	small_sort = none;
	execution = recursive;
	max_depth = 4096;
}

variant trad_pivo_fixo {
	partition = hoare;
	pivot = first;
	cutoff = 0;
	small_sort = none;
	execution = recursive;
	max_depth = 4096;
}

variant hibrido_m50 {
	partition = hoare;
	pivot = middle;
	cutoff = 50;
	small_sort = insertion;
	execution = recursive;
	max_depth = 4096;
}

variant hibrido_med3 {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = recursive;
	max_depth = 4096;
}

# --- Extensoes avancadas ---
variant three_way_med3 {
	partition = three_way;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = tail_call;
}

variant pdq_sort {
	partition = pdq;
	pivot = ninther;
	cutoff = 24;
	small_sort = insertion;
	execution = tail_call;
}

variant paralelo_4t {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = parallel;
	threads = 4;
}

# --- Variantes extras prontas para habilitar rapidamente durante a defesa ---
variant iterativo_heap {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = binary_insertion;
	execution = iterative;
}

variant lomuto_shell {
	partition = lomuto;
	pivot = median3;
	cutoff = 32;
	small_sort = shell;
	execution = tail_call;
	max_depth = 4096;
}

# Exemplo de compilacao dinamica sob demanda (JIT via clang -> .so + .s):
variant jit_unroll4 {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = tail_call;
	cflags = "-O3 -march=native -funroll-loops";
	pragmas = ["unroll(4)"];
	emit_asm = true;
}

# ------------------------------------------------------------------------------
# 5. BLOCO `benchmark`: Cruzamento de massas, variantes e metricas coletadas
# ------------------------------------------------------------------------------
# Metricas disponiveis:
#   monotonic_ns, comparisons, swaps, moves,
#   cycles, instructions, branches, branch_misses, l1d_misses, llc_misses
#   (ou atalho `all` para habilitar todas)
#
# Opcoes opcionais de sobrescrita neste bloco:
#   repetitions = 10;
#   cold_cache  = false;
#   output_csv  = "build/defesa_resultado.csv";  // Descomente se quiser salvar CSV
#   emit_asm    = true;
benchmark defesa_ao_vivo {
	datasets = [
		aleatorio,
		ordenado,
		invertido,
		repetido_k5,
		adversario_mcilroy,
		parcial_80
	];
	variants = [
		trad_centro,
		trad_pivo_fixo,
		hibrido_m50,
		hibrido_med3,
		three_way_med3,
		pdq_sort,
		paralelo_4t
	];
	metrics = [
		monotonic_ns,
		comparisons,
		swaps,
		moves,
		cycles,
		instructions,
		branches,
		branch_misses,
		l1d_misses
	];
}
