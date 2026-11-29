# Synthetic Demo Suite 2: Visualizable Mirror of simulations/extensions_pdq.qs
# Evaluates Hoare, Iterative, Bentley-McIlroy 3-Way, Ninther, PDQSort, and Parallel (4t / 6t)
# across random, repeated, organ_pipe, killer_med3, and 80% partial_sort workloads.
host {
	pin_cpus = [0, 1, 2, 3, 4, 5];
	cold_cache = false;
	repetitions = 1;
	warmup = 0;
}

dataset ext_random {
	sizes = [80, 48, 120, 160];
	expr = random(n, min=1, max=1000, seed=90001);
}

dataset ext_repeated {
	sizes = [80, 48, 120, 160];
	expr = repeated(n, unique=5, seed=90002);
}

dataset ext_organ_pipe {
	sizes = [80, 48, 120, 160];
	expr = organ_pipe(n);
}

dataset ext_killer_med3 {
	sizes = [80, 48, 120, 160];
	expr = adversarial_med3(n);
}

dataset ext_partial_80 {
	sizes = [80, 48, 120, 160];
	expr = random(n, min=1, max=1000, seed=90005) |> partial_sort(factor=0.80, order=asc, seed=90005);
}

variant hoare_med3 {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = tail_call;
}

variant hoare_iter {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = iterative;
}

variant three_way_med3 {
	partition = three_way;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = tail_call;
}

variant ninther_hybrid {
	partition = hoare;
	pivot = ninther;
	cutoff = 20;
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

variant parallel_4t {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = parallel;
	threads = 4;
}

variant parallel_6t {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = parallel;
	threads = 6;
}

benchmark extensions_pdq_demo {
	datasets = [ext_random, ext_repeated, ext_organ_pipe, ext_killer_med3, ext_partial_80];
	variants = [hoare_med3, hoare_iter, three_way_med3, ninther_hybrid, pdq_sort, parallel_4t, parallel_6t];
	metrics = [monotonic_ns, comparisons, swaps, moves];
}
