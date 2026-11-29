// SPDX-License-Identifier: ISC

import {
	EventKind,
	type DemoVariantSpec,
	type OrderKind,
	type StackInterval,
	type TraceEvent,
	type TraceKeyframe,
	type VariantTrace,
} from "./types.ts";

const MASK64 = 0xffffffffffffffffn;
const MAX_EVENTS = 120_000;
const KEYFRAME_STRIDE = 128;

class Xoshiro256 {
	private s0 = 0n;
	private s1 = 0n;
	private s2 = 0n;
	private s3 = 0n;

	constructor(seed: bigint) {
		let sm = seed & MASK64;
		const nextSm = (): bigint => {
			sm = (sm + 0x9e3779b97f4a7c15n) & MASK64;
			let z = sm;
			z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
			z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
			return (z ^ (z >> 31n)) & MASK64;
		};
		this.s0 = nextSm();
		this.s1 = nextSm();
		this.s2 = nextSm();
		this.s3 = nextSm();
	}

	private rotl(x: bigint, k: bigint): bigint {
		return ((x << k) | (x >> (64n - k))) & MASK64;
	}

	nextU64(): bigint {
		const result =
			(this.rotl((this.s1 * 5n) & MASK64, 7n) * 9n) & MASK64;
		const t = (this.s1 << 17n) & MASK64;
		this.s2 ^= this.s0;
		this.s3 ^= this.s1;
		this.s1 ^= this.s2;
		this.s0 ^= this.s3;
		this.s2 ^= t;
		this.s3 = this.rotl(this.s3, 45n);
		return result;
	}

	bounded(bound: number): number {
		if (bound <= 1) return 0;
		const b = BigInt(bound);
		const threshold = ((0n - b) & MASK64) % b;
		for (;;) {
			const r = this.nextU64();
			if (r >= threshold) return Number(r % b);
		}
	}
}

interface PartResult {
	l1: number;
	h1: number;
	hasLeft: boolean;
	l2: number;
	h2: number;
	hasRight: boolean;
}

function floorLog2(n: number): number {
	let log = 0;
	let v = n;
	while (v > 1) {
		v >>= 1;
		log++;
	}
	return log;
}

class TraceRecorder {
	readonly arr: Int32Array;
	readonly initial: Int32Array;
	readonly sortedMask: Uint8Array;
	readonly variant: DemoVariantSpec;
	readonly events: TraceEvent[] = [];
	readonly keyframes: TraceKeyframe[] = [];

	comparisons = 0;
	swaps = 0;
	moves = 0;
	maxDepthReached = 0;
	badPartitions = 0;
	heapsortFallbacks = 0;
	depthExceeded = false;
	truncated = false;

	private stack: StackInterval[] = [];
	private curLow = 0;
	private curHigh = 0;
	private curDepth = 0;
	private curWorker = 0;
	private curPhase = "init";
	private curPivotIdx = -1;
	private curPivotVal = 0;

	readonly introsortLimit: number;
	readonly badAllowed: number;

	constructor(variant: DemoVariantSpec, input: number[]) {
		this.variant = variant;
		this.initial = Int32Array.from(input);
		this.arr = Int32Array.from(input);
		this.sortedMask = new Uint8Array(input.length);
		const logN = floorLog2(Math.max(1, input.length));
		this.introsortLimit = 2 * logN;
		this.badAllowed = logN;
		this.curHigh = Math.max(0, input.length - 1);

		this.record(EventKind.Init, -1, -1, 0, 0, 0, 0);
	}

	pushStack(
		low: number,
		high: number,
		depth: number,
		workerId: number,
		phase: string,
	): void {
		this.stack.push({ low, high, depth, workerId, phase });
		this.curLow = low;
		this.curHigh = high;
		this.curDepth = depth;
		this.curWorker = workerId;
		this.curPhase = phase;
		if (depth > this.maxDepthReached) this.maxDepthReached = depth;
	}

	popStack(): void {
		this.stack.pop();
		const top = this.stack[this.stack.length - 1];
		if (top) {
			this.curLow = top.low;
			this.curHigh = top.high;
			this.curDepth = top.depth;
			this.curWorker = top.workerId;
			this.curPhase = top.phase;
		}
	}

	setContext(
		low: number,
		high: number,
		depth: number,
		workerId: number,
		phase: string,
	): void {
		this.curLow = low;
		this.curHigh = high;
		this.curDepth = depth;
		this.curWorker = workerId;
		this.curPhase = phase;
		if (depth > this.maxDepthReached) this.maxDepthReached = depth;
		if (this.stack.length > 0) {
			this.stack[this.stack.length - 1] = {
				low,
				high,
				depth,
				workerId,
				phase,
			};
		}
	}

	setStackSnapshot(intervals: StackInterval[]): void {
		this.stack = intervals.map((x) => ({ ...x }));
	}

	markSorted(low: number, high: number): void {
		const lo = Math.max(0, low);
		const hi = Math.min(this.sortedMask.length - 1, high);
		for (let i = lo; i <= hi; i++) this.sortedMask[i] = 1;
	}

	record(
		kind: EventKind,
		i: number,
		j: number,
		oldA: number,
		oldB: number,
		newA: number,
		newB: number,
		phaseOverride?: string,
	): void {
		if (this.events.length >= MAX_EVENTS) {
			this.truncated = true;
			return;
		}
		const step = this.events.length;
		if (step % KEYFRAME_STRIDE === 0) {
			this.keyframes.push({
				step,
				arr: this.arr.slice(),
				sortedMask: this.sortedMask.slice(),
			});
		}
		this.events.push({
			kind,
			i,
			j,
			oldA,
			oldB,
			newA,
			newB,
			pivotIdx: this.curPivotIdx,
			pivotVal: this.curPivotVal,
			low: this.curLow,
			high: this.curHigh,
			depth: this.curDepth,
			workerId: this.curWorker,
			phase: phaseOverride ?? this.curPhase,
			comparisons: this.comparisons,
			swaps: this.swaps,
			moves: this.moves,
			badPartitions: this.badPartitions,
			heapsortFallbacks: this.heapsortFallbacks,
			depthExceeded: this.depthExceeded,
			activeStack: this.stack.map((s) => ({ ...s })),
		});
	}

	cmpLt(
		aVal: number,
		bVal: number,
		idxA: number,
		idxB: number,
		order: OrderKind,
	): boolean {
		this.comparisons++;
		this.record(
			EventKind.Compare,
			idxA,
			idxB,
			aVal,
			bVal,
			aVal,
			bVal,
		);
		return order === "asc" ? aVal < bVal : aVal > bVal;
	}

	cmpGt(
		aVal: number,
		bVal: number,
		idxA: number,
		idxB: number,
		order: OrderKind,
	): boolean {
		this.comparisons++;
		this.record(
			EventKind.Compare,
			idxA,
			idxB,
			aVal,
			bVal,
			aVal,
			bVal,
		);
		return order === "asc" ? aVal > bVal : aVal < bVal;
	}

	swap(i: number, j: number): void {
		const a = this.arr[i]!;
		const b = this.arr[j]!;
		this.arr[i] = b;
		this.arr[j] = a;
		if (this.curPivotIdx === i) this.curPivotIdx = j;
		else if (this.curPivotIdx === j) this.curPivotIdx = i;
		this.swaps++;
		this.moves += 3;
		this.record(EventKind.Swap, i, j, a, b, b, a);
	}

	move(dst: number, val: number, srcIdx = -1): void {
		const old = this.arr[dst]!;
		this.arr[dst] = val;
		this.moves++;
		this.record(EventKind.Move, dst, srcIdx, old, val, val, val);
	}

	setPivot(idx: number, val: number, phase: string): void {
		this.curPivotIdx = idx;
		this.curPivotVal = val;
		this.record(EventKind.Pivot, idx, -1, val, 0, val, 0, phase);
	}

	clearPivot(): void {
		this.curPivotIdx = -1;
	}

	sort3(a: number, b: number, c: number, order: OrderKind): void {
		if (this.cmpLt(this.arr[b]!, this.arr[a]!, b, a, order))
			this.swap(a, b);
		if (this.cmpLt(this.arr[c]!, this.arr[b]!, c, b, order)) {
			this.swap(b, c);
			if (
				this.cmpLt(
					this.arr[b]!,
					this.arr[a]!,
					b,
					a,
					order,
				)
			)
				this.swap(a, b);
		}
	}

	insertionSort(low: number, high: number, order: OrderKind): void {
		this.clearPivot();
		this.curPhase = "insertion";
		this.record(
			EventKind.SmallSort,
			low,
			high,
			0,
			0,
			0,
			0,
			"insertion",
		);
		for (let i = low + 1; i <= high; i++) {
			const key = this.arr[i]!;
			let j = i;
			while (
				j > low &&
				this.cmpGt(
					this.arr[j - 1]!,
					key,
					j - 1,
					i,
					order,
				)
			) {
				this.move(j, this.arr[j - 1]!, j - 1);
				this.swaps++;
				j--;
			}
			if (j !== i) {
				this.move(j, key, i);
				this.moves++;
			}
		}
		this.markSorted(low, high);
	}

	binaryInsertionSort(
		low: number,
		high: number,
		order: OrderKind,
	): void {
		this.clearPivot();
		this.curPhase = "binary_insertion";
		this.record(
			EventKind.SmallSort,
			low,
			high,
			0,
			0,
			0,
			0,
			"binary_insertion",
		);
		for (let i = low + 1; i <= high; i++) {
			const key = this.arr[i]!;
			let lo = low;
			let hi = i;
			while (lo < hi) {
				const mid = lo + ((hi - lo) >> 1);
				if (
					this.cmpLt(
						key,
						this.arr[mid]!,
						i,
						mid,
						order,
					)
				)
					hi = mid;
				else lo = mid + 1;
			}
			if (lo < i) {
				for (let j = i; j > lo; j--) {
					this.move(j, this.arr[j - 1]!, j - 1);
					this.swaps++;
				}
				this.move(lo, key, i);
				this.moves++;
			}
		}
		this.markSorted(low, high);
	}

	shellSort(low: number, high: number, order: OrderKind): void {
		this.clearPivot();
		this.curPhase = "shell";
		this.record(
			EventKind.SmallSort,
			low,
			high,
			0,
			0,
			0,
			0,
			"shell",
		);
		const len = high - low + 1;
		const gaps = [701, 301, 132, 57, 23, 10, 4, 1];
		for (const gap of gaps) {
			if (gap >= len) continue;
			for (let i = low + gap; i <= high; i++) {
				const key = this.arr[i]!;
				let j = i;
				while (
					j - low >= gap &&
					this.cmpGt(
						this.arr[j - gap]!,
						key,
						j - gap,
						i,
						order,
					)
				) {
					this.move(
						j,
						this.arr[j - gap]!,
						j - gap,
					);
					this.swaps++;
					j -= gap;
				}
				if (j !== i) {
					this.move(j, key, i);
					this.moves++;
				}
			}
		}
		this.markSorted(low, high);
	}

	private siftDown(
		base: number,
		start: number,
		end: number,
		order: OrderKind,
	): void {
		let root = start;
		while (2 * root + 1 <= end) {
			const child = 2 * root + 1;
			let swapIdx = root;
			if (
				this.cmpLt(
					this.arr[base + swapIdx]!,
					this.arr[base + child]!,
					base + swapIdx,
					base + child,
					order,
				)
			) {
				swapIdx = child;
			}
			if (
				child + 1 <= end &&
				this.cmpLt(
					this.arr[base + swapIdx]!,
					this.arr[base + child + 1]!,
					base + swapIdx,
					base + child + 1,
					order,
				)
			) {
				swapIdx = child + 1;
			}
			if (swapIdx === root) return;
			this.swap(base + root, base + swapIdx);
			root = swapIdx;
		}
	}

	heapsort(
		low: number,
		high: number,
		order: OrderKind,
		isFallback: boolean,
	): void {
		this.clearPivot();
		this.curPhase = "heapsort";
		this.record(
			isFallback
				? EventKind.HeapsortFallback
				: EventKind.SmallSort,
			low,
			high,
			0,
			0,
			0,
			0,
			"heapsort",
		);
		const len = high - low + 1;
		if (len < 2) {
			this.markSorted(low, high);
			return;
		}
		for (let start = ((len - 2) >> 1) + 1; start > 0; start--) {
			this.siftDown(low, start - 1, len - 1, order);
		}
		for (let end = len - 1; end > 0; end--) {
			this.swap(low + end, low);
			this.siftDown(low, 0, end - 1, order);
		}
		this.markSorted(low, high);
	}

	runSmallSort(low: number, high: number, order: OrderKind): void {
		if (high - low + 1 < 2) {
			this.markSorted(low, high);
			return;
		}
		switch (this.variant.small_sort) {
			case "insertion":
				this.insertionSort(low, high, order);
				break;
			case "binary_insertion":
				this.binaryInsertionSort(low, high, order);
				break;
			case "shell":
				this.shellSort(low, high, order);
				break;
			case "heapsort":
				this.heapsort(low, high, order, false);
				break;
			default:
				break;
		}
	}

	partialInsertionSort(
		low: number,
		len: number,
		order: OrderKind,
	): boolean {
		if (len < 2) return true;
		let misplaced = 0;
		let shifts = 0;
		this.curPhase = "pdq_ins";
		for (let i = 1; i < len; i++) {
			if (
				this.cmpGt(
					this.arr[low + i - 1]!,
					this.arr[low + i]!,
					low + i - 1,
					low + i,
					order,
				)
			) {
				if (++misplaced > 8) return false;
				const key = this.arr[low + i]!;
				let j = i;
				do {
					this.move(
						low + j,
						this.arr[low + j - 1]!,
						low + j - 1,
					);
					this.swaps++;
					j--;
					if (++shifts > 64) {
						this.move(
							low + j,
							key,
							low + i,
						);
						this.moves++;
						return false;
					}
				} while (
					j > 0 &&
					this.cmpGt(
						this.arr[low + j - 1]!,
						key,
						low + j - 1,
						low + i,
						order,
					)
				);
				this.move(low + j, key, low + i);
				this.moves++;
			}
		}
		return true;
	}

	selectPivotIdx(low: number, high: number, rng: Xoshiro256): number {
		const len = high - low + 1;
		const mid = low + ((high - low) >> 1);
		const order = this.variant.order;
		switch (this.variant.pivot) {
			case "first":
				return low;
			case "last":
				return high;
			case "middle":
				return mid;
			case "random":
				return low + rng.bounded(len);
			case "ninther":
				if (len >= 40) {
					const step = len >> 3;
					this.sort3(
						low,
						low + step,
						low + 2 * step,
						order,
					);
					this.sort3(
						mid - step,
						mid,
						mid + step,
						order,
					);
					this.sort3(
						high - 2 * step,
						high - step,
						high,
						order,
					);
					this.sort3(
						low + step,
						mid,
						high - step,
						order,
					);
					return mid;
				}
				this.sort3(low, mid, high, order);
				return mid;
			case "median3":
			default:
				this.sort3(low, mid, high, order);
				return mid;
		}
	}

	partitionHoare(
		low: number,
		high: number,
		rng: Xoshiro256,
	): PartResult {
		const order = this.variant.order;
		this.curPhase = "hoare";
		const pIdx = this.selectPivotIdx(low, high, rng);
		const pivot = this.arr[pIdx]!;
		this.setPivot(pIdx, pivot, "hoare");

		let i = low;
		let j = high;
		while (i <= j && !this.truncated) {
			while (this.cmpLt(this.arr[i]!, pivot, i, -1, order))
				i++;
			while (this.cmpGt(this.arr[j]!, pivot, j, -1, order))
				j--;
			if (i <= j) {
				this.swap(i, j);
				i++;
				j--;
			}
		}
		if (j < low) {
			/* nothing on left */
		} else if (j === low) {
			this.markSorted(low, low);
		}
		if (i === high) this.markSorted(high, high);
		if (j + 1 < i) this.markSorted(j + 1, i - 1);

		return {
			l1: low,
			h1: j,
			hasLeft: j >= 0 && low < j,
			l2: i,
			h2: high,
			hasRight: i < high,
		};
	}

	partitionLomuto(
		low: number,
		high: number,
		rng: Xoshiro256,
	): PartResult {
		const order = this.variant.order;
		this.curPhase = "lomuto";
		const pIdx = this.selectPivotIdx(low, high, rng);
		if (pIdx !== high) this.swap(pIdx, high);
		const pivot = this.arr[high]!;
		this.setPivot(high, pivot, "lomuto");

		let i = low;
		for (let j = low; j < high && !this.truncated; j++) {
			if (this.cmpLt(this.arr[j]!, pivot, j, high, order)) {
				this.swap(i, j);
				i++;
			}
		}
		this.swap(i, high);
		this.markSorted(i, i);
		if (i - 1 === low) this.markSorted(low, low);
		if (i + 1 === high) this.markSorted(high, high);

		return {
			l1: low,
			h1: i > 0 ? i - 1 : 0,
			hasLeft: i > low,
			l2: i + 1,
			h2: high,
			hasRight: i < high,
		};
	}

	partitionThreeWay(
		low: number,
		high: number,
		rng: Xoshiro256,
	): PartResult {
		const order = this.variant.order;
		this.curPhase = "3way";
		const pIdx = this.selectPivotIdx(low, high, rng);
		if (pIdx !== low) this.swap(low, pIdx);
		const pivot = this.arr[low]!;
		this.setPivot(low, pivot, "3way");

		let lt = low;
		let i = low + 1;
		let gt = high;
		while (i <= gt && !this.truncated) {
			if (this.cmpLt(this.arr[i]!, pivot, i, lt, order)) {
				this.swap(lt, i);
				lt++;
				i++;
			} else if (
				this.cmpGt(this.arr[i]!, pivot, i, lt, order)
			) {
				this.swap(i, gt);
				gt--;
			} else {
				i++;
			}
		}
		this.markSorted(lt, gt);
		if (lt - 1 === low) this.markSorted(low, low);
		if (gt + 1 === high) this.markSorted(high, high);

		return {
			l1: low,
			h1: lt > 0 ? lt - 1 : 0,
			hasLeft: lt > low,
			l2: gt + 1,
			h2: high,
			hasRight: gt < high,
		};
	}

	partitionPdq(
		low: number,
		high: number,
		leftmost: boolean,
		rng: Xoshiro256,
	): PartResult {
		const order = this.variant.order;
		const len = high - low + 1;
		const mid = low + (len >> 1);
		this.curPhase = "pdq";

		if (
			this.variant.pivot === "first" ||
			this.variant.pivot === "last" ||
			this.variant.pivot === "random"
		) {
			const pIdx = this.selectPivotIdx(low, high, rng);
			if (pIdx !== low) this.swap(low, pIdx);
		} else if (len >= 64 || this.variant.pivot === "ninther") {
			const step = len >> 3;
			if (step > 0) {
				this.sort3(
					low,
					low + step,
					low + 2 * step,
					order,
				);
				this.sort3(mid - step, mid, mid + step, order);
				this.sort3(
					high - 2 * step,
					high - step,
					high,
					order,
				);
				this.sort3(
					low + step,
					mid,
					high - step,
					order,
				);
			} else {
				this.sort3(low, mid, high, order);
			}
			this.swap(low, mid);
		} else {
			this.sort3(mid, low, high, order);
		}

		const pivot = this.arr[low]!;
		this.setPivot(low, pivot, "pdq");

		if (
			!leftmost &&
			!this.cmpLt(
				this.arr[low - 1]!,
				pivot,
				low - 1,
				low,
				order,
			)
		) {
			let i = low + 1;
			let j = high;
			for (;;) {
				while (
					i <= j &&
					!this.cmpLt(
						pivot,
						this.arr[i]!,
						low,
						i,
						order,
					)
				)
					i++;
				while (
					i <= j &&
					this.cmpLt(
						pivot,
						this.arr[j]!,
						low,
						j,
						order,
					)
				)
					j--;
				if (i > j) break;
				this.swap(i, j);
				i++;
				j--;
			}
			this.markSorted(low, i - 1);
			return {
				l1: 0,
				h1: 0,
				hasLeft: false,
				l2: i,
				h2: high,
				hasRight: i < high,
			};
		}

		let i = low + 1;
		let j = high;
		while (
			i <= j &&
			this.cmpLt(this.arr[i]!, pivot, i, low, order)
		)
			i++;
		while (
			i <= j &&
			!this.cmpLt(this.arr[j]!, pivot, j, low, order)
		)
			j--;

		const alreadyPartitioned = i > j;
		while (i < j && !this.truncated) {
			this.swap(i, j);
			i++;
			j--;
			while (this.cmpLt(this.arr[i]!, pivot, i, low, order))
				i++;
			while (!this.cmpLt(this.arr[j]!, pivot, j, low, order))
				j--;
		}

		const pivotPos = i - 1;
		if (pivotPos !== low) this.swap(low, pivotPos);
		this.markSorted(pivotPos, pivotPos);

		const leftLen = pivotPos - low;
		const rightLen = high - pivotPos;
		const unbalanced = leftLen < len >> 3 || rightLen < len >> 3;

		if (unbalanced) {
			this.badPartitions++;
			if (this.badPartitions > this.badAllowed) {
				this.heapsortFallbacks++;
				this.heapsort(low, high, order, true);
				return {
					l1: 0,
					h1: 0,
					hasLeft: false,
					l2: 0,
					h2: 0,
					hasRight: false,
				};
			}
			this.record(
				EventKind.PdqShuffle,
				low,
				high,
				0,
				0,
				0,
				0,
				"pdq_shuffle",
			);
			if (leftLen >= 8) {
				this.swap(low, low + (leftLen >> 2));
				this.swap(
					pivotPos - 1,
					pivotPos - (leftLen >> 2),
				);
				if (leftLen > 64) {
					this.swap(
						low + 1,
						low + (leftLen >> 2) + 1,
					);
					this.swap(
						low + 2,
						low + (leftLen >> 2) + 2,
					);
					this.swap(
						pivotPos - 2,
						pivotPos - (leftLen >> 2) - 1,
					);
					this.swap(
						pivotPos - 3,
						pivotPos - (leftLen >> 2) - 2,
					);
				}
			}
			if (rightLen >= 8) {
				this.swap(
					pivotPos + 1,
					pivotPos + 1 + (rightLen >> 2),
				);
				this.swap(high, high - (rightLen >> 2));
				if (rightLen > 64) {
					this.swap(
						pivotPos + 2,
						pivotPos + 2 + (rightLen >> 2),
					);
					this.swap(
						pivotPos + 3,
						pivotPos + 3 + (rightLen >> 2),
					);
					this.swap(
						high - 1,
						high - (rightLen >> 2) - 1,
					);
					this.swap(
						high - 2,
						high - (rightLen >> 2) - 2,
					);
				}
			}
		} else if (alreadyPartitioned) {
			const leftOk = this.partialInsertionSort(
				low,
				leftLen,
				order,
			);
			const rightOk =
				leftOk &&
				this.partialInsertionSort(
					pivotPos + 1,
					rightLen,
					order,
				);
			if (leftOk && rightOk) {
				this.markSorted(low, high);
				this.record(
					EventKind.PdqPartialOk,
					low,
					high,
					0,
					0,
					0,
					0,
					"pdq_partial_ok",
				);
				return {
					l1: 0,
					h1: 0,
					hasLeft: false,
					l2: 0,
					h2: 0,
					hasRight: false,
				};
			}
		}

		if (leftLen <= 1)
			this.markSorted(low, Math.max(low, pivotPos - 1));
		if (rightLen <= 1)
			this.markSorted(Math.min(high, pivotPos + 1), high);

		return {
			l1: low,
			h1: pivotPos > 0 ? pivotPos - 1 : 0,
			hasLeft: leftLen > 1,
			l2: pivotPos + 1,
			h2: high,
			hasRight: rightLen > 1,
		};
	}

	partitionRange(
		low: number,
		high: number,
		leftmost: boolean,
		rng: Xoshiro256,
	): PartResult {
		switch (this.variant.partition) {
			case "lomuto":
				return this.partitionLomuto(low, high, rng);
			case "three_way":
				return this.partitionThreeWay(low, high, rng);
			case "pdq":
				return this.partitionPdq(
					low,
					high,
					leftmost,
					rng,
				);
			case "hoare":
			default:
				return this.partitionHoare(low, high, rng);
		}
	}

	checkLeafOrFallback(
		low: number,
		high: number,
		depth: number,
	): boolean {
		if (depth > this.maxDepthReached) this.maxDepthReached = depth;
		if (low >= high) {
			if (low === high) this.markSorted(low, high);
			return true;
		}
		const len = high - low + 1;
		if (
			this.variant.small_sort !== "none" &&
			this.variant.cutoff > 1 &&
			len <= this.variant.cutoff
		) {
			this.runSmallSort(low, high, this.variant.order);
			return true;
		}
		if (
			this.variant.max_depth > 0 &&
			depth >= this.variant.max_depth
		) {
			this.depthExceeded = true;
			this.heapsortFallbacks++;
			this.heapsort(low, high, this.variant.order, true);
			return true;
		}
		if (
			this.variant.introsort_fallback &&
			depth > this.introsortLimit
		) {
			this.heapsortFallbacks++;
			this.heapsort(low, high, this.variant.order, true);
			return true;
		}
		return false;
	}

	runRecursive(
		low: number,
		high: number,
		depth: number,
		leftmost: boolean,
		rng: Xoshiro256,
	): void {
		if (this.truncated) return;
		this.pushStack(low, high, depth, 0, this.variant.partition);
		this.record(EventKind.Range, low, high, 0, 0, 0, 0);
		if (!this.checkLeafOrFallback(low, high, depth)) {
			const res = this.partitionRange(
				low,
				high,
				leftmost,
				rng,
			);
			if (res.hasLeft)
				this.runRecursive(
					res.l1,
					res.h1,
					depth + 1,
					leftmost,
					rng,
				);
			if (res.hasRight)
				this.runRecursive(
					res.l2,
					res.h2,
					depth + 1,
					false,
					rng,
				);
		}
		this.popStack();
	}

	runTailCall(
		low: number,
		high: number,
		depth: number,
		leftmost: boolean,
		rng: Xoshiro256,
	): void {
		this.pushStack(low, high, depth, 0, this.variant.partition);
		while (low < high && !this.truncated) {
			this.setContext(
				low,
				high,
				depth,
				0,
				this.variant.partition,
			);
			this.record(EventKind.Range, low, high, 0, 0, 0, 0);
			if (this.checkLeafOrFallback(low, high, depth)) break;
			const res = this.partitionRange(
				low,
				high,
				leftmost,
				rng,
			);
			depth++;
			if (res.hasLeft && res.hasRight) {
				if (res.h1 - res.l1 < res.h2 - res.l2) {
					this.runTailCall(
						res.l1,
						res.h1,
						depth,
						leftmost,
						rng,
					);
					low = res.l2;
					high = res.h2;
					leftmost = false;
				} else {
					this.runTailCall(
						res.l2,
						res.h2,
						depth,
						false,
						rng,
					);
					low = res.l1;
					high = res.h1;
				}
			} else if (res.hasLeft) {
				low = res.l1;
				high = res.h1;
			} else if (res.hasRight) {
				low = res.l2;
				high = res.h2;
				leftmost = false;
			} else {
				break;
			}
		}
		if (low === high) this.markSorted(low, high);
		this.popStack();
	}

	runIterative(n: number, rng: Xoshiro256): void {
		const explicitStack: Array<{
			low: number;
			high: number;
			depth: number;
			leftmost: boolean;
		}> = [{ low: 0, high: n - 1, depth: 0, leftmost: true }];
		const syncStack = (
			curLow: number,
			curHigh: number,
			curDepth: number,
			phase: string,
		) => {
			const snap: StackInterval[] = explicitStack.map(
				(f) => ({
					low: f.low,
					high: f.high,
					depth: f.depth,
					workerId: 0,
					phase: "queued",
				}),
			);
			snap.push({
				low: curLow,
				high: curHigh,
				depth: curDepth,
				workerId: 0,
				phase,
			});
			this.setStackSnapshot(snap);
			this.curLow = curLow;
			this.curHigh = curHigh;
			this.curDepth = curDepth;
			this.curPhase = phase;
		};

		while (explicitStack.length > 0 && !this.truncated) {
			const frame = explicitStack.pop()!;
			let { low, high, depth, leftmost } = frame;
			while (low < high && !this.truncated) {
				syncStack(
					low,
					high,
					depth,
					this.variant.partition,
				);
				this.record(
					EventKind.Range,
					low,
					high,
					0,
					0,
					0,
					0,
				);
				if (this.checkLeafOrFallback(low, high, depth))
					break;
				const res = this.partitionRange(
					low,
					high,
					leftmost,
					rng,
				);
				depth++;
				if (res.hasLeft && res.hasRight) {
					if (
						res.h1 - res.l1 <
						res.h2 - res.l2
					) {
						explicitStack.push({
							low: res.l2,
							high: res.h2,
							depth,
							leftmost: false,
						});
						low = res.l1;
						high = res.h1;
					} else {
						explicitStack.push({
							low: res.l1,
							high: res.h1,
							depth,
							leftmost,
						});
						low = res.l2;
						high = res.h2;
						leftmost = false;
					}
				} else if (res.hasLeft) {
					low = res.l1;
					high = res.h1;
				} else if (res.hasRight) {
					low = res.l2;
					high = res.h2;
					leftmost = false;
				} else {
					break;
				}
			}
			if (low === high) this.markSorted(low, high);
		}
		this.setStackSnapshot([]);
	}

	/**
	 * Simulates the C23 thread pool by running disjoint worker tasks via step-level coroutines
	 * (generators), interleaved round-robin across up to `threads` workers so parallel partitioning
	 * is visually concurrent and 100% deterministic / rewindable.
	 */
	runParallel(n: number): void {
		const numWorkers = Math.max(
			2,
			Math.min(8, this.variant.threads || 4),
		);
		const visualThreshold = Math.max(
			6,
			Math.floor(n / (numWorkers * 2)),
		);
		const order = this.variant.order;

		interface WorkerTask {
			workerId: number;
			low: number;
			high: number;
			depth: number;
			phase: string;
			gen: Generator<void, void, void>;
		}

		const queue: Array<{
			low: number;
			high: number;
			depth: number;
			leftmost: boolean;
			seed: bigint;
		}> = [];
		const active: Array<WorkerTask | null> = Array.from(
			{ length: numWorkers },
			() => null,
		);

		const snapshotActive = (): StackInterval[] => {
			const res: StackInterval[] = [];
			for (const w of active) {
				if (w)
					res.push({
						low: w.low,
						high: w.high,
						depth: w.depth,
						workerId: w.workerId,
						phase: w.phase,
					});
			}
			for (const q of queue) {
				res.push({
					low: q.low,
					high: q.high,
					depth: q.depth,
					workerId: -1,
					phase: "queued",
				});
			}
			return res;
		};

		const self = this;

		function* workerRoutine(
			task: WorkerTask,
			initLow: number,
			initHigh: number,
			initDepth: number,
			initLeftmost: boolean,
			seed: bigint,
		): Generator<void, void, void> {
			const rng = new Xoshiro256(seed);
			const localStack: Array<{
				low: number;
				high: number;
				depth: number;
				leftmost: boolean;
			}> = [
				{
					low: initLow,
					high: initHigh,
					depth: initDepth,
					leftmost: initLeftmost,
				},
			];

			while (localStack.length > 0 && !self.truncated) {
				const f = localStack.pop()!;
				let { low, high, depth, leftmost } = f;
				while (low < high && !self.truncated) {
					task.low = low;
					task.high = high;
					task.depth = depth;
					task.phase = self.variant.partition;
					self.curLow = low;
					self.curHigh = high;
					self.curDepth = depth;
					self.curWorker = task.workerId;
					self.curPhase = task.phase;
					self.setStackSnapshot(
						snapshotActive(),
					);
					if (depth > self.maxDepthReached)
						self.maxDepthReached = depth;
					self.record(
						EventKind.Range,
						low,
						high,
						0,
						0,
						0,
						0,
					);
					yield;

					const len = high - low + 1;
					if (
						self.variant.small_sort !==
							"none" &&
						self.variant.cutoff > 1 &&
						len <= self.variant.cutoff
					) {
						task.phase =
							self.variant.small_sort;
						self.curWorker = task.workerId;
						self.curLow = low;
						self.curHigh = high;
						self.curDepth = depth;
						self.curPhase = task.phase;
						self.setStackSnapshot(
							snapshotActive(),
						);
						// Step insertion sort element-by-element yielding between outer iterations
						if (
							self.variant
								.small_sort ===
							"insertion"
						) {
							self.clearPivot();
							self.record(
								EventKind.SmallSort,
								low,
								high,
								0,
								0,
								0,
								0,
								"insertion",
							);
							for (
								let i =
									low +
									1;
								i <= high &&
								!self.truncated;
								i++
							) {
								self.curWorker =
									task.workerId;
								self.curLow =
									low;
								self.curHigh =
									high;
								self.curDepth =
									depth;
								self.curPhase =
									"insertion";
								self.setStackSnapshot(
									snapshotActive(),
								);
								const key =
									self
										.arr[
										i
									]!;
								let j = i;
								while (
									j >
										low &&
									self.cmpGt(
										self
											.arr[
											j -
												1
										]!,
										key,
										j -
											1,
										i,
										order,
									)
								) {
									self.move(
										j,
										self
											.arr[
											j -
												1
										]!,
										j -
											1,
									);
									self.swaps++;
									j--;
									yield;
								}
								if (j !== i) {
									self.move(
										j,
										key,
										i,
									);
									self.moves++;
								}
								yield;
							}
							self.markSorted(
								low,
								high,
							);
						} else {
							self.runSmallSort(
								low,
								high,
								order,
							);
							yield;
						}
						break;
					}

					// Step-yielding Hoare/Lomuto/3way/PDQ partition
					self.curWorker = task.workerId;
					self.curLow = low;
					self.curHigh = high;
					self.curDepth = depth;
					self.curPhase = self.variant.partition;
					self.setStackSnapshot(
						snapshotActive(),
					);

					let res: PartResult;
					if (
						self.variant.partition ===
						"hoare"
					) {
						const pIdx =
							self.selectPivotIdx(
								low,
								high,
								rng,
							);
						const pivot = self.arr[pIdx]!;
						self.setPivot(
							pIdx,
							pivot,
							"hoare",
						);
						yield;
						let i = low;
						let j = high;
						while (
							i <= j &&
							!self.truncated
						) {
							self.curWorker =
								task.workerId;
							self.curLow = low;
							self.curHigh = high;
							self.curDepth = depth;
							self.curPhase =
								"hoare";
							self.curPivotIdx =
								pIdx;
							self.curPivotVal =
								pivot;
							self.setStackSnapshot(
								snapshotActive(),
							);
							while (
								self.cmpLt(
									self
										.arr[
										i
									]!,
									pivot,
									i,
									pIdx,
									order,
								)
							) {
								i++;
								yield;
							}
							while (
								self.cmpGt(
									self
										.arr[
										j
									]!,
									pivot,
									j,
									pIdx,
									order,
								)
							) {
								j--;
								yield;
							}
							if (i <= j) {
								self.swap(
									i,
									j,
								);
								i++;
								j--;
								yield;
							}
						}
						if (j === low)
							self.markSorted(
								low,
								low,
							);
						if (i === high)
							self.markSorted(
								high,
								high,
							);
						if (j + 1 < i)
							self.markSorted(
								j + 1,
								i - 1,
							);
						res = {
							l1: low,
							h1: j,
							hasLeft:
								j >= 0 &&
								low < j,
							l2: i,
							h2: high,
							hasRight: i < high,
						};
					} else {
						res = self.partitionRange(
							low,
							high,
							leftmost,
							rng,
						);
						yield;
					}

					depth++;
					if (res.hasLeft && res.hasRight) {
						const len1 =
							res.h1 - res.l1 + 1;
						const len2 =
							res.h2 - res.l2 + 1;
						if (
							depth <= 6 &&
							len1 >=
								visualThreshold &&
							len2 >= visualThreshold
						) {
							const childSeed =
								(BigInt(
									self
										.variant
										.seed,
								) ^
									(BigInt(
										res.l1,
									) *
										0x9e3779b9n) ^
									(BigInt(
										depth,
									) <<
										32n)) &
								MASK64;
							queue.push({
								low: res.l1,
								high: res.h1,
								depth,
								leftmost,
								seed: childSeed,
							});
							self.curWorker =
								task.workerId;
							self.setStackSnapshot(
								snapshotActive(),
							);
							self.record(
								EventKind.SpawnTask,
								res.l1,
								res.h1,
								0,
								0,
								0,
								0,
								"spawn",
							);
							low = res.l2;
							high = res.h2;
							leftmost = false;
							yield;
							continue;
						}
						if (len1 < len2) {
							localStack.push({
								low: res.l2,
								high: res.h2,
								depth,
								leftmost: false,
							});
							low = res.l1;
							high = res.h1;
						} else {
							localStack.push({
								low: res.l1,
								high: res.h1,
								depth,
								leftmost,
							});
							low = res.l2;
							high = res.h2;
							leftmost = false;
						}
					} else if (res.hasLeft) {
						low = res.l1;
						high = res.h1;
					} else if (res.hasRight) {
						low = res.l2;
						high = res.h2;
						leftmost = false;
					} else {
						break;
					}
				}
				if (low === high) self.markSorted(low, high);
			}
		}

		queue.push({
			low: 0,
			high: n - 1,
			depth: 0,
			leftmost: true,
			seed: BigInt(this.variant.seed),
		});

		const assignIdle = () => {
			for (
				let w = 0;
				w < numWorkers && queue.length > 0;
				w++
			) {
				if (!active[w]) {
					const job = queue.shift()!;
					const task: WorkerTask = {
						workerId: w,
						low: job.low,
						high: job.high,
						depth: job.depth,
						phase: this.variant.partition,
						gen: null as unknown as Generator<
							void,
							void,
							void
						>,
					};
					task.gen = workerRoutine(
						task,
						job.low,
						job.high,
						job.depth,
						job.leftmost,
						job.seed,
					);
					active[w] = task;
				}
			}
		};

		assignIdle();
		while (!this.truncated) {
			assignIdle();
			let anyRunning = false;
			for (let w = 0; w < numWorkers; w++) {
				const t = active[w];
				if (!t) continue;
				anyRunning = true;
				const step = t.gen.next();
				if (step.done) active[w] = null;
				assignIdle();
			}
			if (!anyRunning && queue.length === 0) break;
		}
		this.setStackSnapshot([]);
	}
}

export function buildVariantTrace(
	variant: DemoVariantSpec,
	input: number[],
): VariantTrace {
	const rec = new TraceRecorder(variant, input);
	const n = input.length;

	if (n >= 2) {
		const rng = new Xoshiro256(BigInt(variant.seed || 42));
		switch (variant.execution) {
			case "recursive":
				rec.runRecursive(0, n - 1, 0, true, rng);
				break;
			case "iterative":
				rec.runIterative(n, rng);
				break;
			case "parallel":
				rec.runParallel(n);
				break;
			case "tail_call":
			default:
				rec.runTailCall(0, n - 1, 0, true, rng);
				break;
		}
	}

	rec.markSorted(0, n - 1);
	rec.clearPivot();
	rec.setStackSnapshot([]);
	rec.record(EventKind.Done, -1, -1, 0, 0, 0, 0, "done");

	let minVal = input.length > 0 ? input[0]! : 0;
	let maxVal = minVal;
	for (let i = 1; i < input.length; i++) {
		const v = input[i]!;
		if (v < minVal) minVal = v;
		if (v > maxVal) maxVal = v;
	}

	return {
		variant,
		initial: rec.initial,
		minVal,
		maxVal,
		events: rec.events,
		keyframes: rec.keyframes,
		totalComparisons: rec.comparisons,
		totalSwaps: rec.swaps,
		totalMoves: rec.moves,
		maxDepthReached: rec.maxDepthReached,
		badPartitions: rec.badPartitions,
		heapsortFallbacks: rec.heapsortFallbacks,
		depthExceeded: rec.depthExceeded,
		truncated: rec.truncated,
	};
}

export class TracePlayer {
	readonly trace: VariantTrace;
	readonly arr: Int32Array;
	step = 0;

	constructor(trace: VariantTrace) {
		this.trace = trace;
		this.arr = trace.initial.slice();
	}

	get totalSteps(): number {
		return Math.max(0, this.trace.events.length - 1);
	}

	get currentEvent(): TraceEvent {
		return this.trace.events[this.step]!;
	}

	get isDone(): boolean {
		return this.step >= this.totalSteps;
	}

	private applyForward(ev: TraceEvent): void {
		if (ev.kind === EventKind.Swap) {
			this.arr[ev.i] = ev.newA;
			this.arr[ev.j] = ev.newB;
		} else if (ev.kind === EventKind.Move) {
			this.arr[ev.i] = ev.newA;
		}
	}

	private applyBackward(ev: TraceEvent): void {
		if (ev.kind === EventKind.Swap) {
			this.arr[ev.i] = ev.oldA;
			this.arr[ev.j] = ev.oldB;
		} else if (ev.kind === EventKind.Move) {
			this.arr[ev.i] = ev.oldA;
		}
	}

	stepForward(count = 1): boolean {
		let moved = false;
		const maxStep = this.totalSteps;
		for (let k = 0; k < count && this.step < maxStep; k++) {
			this.step++;
			this.applyForward(this.trace.events[this.step]!);
			moved = true;
		}
		return moved;
	}

	stepBackward(count = 1): boolean {
		let moved = false;
		for (let k = 0; k < count && this.step > 0; k++) {
			this.applyBackward(this.trace.events[this.step]!);
			this.step--;
			moved = true;
		}
		return moved;
	}

	seek(targetStep: number): void {
		const clamped = Math.max(
			0,
			Math.min(this.totalSteps, Math.floor(targetStep)),
		);
		if (clamped === this.step) return;
		const dist = Math.abs(clamped - this.step);
		if (dist <= KEYFRAME_STRIDE) {
			if (clamped > this.step)
				this.stepForward(clamped - this.step);
			else this.stepBackward(this.step - clamped);
			return;
		}
		// Jump to nearest keyframe <= clamped
		const kfIdx = Math.min(
			this.trace.keyframes.length - 1,
			Math.floor(clamped / KEYFRAME_STRIDE),
		);
		const kf = this.trace.keyframes[kfIdx]!;
		this.arr.set(kf.arr);
		this.step = kf.step;
		if (clamped > this.step) {
			this.stepForward(clamped - this.step);
		}
	}
}

export function formatEventLine(ev: TraceEvent): string {
	switch (ev.kind) {
		case EventKind.Init:
			return `INIT ready`;
		case EventKind.Range:
			return `RANGE [${ev.low}..${ev.high}] d=${ev.depth} (${ev.phase})`;
		case EventKind.Pivot:
			return `PIVOT a[${ev.i}]=${ev.pivotVal} (${ev.phase})`;
		case EventKind.Compare:
			return ev.j >= 0
				? `CMP a[${ev.i}]=${ev.oldA} vs a[${ev.j}]=${ev.oldB}`
				: `CMP a[${ev.i}]=${ev.oldA} vs piv(${ev.oldB})`;
		case EventKind.Swap:
			return `SWP a[${ev.i}]<->a[${ev.j}] (${ev.oldA},${ev.oldB})`;
		case EventKind.Move:
			return `MOV a[${ev.i}]<-${ev.newA}`;
		case EventKind.SmallSort:
			return `CUTOFF ${ev.phase} [${ev.i}..${ev.j}]`;
		case EventKind.HeapsortFallback:
			return `FALLBACK heapsort [${ev.i}..${ev.j}]`;
		case EventKind.PdqShuffle:
			return `PDQ pattern-break shuffle [${ev.i}..${ev.j}]`;
		case EventKind.PdqPartialOk:
			return `PDQ partial-ins early finish [${ev.i}..${ev.j}]`;
		case EventKind.SpawnTask:
			return `SPAWN w${ev.workerId} -> [${ev.i}..${ev.j}]`;
		case EventKind.Done:
			return `DONE cmp=${ev.comparisons} swp=${ev.swaps}`;
	}
}
