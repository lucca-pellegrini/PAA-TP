// SPDX-License-Identifier: ISC

export type PartitionKind = "hoare" | "lomuto" | "three_way" | "pdq";
export type PivotKind =
	"first" | "last" | "middle" | "random" | "median3" | "ninther";
export type SmallSortKind =
	"none" | "insertion" | "binary_insertion" | "shell" | "heapsort";
export type ExecModeKind =
	"recursive" | "tail_call" | "iterative" | "parallel";
export type OrderKind = "asc" | "desc";

export interface DemoHostConfig {
	cold_cache: boolean;
	repetitions: number;
	warmup: number;
	seed: number;
}

export interface DemoBenchmarkSpec {
	name: string;
	datasets: string[];
	variants: string[];
}

export interface DemoVariantSpec {
	name: string;
	partition: PartitionKind;
	pivot: PivotKind;
	small_sort: SmallSortKind;
	execution: ExecModeKind;
	order: OrderKind;
	cutoff: number;
	max_depth: number;
	threads: number;
	introsort_fallback: boolean;
	seed: number;
	cc: string;
	cflags: string;
	pragma_unroll_count: number;
	pragma_no_unroll: boolean;
	pragma_vectorize: boolean;
	pragma_no_vectorize: boolean;
}

export interface DemoDatasetSample {
	requested_n: number;
	effective_n: number;
	capped: boolean;
	data: number[];
}

export interface DemoDatasetSpec {
	name: string;
	samples: DemoDatasetSample[];
}

export interface DemoPlan {
	path: string;
	host: DemoHostConfig;
	benchmarks: DemoBenchmarkSpec[];
	variants: DemoVariantSpec[];
	datasets: DemoDatasetSpec[];
}

export const enum EventKind {
	Init = 0,
	Range = 1,
	Pivot = 2,
	Compare = 3,
	Swap = 4,
	Move = 5,
	SmallSort = 6,
	HeapsortFallback = 7,
	PdqShuffle = 8,
	PdqPartialOk = 9,
	SpawnTask = 10,
	Done = 11,
}

export interface StackInterval {
	low: number;
	high: number;
	depth: number;
	workerId: number;
	phase: string;
}

export interface TraceEvent {
	kind: EventKind;
	i: number;
	j: number;
	oldA: number;
	oldB: number;
	newA: number;
	newB: number;
	pivotIdx: number;
	pivotVal: number;
	low: number;
	high: number;
	depth: number;
	workerId: number;
	phase: string;
	comparisons: number;
	swaps: number;
	moves: number;
	badPartitions: number;
	heapsortFallbacks: number;
	depthExceeded: boolean;
	activeStack: StackInterval[];
}

export interface TraceKeyframe {
	step: number;
	arr: Int32Array;
	sortedMask: Uint8Array;
}

export interface VariantTrace {
	variant: DemoVariantSpec;
	initial: Int32Array;
	minVal: number;
	maxVal: number;
	events: TraceEvent[];
	keyframes: TraceKeyframe[];
	totalComparisons: number;
	totalSwaps: number;
	totalMoves: number;
	maxDepthReached: number;
	badPartitions: number;
	heapsortFallbacks: number;
	depthExceeded: boolean;
	truncated: boolean;
	nativeNs?: number;
}
