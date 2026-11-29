// SPDX-License-Identifier: ISC

import { dlopen, FFIType, CString, type Pointer } from "bun:ffi";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import type { DemoPlan } from "./types.ts";

interface BridgeSymbols {
	qs_demo_load_plan_json: (path: Buffer, maxN: number) => Pointer | null;
	qs_demo_eval_dataset_json: (
		path: Buffer,
		datasetName: Buffer,
		n: number,
		seedOverride: bigint,
	) => Pointer | null;
	qs_demo_bench_native_ns: (
		path: Buffer,
		datasetName: Buffer,
		variantName: Buffer,
		benchN: number,
		useJit: boolean,
	) => number;
	qs_demo_free_string: (ptr: Pointer) => void;
}

let cachedSymbols: BridgeSymbols | null = null;

function findBridgePath(): string {
	const candidates = [
		resolve(process.cwd(), "build/libqs_demo_bridge.so"),
		resolve(
			dirname(import.meta.path),
			"../../build/libqs_demo_bridge.so",
		),
		resolve(
			dirname(import.meta.path),
			"../build/libqs_demo_bridge.so",
		),
	];
	for (const p of candidates) {
		if (existsSync(p)) return p;
	}
	throw new Error(
		`Could not find libqs_demo_bridge.so. Run 'make demo' or 'make build/libqs_demo_bridge.so' first. Checked: ${candidates.join(", ")}`,
	);
}

function getBridge(): BridgeSymbols {
	if (cachedSymbols) return cachedSymbols;
	const libPath = findBridgePath();
	const lib = dlopen(libPath, {
		qs_demo_load_plan_json: {
			args: [FFIType.cstring, FFIType.u64],
			returns: FFIType.ptr,
		},
		qs_demo_eval_dataset_json: {
			args: [
				FFIType.cstring,
				FFIType.cstring,
				FFIType.u64,
				FFIType.u64,
			],
			returns: FFIType.ptr,
		},
		qs_demo_bench_native_ns: {
			args: [
				FFIType.cstring,
				FFIType.cstring,
				FFIType.cstring,
				FFIType.u64,
				FFIType.bool,
			],
			returns: FFIType.f64,
		},
		qs_demo_free_string: {
			args: [FFIType.ptr],
			returns: FFIType.void,
		},
	});
	cachedSymbols = lib.symbols as unknown as BridgeSymbols;
	return cachedSymbols;
}

function cstr(s: string): Buffer {
	return Buffer.from(`${s}\0`, "utf8");
}

export function loadQsPlan(qsPath: string, maxN = 160): DemoPlan {
	const bridge = getBridge();
	const ptr = bridge.qs_demo_load_plan_json(cstr(qsPath), maxN);
	if (!ptr) {
		throw new Error(`Native bridge returned null for '${qsPath}'`);
	}
	try {
		const raw = new CString(ptr).toString();
		const parsed = JSON.parse(raw) as DemoPlan & {
			error?: string;
		};
		if (parsed.error) {
			throw new Error(parsed.error);
		}
		return parsed;
	} finally {
		bridge.qs_demo_free_string(ptr);
	}
}

export function evalQsDataset(
	qsPath: string,
	datasetName: string,
	n: number,
	seedOverride = 0n,
): number[] {
	const bridge = getBridge();
	const ptr = bridge.qs_demo_eval_dataset_json(
		cstr(qsPath),
		cstr(datasetName),
		n,
		seedOverride,
	);
	if (!ptr) {
		throw new Error(
			`Failed to evaluate dataset '${datasetName}' from '${qsPath}'`,
		);
	}
	try {
		const raw = new CString(ptr).toString();
		const parsed = JSON.parse(raw) as {
			data?: number[];
			error?: string;
		};
		if (parsed.error || !parsed.data) {
			throw new Error(
				parsed.error ?? "Missing dataset payload",
			);
		}
		return parsed.data;
	} finally {
		bridge.qs_demo_free_string(ptr);
	}
}

export function benchVariantNativeNs(
	qsPath: string,
	datasetName: string,
	variantName: string,
	benchN = 4096,
	useJit = false,
): number {
	const bridge = getBridge();
	return bridge.qs_demo_bench_native_ns(
		cstr(qsPath),
		cstr(datasetName),
		cstr(variantName),
		benchN,
		useJit,
	);
}
