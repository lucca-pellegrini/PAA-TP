// SPDX-License-Identifier: ISC

import { describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { DemoController } from "./controller.ts";
import { benchVariantNativeNs, loadQsPlan } from "./ffi.ts";
import { buildVariantTrace, TracePlayer } from "./tracer.ts";

const SYNTHETIC_SUITES = [
	"tui/simulations/demo_tp_official.qs",
	"tui/simulations/demo_extensions_pdq.qs",
	"tui/simulations/demo_jit_assembly.qs",
];

function isSorted(arr: Int32Array, order: "asc" | "desc"): boolean {
	for (let i = 1; i < arr.length; i++) {
		if (
			order === "asc"
				? arr[i - 1]! > arr[i]!
				: arr[i - 1]! < arr[i]!
		)
			return false;
	}
	return true;
}

function sortedCopy(arr: Int32Array, order: "asc" | "desc"): Int32Array {
	const copy = arr.slice();
	copy.sort((a, b) => (order === "asc" ? a - b : b - a));
	return copy;
}

describe("Quicksort OpenTUI Demo", () => {
	test("C bridge loads all 3 synthetic .qs suites and real report/algebra .qs files", () => {
		for (const path of SYNTHETIC_SUITES) {
			const plan = loadQsPlan(path, 160);
			expect(plan.datasets.length).toBeGreaterThan(0);
			expect(plan.variants.length).toBeGreaterThan(0);
			expect(plan.benchmarks.length).toBe(1);
			for (const ds of plan.datasets) {
				expect(ds.samples.length).toBe(4);
				expect(ds.samples[0]!.effective_n).toBe(80);
			}
		}

		// Pointing at real full-scale report suite safely caps huge sizes (100M -> 120)
		const fullTp = loadQsPlan("simulations/tp_official.qs", 120);
		expect(fullTp.datasets.length).toBe(5);
		expect(fullTp.variants.length).toBe(4);
		expect(fullTp.datasets[0]!.samples[0]!.capped).toBe(true);
		expect(fullTp.datasets[0]!.samples[0]!.effective_n).toBe(120);

		// Pointing at algebraic vector expressions file works via real Flex+Bison+qs_vexpr_eval
		const alg = loadQsPlan("simulations/04_vec_algebra.qs", 120);
		expect(alg.datasets.length).toBeGreaterThan(0);
		expect(
			alg.datasets[0]!.samples[0]!.data.length,
		).toBeGreaterThan(0);
	});

	test("Tracer sorts every variant across every synthetic dataset and supports exact bidirectional rewind/seek", () => {
		for (const path of SYNTHETIC_SUITES) {
			const plan = loadQsPlan(path, 160);
			for (const ds of plan.datasets) {
				const sample = ds.samples[1]!; // n=48 for crisp fast exhaustive check
				for (const variant of plan.variants) {
					const trace = buildVariantTrace(
						variant,
						sample.data,
					);
					const player = new TracePlayer(trace);
					const expected = sortedCopy(
						trace.initial,
						variant.order,
					);

					// Step forward all the way to the end
					player.stepForward(player.totalSteps);
					expect(player.isDone).toBe(true);
					expect(
						isSorted(
							player.arr,
							variant.order,
						),
					).toBe(true);
					expect(Array.from(player.arr)).toEqual(
						Array.from(expected),
					);

					// Rewind step-by-step back to 0 and verify exact initial array recovery
					player.stepBackward(player.totalSteps);
					expect(player.step).toBe(0);
					expect(Array.from(player.arr)).toEqual(
						Array.from(trace.initial),
					);

					// Random seek parity check against step-by-step replay
					const mid = Math.floor(
						player.totalSteps / 2,
					);
					player.seek(mid);
					const seekSnap = Array.from(
						player.arr,
					);
					const refPlayer = new TracePlayer(
						trace,
					);
					refPlayer.stepForward(mid);
					expect(seekSnap).toEqual(
						Array.from(refPlayer.arr),
					);
				}
			}
		}
	});

	test("Native C micro-benchmark bridge returns positive nanosecond timings (static and JIT)", () => {
		const nsStatic = benchVariantNativeNs(
			"tui/simulations/demo_tp_official.qs",
			"random",
			"hybrid_med3",
			2048,
			false,
		);
		expect(nsStatic).toBeGreaterThan(0);

		const jitPlan = loadQsPlan(
			"tui/simulations/demo_jit_assembly.qs",
			160,
		);
		for (const v of jitPlan.variants) {
			const nsJit = benchVariantNativeNs(
				jitPlan.path,
				"jit_random",
				v.name,
				2048,
				true,
			);
			expect(nsJit).toBeGreaterThan(0);
		}
	});

	test("OpenTUI DemoCanvasRenderable renders Race and Single views cleanly and handles interactive controls", async () => {
		const setup = await createTestRenderer({
			width: 132,
			height: 38,
		});
		try {
			const ctrl = new DemoController(setup.renderer, {
				files: SYNTHETIC_SUITES,
				initialFileIdx: 0,
				maxN: 160,
				initialMode: "race",
				autoPlay: false,
			});

			await setup.renderOnce();
			const raceFrame0 = setup.captureCharFrame();
			expect(raceFrame0).toContain("QUICKSORT LAB");
			expect(raceFrame0).toContain("RACE");
			expect(raceFrame0).toContain("trad_fixed");
			expect(raceFrame0).toContain("hybrid_med3");

			// Step forward 25 steps and verify progress
			ctrl.stepDelta(25);
			await setup.renderOnce();
			expect(ctrl.state.players[0]!.step).toBe(25);

			// Step backward 10 steps (rewind check)
			ctrl.stepDelta(-10);
			await setup.renderOnce();
			expect(ctrl.state.players[0]!.step).toBe(15);

			// Toggle to Single Deep-Dive view via Tab key
			setup.mockInput.pressTab();
			await setup.renderOnce();
			const singleFrame = setup.captureCharFrame();
			expect(ctrl.state.mode).toBe("single");
			expect(singleFrame).toContain("SINGLE");
			expect(singleFrame).toContain("Inspector & Variants");
			expect(singleFrame).toContain("Operation Tape");
			expect(singleFrame).toContain(
				"Call Stack / Partition Tree",
			);

			// Switch suite with 'f' -> demo_extensions_pdq.qs (7 variants including parallel_4t, pdq_sort)
			setup.mockInput.pressKey("f");
			await setup.renderOnce();
			expect(ctrl.state.plan.path).toContain(
				"demo_extensions_pdq.qs",
			);
			expect(
				ctrl.state.players.some(
					(p) =>
						p.trace.variant.name ===
						"pdq_sort",
				),
			).toBe(true);
			expect(
				ctrl.state.players.some(
					(p) =>
						p.trace.variant.name ===
						"parallel_4t",
				),
			).toBe(true);

			// Jump to end ('G') and back to start ('0')
			setup.mockInput.pressKey("G", { shift: true });
			await setup.renderOnce();
			expect(
				ctrl.state.players[ctrl.state.variantIdx]!
					.isDone,
			).toBe(true);

			setup.mockInput.pressKey("0");
			await setup.renderOnce();
			expect(
				ctrl.state.players[ctrl.state.variantIdx]!
					.step,
			).toBe(0);

			// Toggle legend modal with '?' and close cleanly without destroying renderer
			setup.mockInput.pressKey("?");
			await setup.renderOnce();
			const helpFrame = setup.captureCharFrame();
			expect(ctrl.state.showHelp).toBe(true);
			expect(helpFrame).toContain(
				"Color Legend & Visualizer Guide",
			);
			expect(helpFrame).toContain("Pivot (P)");
			expect(helpFrame).toContain("Parallel Workers:");

			setup.mockInput.pressKey("?");
			await setup.renderOnce();
			expect(ctrl.state.showHelp).toBe(false);
			expect(setup.renderer.isDestroyed).toBe(false);

			// Also verify Escape closes modal when open instead of quitting
			setup.mockInput.pressKey("?");
			expect(ctrl.state.showHelp).toBe(true);
			ctrl.handleKey({
				name: "escape",
				sequence: "\x1b",
				ctrl: false,
				shift: false,
				meta: false,
				option: false,
			} as never);
			await setup.renderOnce();
			expect(ctrl.state.showHelp).toBe(false);
			expect(setup.renderer.isDestroyed).toBe(false);

			// Resize stress check (compact 80x24 terminal)
			setup.resize(80, 24);
			await setup.renderOnce();
			const smallFrame = setup.captureCharFrame();
			expect(smallFrame).toContain("QUICKSORT LAB");
		} finally {
			await setup.dispose();
		}
	});

	test("Selecting initial dataset and variant works on simulations/03_partial_sort.qs", async () => {
		const setup = await createTestRenderer({
			width: 120,
			height: 32,
		});
		try {
			const ctrl = new DemoController(setup.renderer, {
				files: ["simulations/03_partial_sort.qs"],
				initialMode: "single",
				initialVariant: "pdq_adaptive",
				initialDataset: "ps_25",
				autoPlay: false,
			});

			await setup.renderOnce();
			const frame = setup.captureCharFrame();
			expect(ctrl.state.mode).toBe("single");
			expect(
				ctrl.state.plan.datasets[
					ctrl.state.datasetIdx
				]!.name,
			).toBe("ps_25");
			expect(
				ctrl.state.players[ctrl.state.variantIdx]!
					.trace.variant.name,
			).toBe("pdq_adaptive");
			expect(frame).toContain("ps_25");
			expect(frame).toContain("pdq_adaptive");
		} finally {
			await setup.dispose();
		}
	});

	test("Mouse hover & click reactivity works across scrubber, race cards, header pills, and single bars", async () => {
		const setup = await createTestRenderer({
			width: 140,
			height: 40,
		});
		try {
			const ctrl = new DemoController(setup.renderer, {
				files: SYNTHETIC_SUITES,
				initialFileIdx: 0,
				maxN: 80,
				initialMode: "race",
				autoPlay: false,
			});

			await setup.renderOnce();
			expect(ctrl.state.scrubberRect.w).toBeGreaterThan(20);
			expect(
				ctrl.state.raceCellRects.length,
			).toBeGreaterThan(1);

			// 1. Hover scrubber: shows preview arrow without seeking
			const sc = ctrl.state.scrubberRect;
			const midX = sc.x + Math.floor(sc.w / 2);
			ctrl.handleMouseMove({
				type: "move",
				x: midX,
				y: sc.y,
			} as never);
			await setup.renderOnce();
			const scrubHoverFrame = setup.captureCharFrame();
			expect(scrubHoverFrame).toContain("▲");
			expect(scrubHoverFrame).toContain("→ ");
			expect(ctrl.state.players[0]!.step).toBe(0);

			// 2. Hover race card: shows inspect hint
			const cell1 = ctrl.state.raceCellRects[1]!;
			ctrl.handleMouseMove({
				type: "move",
				x: cell1.x + 4,
				y: cell1.y + 2,
			} as never);
			await setup.renderOnce();
			const raceHoverFrame = setup.captureCharFrame();
			expect(raceHoverFrame).toContain("▸ inspect");

			// 3. Click header mode pill -> toggles to single view
			const hm = ctrl.state.headerModeRect;
			ctrl.handleMouse({
				type: "down",
				x: hm.x + 1,
				y: hm.y,
			} as never);
			await setup.renderOnce();
			expect(ctrl.state.mode).toBe("single");

			// 4. Hover over bar chart in Single view -> shows live arr[idx] = val readout
			ctrl.handleMouseMove({
				type: "move",
				x: 20,
				y: 10,
			} as never);
			await setup.renderOnce();
			const singleHoverFrame = setup.captureCharFrame();
			expect(singleHoverFrame).toContain("arr[");

			// 5. Click second variant row in Inspector -> selects variant 1
			expect(
				ctrl.state.inspectorVariantRects.length,
			).toBeGreaterThan(1);
			const row1 = ctrl.state.inspectorVariantRects[1]!;
			ctrl.handleMouse({
				type: "down",
				x: row1.x + 2,
				y: row1.y,
			} as never);
			await setup.renderOnce();
			expect(ctrl.state.variantIdx).toBe(1);

			// 6. Click & drag scrubber -> seeks and clears draggingScrubber on up
			ctrl.handleMouse({
				type: "down",
				x: midX,
				y: sc.y,
			} as never);
			expect(ctrl.state.mouse.draggingScrubber).toBe(true);
			expect(
				ctrl.state.players[ctrl.state.variantIdx]!
					.step,
			).toBeGreaterThan(0);
			ctrl.handleMouse({
				type: "up",
				x: midX,
				y: sc.y,
			} as never);
			expect(ctrl.state.mouse.draggingScrubber).toBe(false);
		} finally {
			await setup.dispose();
		}
	});
});
