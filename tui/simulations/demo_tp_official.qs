# Synthetic Demo Suite 1: Visualizable Mirror of simulations/tp_official.qs
# Compares Traditional, Traditional (fixed pivot), Hybrid (M=50), and Hybrid + Median-of-Three
# across random, sorted, reverse, repeated, and worst_case_med3 workloads at visual sizes.
host {
	pin_cpus = [0];
	cold_cache = false;
	repetitions = 1;
	warmup = 0;
}

dataset random {
	sizes = [80, 48, 120, 160];
	expr = random(n, min=1, max=1000, seed=42001);
}

dataset sorted {
	sizes = [80, 48, 120, 160];
	expr = sorted(n, order=asc, step=1);
}

dataset reverse {
	sizes = [80, 48, 120, 160];
	expr = reverse(n, step=1);
}

dataset repeated {
	sizes = [80, 48, 120, 160];
	expr = repeated(n, unique=10, seed=42004);
}

dataset worst_case_med3 {
	sizes = [80, 48, 120, 160];
	expr = adversarial_med3(n);
}

variant trad {
	partition = hoare;
	pivot = middle;
	cutoff = 0;
	small_sort = none;
	execution = recursive;
	max_depth = 4096;
}

variant trad_fixed {
	partition = hoare;
	pivot = first;
	cutoff = 0;
	small_sort = none;
	execution = recursive;
	max_depth = 4096;
}

variant hybrid {
	partition = hoare;
	pivot = middle;
	cutoff = 50;
	small_sort = insertion;
	execution = recursive;
	max_depth = 4096;
}

variant hybrid_med3 {
	partition = hoare;
	pivot = median3;
	cutoff = 50;
	small_sort = insertion;
	execution = recursive;
	max_depth = 4096;
}

benchmark tp_official_demo {
	datasets = [random, sorted, reverse, repeated, worst_case_med3];
	variants = [trad, trad_fixed, hybrid, hybrid_med3];
	metrics = [monotonic_ns, comparisons, swaps, moves];
}
