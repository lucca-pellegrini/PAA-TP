// SPDX-License-Identifier: ISC

import { createCliRenderer } from "@opentui/core";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { DemoController, resolvePlanSelection } from "./controller.ts";
import { loadQsPlan } from "./ffi.ts";

const DEFAULT_DEMO_FILES = [
	"tui/simulations/demo_tp_official.qs",
	"tui/simulations/demo_extensions_pdq.qs",
	"tui/simulations/demo_jit_assembly.qs",
];

interface ParsedCliArgs {
	files: string[];
	maxN: number;
	mode?: "single" | "race";
	dataset?: string;
	variant?: string;
	paused: boolean;
}

function parseCliArgs(argv: string[]): ParsedCliArgs {
	const files: string[] = [];
	let maxN = 160;
	let mode: "single" | "race" | undefined;
	let dataset: string | undefined;
	let variant: string | undefined;
	let paused = false;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]!;
		if (arg === "--help" || arg === "-h") {
			console.log(
				[
					"Usage: bun tui/demo/index.ts [options] [simulation.qs ...]",
					"",
					"Options:",
					"  --max-n <N>           Cap evaluated vector size for visual clarity (default: 160)",
					"  --single              Start in single-variant deep-dive view",
					"  --race                Start in side-by-side multi-variant race view",
					"  -d, --dataset <name>  Select initial dataset by name",
					"  -v, --variant <name>  Select initial variant by name (implies --single unless --race)",
					"  --paused              Start paused at step 0",
					"  -h, --help            Show this help",
					"",
					"If no .qs file is provided, loads the synthetic demo suites in tui/simulations/.",
				].join("\n"),
			);
			process.exit(0);
		} else if (arg === "--max-n" && i + 1 < argv.length) {
			const parsed = Number(argv[++i]);
			if (Number.isFinite(parsed) && parsed >= 8)
				maxN = Math.floor(parsed);
		} else if (arg.startsWith("--max-n=")) {
			const parsed = Number(arg.slice("--max-n=".length));
			if (Number.isFinite(parsed) && parsed >= 8)
				maxN = Math.floor(parsed);
		} else if (
			(arg === "--dataset" || arg === "-d") &&
			i + 1 < argv.length
		) {
			dataset = argv[++i];
		} else if (arg.startsWith("--dataset=")) {
			dataset = arg.slice("--dataset=".length);
		} else if (
			(arg === "--variant" || arg === "-v") &&
			i + 1 < argv.length
		) {
			variant = argv[++i];
		} else if (arg.startsWith("--variant=")) {
			variant = arg.slice("--variant=".length);
		} else if (arg === "--single") {
			mode = "single";
		} else if (arg === "--race") {
			mode = "race";
		} else if (arg === "--paused") {
			paused = true;
		} else if (!arg.startsWith("-")) {
			files.push(arg);
		}
	}

	// Always include the synthetic demo suites for quick switching via 'f'
	const combined: string[] = [...files];
	for (const def of DEFAULT_DEMO_FILES) {
		const full = resolve(process.cwd(), def);
		if (
			existsSync(full) &&
			!combined.some(
				(f) => resolve(process.cwd(), f) === full,
			)
		) {
			combined.push(def);
		}
	}

	return { files: combined, maxN, mode, dataset, variant, paused };
}

async function main(): Promise<void> {
	const args = parseCliArgs(process.argv.slice(2));
	if (args.files.length === 0) {
		console.error("Error: no .qs simulation file found.");
		process.exit(1);
	}

	// Validate file, dataset, and variant before entering alternate screen
	try {
		const checkPlan = loadQsPlan(args.files[0]!, args.maxN);
		resolvePlanSelection(checkPlan, args.dataset, args.variant);
	} catch (err) {
		console.error(
			`Error: ${err instanceof Error ? err.message : String(err)}`,
		);
		process.exit(1);
	}

	const renderer = await createCliRenderer({
		exitOnCtrlC: true,
		targetFps: 60,
		maxFps: 60,
		useMouse: true,
		enableMouseMovement: true,
		screenMode: "alternate-screen",
		backgroundColor: "#1e1e2e",
	});

	renderer.setTerminalTitle(
		"Quicksort Lab — Interactive OpenTUI Visualizer",
	);

	try {
		new DemoController(renderer, {
			files: args.files,
			initialFileIdx: 0,
			maxN: args.maxN,
			initialMode: args.mode,
			initialDataset: args.dataset,
			initialVariant: args.variant,
			autoPlay: !args.paused,
		});
		renderer.start();
		await renderer.closed;
	} finally {
		renderer.destroy();
		await renderer.closed;
	}
}

await main();
