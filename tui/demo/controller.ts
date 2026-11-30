// SPDX-License-Identifier: ISC

import {
	type CliRenderer,
	type KeyEvent,
	type MouseEvent,
} from "@opentui/core";
import { DemoCanvasRenderable, type DemoState } from "./canvas.ts";
import { benchVariantNativeNs, loadQsPlan } from "./ffi.ts";
import { buildVariantTrace, TracePlayer } from "./tracer.ts";
import type { DemoPlan, DemoVariantSpec } from "./types.ts";

export const SPEED_LADDER = [
	1, 2, 5, 10, 20, 40, 80, 150, 300, 600, 1200, 2500, 5000,
];

export interface DemoControllerOptions {
	files: string[];
	initialFileIdx?: number;
	maxN?: number;
	initialMode?: "single" | "race";
	initialDataset?: string;
	initialVariant?: string;
	autoPlay?: boolean;
}

export function resolvePlanSelection(
	plan: DemoPlan,
	datasetName?: string,
	variantName?: string,
): { datasetIdx: number; variantIdx: number } {
	let datasetIdx = 0;
	if (datasetName) {
		const target = datasetName.toLowerCase();
		const found = plan.datasets.findIndex(
			(d) => d.name.toLowerCase() === target,
		);
		if (found >= 0) {
			datasetIdx = found;
		} else {
			const avail = plan.datasets
				.map((d) => d.name)
				.join(", ");
			throw new Error(
				`Dataset '${datasetName}' not found in '${plan.path}'. Available: ${avail || "(none)"}`,
			);
		}
	}

	const activeVariants = (() => {
		if (plan.benchmarks.length > 0) {
			const bm = plan.benchmarks[0]!;
			const list: DemoVariantSpec[] = [];
			for (const name of bm.variants) {
				const found = plan.variants.find(
					(v) => v.name === name,
				);
				if (found) list.push(found);
			}
			if (list.length > 0) return list;
		}
		return plan.variants;
	})();

	let variantIdx = 0;
	if (variantName) {
		const target = variantName.toLowerCase();
		const found = activeVariants.findIndex(
			(v) => v.name.toLowerCase() === target,
		);
		if (found >= 0) {
			variantIdx = found;
		} else {
			const avail = activeVariants
				.map((v) => v.name)
				.join(", ");
			throw new Error(
				`Variant '${variantName}' not found in '${plan.path}'. Available: ${avail || "(none)"}`,
			);
		}
	}

	return { datasetIdx, variantIdx };
}

export class DemoController {
	readonly renderer: CliRenderer;
	readonly canvas: DemoCanvasRenderable;
	readonly state: DemoState;

	private readonly maxN: number;
	private speedIdx = 6; // 80 ops/s default
	private stepBudget = 0;
	private fpsSmooth = 60;
	private destroyed = false;

	private readonly onKeyPressBound: (key: KeyEvent) => void;
	private readonly onFrameBound: (deltaMs: number) => Promise<void>;

	constructor(renderer: CliRenderer, opts: DemoControllerOptions) {
		this.renderer = renderer;
		this.maxN = opts.maxN ?? 160;
		const files =
			opts.files.length > 0
				? opts.files
				: ["tui/simulations/demo_tp_official.qs"];
		const fileIdx = Math.max(
			0,
			Math.min(files.length - 1, opts.initialFileIdx ?? 0),
		);
		const plan = loadQsPlan(files[fileIdx]!, this.maxN);
		const sel = resolvePlanSelection(
			plan,
			opts.initialDataset,
			opts.initialVariant,
		);

		this.state = {
			plan,
			availableFiles: files,
			fileIdx,
			datasetIdx: sel.datasetIdx,
			sizeIdx: 0,
			variantIdx: sel.variantIdx,
			mode:
				opts.initialMode ??
				(opts.initialVariant
					? "single"
					: plan.variants.length > 1
						? "race"
						: "single"),
			playing: opts.autoPlay ?? true,
			playDir: 1,
			speedOpsPerSec: SPEED_LADDER[this.speedIdx]!,
			fps: 60,
			animTime: 0,
			mouse: {
				x: -1,
				y: -1,
				active: false,
				draggingScrubber: false,
				clickX: -1,
				clickY: -1,
				clickTime: -10,
			},
			players: [],
			finishOrder: [],
			statusMessage: `Loaded ${plan.path} (${plan.datasets.length} datasets, ${plan.variants.length} variants)`,
			nativeBenchRunning: false,
			showHelp: false,
			scrubberRect: { x: 0, y: 0, w: 0 },
			headerModeRect: { x: 0, y: 0, w: 0 },
			headerPlayRect: { x: 0, y: 0, w: 0 },
			inspectorVariantRects: [],
			raceCellRects: [],
		};

		this.rebuildTraces();

		this.canvas = new DemoCanvasRenderable(
			renderer,
			{
				id: "demo-canvas",
				width: "100%",
				height: "100%",
				onMouseDown: (ev: MouseEvent) =>
					this.handleMouse(ev),
				onMouseDrag: (ev: MouseEvent) =>
					this.handleMouse(ev),
				onMouseUp: (ev: MouseEvent) =>
					this.handleMouse(ev),
				onMouseMove: (ev: MouseEvent) =>
					this.handleMouseMove(ev),
			},
			this.state,
		);
		renderer.root.add(this.canvas);

		this.onKeyPressBound = (key: KeyEvent) => this.handleKey(key);
		this.onFrameBound = async (deltaMs: number) =>
			this.onFrame(deltaMs);

		renderer.keyInput.on("keypress", this.onKeyPressBound);
		renderer.setFrameCallback(this.onFrameBound);
		renderer.once("destroy", () => this.dispose());
	}

	private activeVariantsForPlan(plan: DemoPlan): DemoVariantSpec[] {
		if (plan.benchmarks.length > 0) {
			const bm = plan.benchmarks[0]!;
			const list: DemoVariantSpec[] = [];
			for (const name of bm.variants) {
				const found = plan.variants.find(
					(v) => v.name === name,
				);
				if (found) list.push(found);
			}
			if (list.length > 0) return list;
		}
		return plan.variants;
	}

	rebuildTraces(): void {
		const ds = this.state.plan.datasets[this.state.datasetIdx];
		if (!ds || ds.samples.length === 0) {
			this.state.players = [];
			this.state.finishOrder = [];
			return;
		}
		if (this.state.sizeIdx >= ds.samples.length)
			this.state.sizeIdx = 0;
		const sample = ds.samples[this.state.sizeIdx]!;
		const variants = this.activeVariantsForPlan(this.state.plan);
		if (this.state.variantIdx >= variants.length)
			this.state.variantIdx = 0;

		const players: TracePlayer[] = [];
		for (const v of variants) {
			const trace = buildVariantTrace(v, sample.data);
			players.push(new TracePlayer(trace));
		}

		// Compute finish rank order (fewest steps finishes first)
		const order = players
			.map((p, idx) => ({ idx, steps: p.totalSteps }))
			.sort((a, b) => a.steps - b.steps)
			.map((x) => x.idx);

		this.state.players = players;
		this.state.finishOrder = order;
		this.stepBudget = 0;
		this.canvas?.updateState(this.state);
	}

	private getMaxSteps(): number {
		if (this.state.mode === "single") {
			const p = this.state.players[this.state.variantIdx];
			return p ? p.totalSteps : 0;
		}
		let max = 0;
		for (const p of this.state.players) {
			if (p.totalSteps > max) max = p.totalSteps;
		}
		return max;
	}

	private getCurrentStep(): number {
		if (this.state.mode === "single") {
			const p = this.state.players[this.state.variantIdx];
			return p ? p.step : 0;
		}
		let max = 0;
		for (const p of this.state.players) {
			if (p.step > max) max = p.step;
		}
		return max;
	}

	seekAll(targetStep: number): void {
		if (this.state.mode === "single") {
			const p = this.state.players[this.state.variantIdx];
			p?.seek(targetStep);
		} else {
			for (const p of this.state.players) {
				p.seek(Math.min(p.totalSteps, targetStep));
			}
		}
		this.canvas.updateState(this.state);
	}

	stepDelta(delta: number): void {
		if (delta === 0) return;
		const cur = this.getCurrentStep();
		const max = this.getMaxSteps();
		const target = Math.max(0, Math.min(max, cur + delta));
		this.seekAll(target);
	}

	private advancePlayback(steps: number): void {
		if (steps <= 0) return;
		if (this.state.playDir === 1) {
			const cur = this.getCurrentStep();
			const max = this.getMaxSteps();
			const next = Math.min(max, cur + steps);
			this.seekAll(next);
			if (next >= max) {
				this.state.playing = false;
			}
		} else {
			const cur = this.getCurrentStep();
			const next = Math.max(0, cur - steps);
			this.seekAll(next);
			if (next <= 0) {
				this.state.playing = false;
			}
		}
	}

	private onFrame(deltaMs: number): void {
		if (this.destroyed) return;
		const clampedDelta = Math.min(Math.max(deltaMs, 0), 100);
		this.state.animTime += clampedDelta / 1000;
		if (deltaMs > 0 && deltaMs < 1000) {
			const instFps = 1000 / deltaMs;
			this.fpsSmooth =
				this.fpsSmooth * 0.88 + instFps * 0.12;
			this.state.fps = this.fpsSmooth;
		}
		if (this.state.playing && this.state.players.length > 0) {
			this.stepBudget +=
				(clampedDelta / 1000) *
				this.state.speedOpsPerSec;
			const whole = Math.floor(this.stepBudget);
			if (whole >= 1) {
				this.stepBudget -= whole;
				this.advancePlayback(whole);
			}
		}
		this.canvas.updateState(this.state);
	}

	private switchFile(delta: number): void {
		const n = this.state.availableFiles.length;
		if (n <= 1) {
			this.state.statusMessage =
				"Only 1 .qs file loaded (pass multiple files or run from repo root)";
			this.canvas.updateState(this.state);
			return;
		}
		const nextIdx = (this.state.fileIdx + delta + n) % n;
		const path = this.state.availableFiles[nextIdx]!;
		try {
			const plan = loadQsPlan(path, this.maxN);
			this.state.plan = plan;
			this.state.fileIdx = nextIdx;
			this.state.datasetIdx = 0;
			this.state.sizeIdx = 0;
			this.state.variantIdx = 0;
			this.state.playing = true;
			this.state.playDir = 1;
			this.state.statusMessage = `Switched suite -> ${path}`;
			this.rebuildTraces();
		} catch (err) {
			this.state.statusMessage = `Error loading ${path}: ${String(err)}`;
			this.canvas.updateState(this.state);
		}
	}

	private runNativeBenchmarks(): void {
		const ds = this.state.plan.datasets[this.state.datasetIdx];
		if (!ds) return;
		const hasCustomJit = this.state.players.some(
			(p) =>
				p.trace.variant.cflags !==
					"-O3 -march=native" ||
				p.trace.variant.pragma_unroll_count > 0 ||
				p.trace.variant.pragma_no_unroll ||
				p.trace.variant.pragma_vectorize ||
				p.trace.variant.pragma_no_vectorize,
		);
		this.state.nativeBenchRunning = true;
		this.state.statusMessage = hasCustomJit
			? `Running native C JIT benchmark (n=4096) for ${this.state.players.length} variants…`
			: `Running native C benchmark (n=4096) for ${this.state.players.length} variants…`;
		this.canvas.updateState(this.state);

		const benchN = 4096;
		let okCount = 0;
		for (const p of this.state.players) {
			const ns = benchVariantNativeNs(
				this.state.plan.path,
				ds.name,
				p.trace.variant.name,
				benchN,
				hasCustomJit,
			);
			if (ns > 0) {
				p.trace.nativeNs = ns;
				okCount++;
			}
		}
		this.state.nativeBenchRunning = false;
		this.state.statusMessage =
			okCount === this.state.players.length
				? `Native C benchmark complete (${okCount}/${this.state.players.length}, n=${benchN}, ${hasCustomJit ? "JIT .so" : "static"})`
				: `Native C benchmark: ${okCount}/${this.state.players.length} succeeded (n=${benchN}, check clang/build/jit logs)`;
		this.canvas.updateState(this.state);
	}

	handleMouseMove(ev: MouseEvent): void {
		this.state.mouse.x = ev.x;
		this.state.mouse.y = ev.y;
		this.state.mouse.active = true;
		this.canvas.updateState(this.state);
	}

	handleMouse(ev: MouseEvent): void {
		this.state.mouse.x = ev.x;
		this.state.mouse.y = ev.y;
		this.state.mouse.active = true;

		if (ev.type === "up") {
			if (this.state.mouse.draggingScrubber) {
				this.state.mouse.draggingScrubber = false;
				this.canvas.updateState(this.state);
			}
			return;
		}

		if (ev.type !== "down" && ev.type !== "drag") return;

		if (ev.type === "down") {
			this.state.mouse.clickX = ev.x;
			this.state.mouse.clickY = ev.y;
			this.state.mouse.clickTime = this.state.animTime;
		}

		if (this.state.showHelp) {
			if (ev.type === "down") {
				this.state.showHelp = false;
				this.canvas.updateState(this.state);
			}
			return;
		}

		// Header quick-toggle pills (SINGLE/RACE and PLAY/PAUSE)
		if (ev.type === "down") {
			const hm = this.state.headerModeRect;
			if (
				hm.w > 0 &&
				ev.y === hm.y &&
				ev.x >= hm.x &&
				ev.x < hm.x + hm.w
			) {
				this.state.mode =
					this.state.mode === "single"
						? "race"
						: "single";
				if (this.state.mode === "race") {
					const cur =
						this.state.players[
							this.state.variantIdx
						]?.step ?? 0;
					this.seekAll(cur);
				}
				this.state.statusMessage =
					this.state.mode === "race"
						? "Side-by-side Race view"
						: "Single-variant Deep Dive view";
				this.canvas.updateState(this.state);
				return;
			}
			const hp = this.state.headerPlayRect;
			if (
				hp.w > 0 &&
				ev.y === hp.y &&
				ev.x >= hp.x &&
				ev.x < hp.x + hp.w
			) {
				const cur = this.getCurrentStep();
				const max = this.getMaxSteps();
				if (!this.state.playing) {
					if (
						this.state.playDir === 1 &&
						cur >= max
					)
						this.seekAll(0);
					if (
						this.state.playDir === -1 &&
						cur <= 0
					)
						this.seekAll(max);
				}
				this.state.playing = !this.state.playing;
				this.stepBudget = 0;
				this.canvas.updateState(this.state);
				return;
			}
		}

		// Timeline scrubber click & drag (retains capture while dragging)
		const sc = this.state.scrubberRect;
		const onScrubber =
			sc.w > 0 &&
			ev.y === sc.y &&
			ev.x >= sc.x &&
			ev.x < sc.x + sc.w;
		if (
			onScrubber ||
			(ev.type === "drag" &&
				this.state.mouse.draggingScrubber &&
				sc.w > 0)
		) {
			this.state.mouse.draggingScrubber = true;
			const clampedX = Math.max(
				sc.x,
				Math.min(sc.x + sc.w - 1, ev.x),
			);
			const ratio =
				(clampedX - sc.x) / Math.max(1, sc.w - 1);
			const target = Math.round(ratio * this.getMaxSteps());
			this.state.playing = false;
			this.seekAll(target);
			return;
		}

		// Inspector variant list click in Single mode
		if (ev.type === "down" && this.state.mode === "single") {
			for (const row of this.state.inspectorVariantRects) {
				if (
					ev.y === row.y &&
					ev.x >= row.x &&
					ev.x < row.x + row.w
				) {
					this.state.variantIdx = row.variantIdx;
					this.state.statusMessage = `Selected variant #${row.variantIdx + 1}: ${this.state.players[row.variantIdx]?.trace.variant.name ?? ""}`;
					this.canvas.updateState(this.state);
					return;
				}
			}
		}

		if (ev.type === "down" && this.state.mode === "race") {
			for (const cell of this.state.raceCellRects) {
				if (
					ev.x >= cell.x &&
					ev.x < cell.x + cell.w &&
					ev.y >= cell.y &&
					ev.y < cell.y + cell.h
				) {
					if (
						this.state.variantIdx ===
						cell.variantIdx
					) {
						this.state.mode = "single";
					} else {
						this.state.variantIdx =
							cell.variantIdx;
					}
					this.state.statusMessage = `Focused variant: ${this.state.players[this.state.variantIdx]?.trace.variant.name ?? ""}`;
					this.canvas.updateState(this.state);
					return;
				}
			}
		}

		if (ev.type === "down") {
			this.canvas.updateState(this.state);
		}
	}

	handleKey(key: KeyEvent): void {
		const name = key.name;
		const seq = key.sequence;

		if (
			seq === "?" ||
			name === "?" ||
			(name === "/" && key.shift)
		) {
			this.state.showHelp = !this.state.showHelp;
			this.canvas.updateState(this.state);
			return;
		}

		if (this.state.showHelp) {
			if (
				name === "escape" ||
				name === "return" ||
				name === "space"
			) {
				this.state.showHelp = false;
				this.canvas.updateState(this.state);
				return;
			}
			if (name === "q" || (key.ctrl && name === "c")) {
				this.renderer.destroy();
				return;
			}
			return;
		}

		if (
			name === "q" ||
			name === "escape" ||
			(key.ctrl && name === "c")
		) {
			this.renderer.destroy();
			return;
		}

		if (name === "space") {
			const cur = this.getCurrentStep();
			const max = this.getMaxSteps();
			if (!this.state.playing) {
				if (this.state.playDir === 1 && cur >= max)
					this.seekAll(0);
				if (this.state.playDir === -1 && cur <= 0)
					this.seekAll(max);
			}
			this.state.playing = !this.state.playing;
			this.stepBudget = 0;
			this.canvas.updateState(this.state);
			return;
		}

		if (name === "right" || name === "l" || seq === ".") {
			this.state.playing = false;
			this.state.playDir = 1;
			this.stepDelta(key.shift ? 10 : 1);
			return;
		}

		if (name === "left" || name === "h" || seq === ",") {
			this.state.playing = false;
			this.state.playDir = -1;
			this.stepDelta(key.shift ? -10 : -1);
			return;
		}

		if (name === "r") {
			this.state.playDir = this.state.playDir === 1 ? -1 : 1;
			if (
				this.state.playDir === -1 &&
				this.getCurrentStep() === 0
			) {
				this.seekAll(this.getMaxSteps());
			}
			this.state.playing = true;
			this.stepBudget = 0;
			this.state.statusMessage =
				this.state.playDir === -1
					? "Rewinding playback (press r again for forward)"
					: "Forward playback";
			this.canvas.updateState(this.state);
			return;
		}

		if (name === "up" || seq === "+" || seq === "=") {
			if (this.speedIdx < SPEED_LADDER.length - 1)
				this.speedIdx++;
			this.state.speedOpsPerSec =
				SPEED_LADDER[this.speedIdx]!;
			this.state.statusMessage = `Speed: ${this.state.speedOpsPerSec} ops/s`;
			this.canvas.updateState(this.state);
			return;
		}

		if (name === "down" || seq === "-") {
			if (this.speedIdx > 0) this.speedIdx--;
			this.state.speedOpsPerSec =
				SPEED_LADDER[this.speedIdx]!;
			this.state.statusMessage = `Speed: ${this.state.speedOpsPerSec} ops/s`;
			this.canvas.updateState(this.state);
			return;
		}

		if (seq === "[") {
			this.state.playing = false;
			const jump = Math.max(
				5,
				Math.floor(this.getMaxSteps() * 0.05),
			);
			this.stepDelta(-jump);
			return;
		}

		if (seq === "]") {
			this.state.playing = false;
			const jump = Math.max(
				5,
				Math.floor(this.getMaxSteps() * 0.05),
			);
			this.stepDelta(jump);
			return;
		}

		if (seq === "0" || name === "home") {
			this.state.playing = false;
			this.seekAll(0);
			this.state.statusMessage = "Rewound to step 0";
			this.canvas.updateState(this.state);
			return;
		}

		if (seq === "G" || name === "end") {
			this.state.playing = false;
			this.seekAll(this.getMaxSteps());
			this.state.statusMessage =
				"Jumped to final sorted state";
			this.canvas.updateState(this.state);
			return;
		}

		if (name === "tab" || name === "m") {
			this.state.mode =
				this.state.mode === "single"
					? "race"
					: "single";
			// Synchronize players when entering race mode
			if (this.state.mode === "race") {
				const cur =
					this.state.players[
						this.state.variantIdx
					]?.step ?? 0;
				this.seekAll(cur);
			}
			this.state.statusMessage =
				this.state.mode === "race"
					? "Side-by-side Race view"
					: "Single-variant Deep Dive view";
			this.canvas.updateState(this.state);
			return;
		}

		if (seq >= "1" && seq <= "9") {
			const idx = Number(seq) - 1;
			if (idx < this.state.players.length) {
				this.state.variantIdx = idx;
				this.state.statusMessage = `Selected variant #${idx + 1}: ${this.state.players[idx]!.trace.variant.name}`;
				this.canvas.updateState(this.state);
			}
			return;
		}

		if (name === "v") {
			const n = this.state.players.length;
			if (n > 0) {
				this.state.variantIdx =
					(this.state.variantIdx +
						(key.shift ? n - 1 : 1)) %
					n;
				this.state.statusMessage = `Variant: ${this.state.players[this.state.variantIdx]!.trace.variant.name}`;
				this.canvas.updateState(this.state);
			}
			return;
		}

		if (name === "d") {
			const n = this.state.plan.datasets.length;
			if (n > 0) {
				this.state.datasetIdx =
					(this.state.datasetIdx +
						(key.shift ? n - 1 : 1)) %
					n;
				this.state.sizeIdx = 0;
				this.state.playing = true;
				this.state.playDir = 1;
				this.state.statusMessage = `Dataset: ${this.state.plan.datasets[this.state.datasetIdx]!.name}`;
				this.rebuildTraces();
			}
			return;
		}

		if (name === "s") {
			const ds =
				this.state.plan.datasets[
					this.state.datasetIdx
				];
			if (ds && ds.samples.length > 1) {
				this.state.sizeIdx =
					(this.state.sizeIdx +
						(key.shift
							? ds.samples.length - 1
							: 1)) %
					ds.samples.length;
				const smp = ds.samples[this.state.sizeIdx]!;
				this.state.playing = true;
				this.state.playDir = 1;
				this.state.statusMessage = `Size: n=${smp.effective_n}${smp.capped ? ` (capped from ${smp.requested_n})` : ""}`;
				this.rebuildTraces();
			}
			return;
		}

		if (name === "f") {
			this.switchFile(key.shift ? -1 : 1);
			return;
		}

		if (name === "j") {
			this.runNativeBenchmarks();
			return;
		}
	}

	dispose(): void {
		if (this.destroyed) return;
		this.destroyed = true;
		this.renderer.keyInput.off("keypress", this.onKeyPressBound);
		this.renderer.removeFrameCallback(this.onFrameBound);
	}
}
