# Synthetic Demo Suite 3: Visualizable Mirror of simulations/jit_assembly.qs
# Compares compiler optimization flags (-O1, -O2, -O3 -march=native) and loop pragmas
# (no_unroll, unroll(4), no_vectorize) on visualizable random and sorted datasets.
host {
	pin_cpus = [0];
	cold_cache = false;
	repetitions = 1;
	warmup = 0;
}

dataset jit_random {
	sizes = [80, 48, 120, 160];
	expr = random(n, min=1, max=1000, seed=70001);
}

dataset jit_sorted {
	sizes = [80, 48, 120, 160];
	expr = sorted(n, order=asc);
}

variant cflags_O1 {
	partition = hoare;
	pivot = median3;
	cutoff = 16;
	small_sort = insertion;
	execution = tail_call;
	cflags = "-O1";
}

variant cflags_O2 {
	partition = hoare;
	pivot = median3;
	cutoff = 16;
	small_sort = insertion;
	execution = tail_call;
	cflags = "-O2";
}

variant cflags_O3_native {
	partition = hoare;
	pivot = median3;
	cutoff = 16;
	small_sort = insertion;
	execution = tail_call;
	cflags = "-O3 -march=native";
}

variant pragma_no_unroll {
	partition = hoare;
	pivot = median3;
	cutoff = 16;
	small_sort = insertion;
	execution = tail_call;
	cflags = "-O3 -march=native -fno-unroll-loops";
	pragmas = ["no_unroll"];
}

variant pragma_unroll_4 {
	partition = hoare;
	pivot = median3;
	cutoff = 16;
	small_sort = insertion;
	execution = tail_call;
	cflags = "-O3 -march=native -funroll-loops";
	pragmas = ["unroll(4)"];
}

variant pragma_no_vec {
	partition = hoare;
	pivot = median3;
	cutoff = 16;
	small_sort = insertion;
	execution = tail_call;
	cflags = "-O3 -march=native -fno-vectorize -fno-slp-vectorize";
	pragmas = ["no_vectorize"];
}

benchmark jit_assembly_demo {
	datasets = [jit_random, jit_sorted];
	variants = [cflags_O1, cflags_O2, cflags_O3_native, pragma_no_unroll, pragma_unroll_4, pragma_no_vec];
	metrics = [monotonic_ns, comparisons, swaps, moves];
}
