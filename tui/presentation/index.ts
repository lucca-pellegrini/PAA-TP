// SPDX-License-Identifier: ISC

/**
 * Entrypoint for the 60fps OpenTUI animated presentation (`make present` / `bun tui/presentation/index.ts`).
 * Supports cleanly suspending the presentation to spawn the live interactive Quicksort visualizer
 * (`tui/demo/index.ts`) and seamlessly resuming right where the presenter left off.
 */

import { createCliRenderer } from "@opentui/core";
import { resolve } from "node:path";
import { PresentationController } from "./controller.ts";
import type { DemoSpec } from "./data.ts";
import { loadPresentationLogos } from "./logos.ts";

interface CliOpts {
	initialSlide: number;
	allowDiskImages: boolean;
}

function parseArgs(argv: string[]): CliOpts {
	let initialSlide = 0;
	let allowDiskImages = true;
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i]!;
		if (a === "--help" || a === "-h") {
			console.log(
				[
					"Usage: bun tui/presentation/index.ts [options]",
					"",
					"Options:",
					"  -s, --slide <1..14>  Start on a specific 1-based slide number",
					"  --no-assets          Use procedural fallback logos instead of disk PNGs",
					"  -h, --help           Show this help",
				].join("\n"),
			);
			process.exit(0);
		} else if (
			(a === "--slide" || a === "-s") &&
			i + 1 < argv.length
		) {
			const n = Number(argv[++i]);
			if (Number.isFinite(n) && n >= 1)
				initialSlide = Math.floor(n) - 1;
		} else if (a.startsWith("--slide=")) {
			const n = Number(a.slice("--slide=".length));
			if (Number.isFinite(n) && n >= 1)
				initialSlide = Math.floor(n) - 1;
		} else if (a === "--no-assets") {
			allowDiskImages = false;
		}
	}
	return { initialSlide, allowDiskImages };
}

async function main(): Promise<void> {
	const opts = parseArgs(process.argv.slice(2));
	const logos = await loadPresentationLogos(opts.allowDiskImages);

	const renderer = await createCliRenderer({
		exitOnCtrlC: true,
		targetFps: 60,
		maxFps: 60,
		useMouse: true,
		enableMouseMovement: true,
		screenMode: "alternate-screen",
		backgroundColor: "#11111b",
	});

	renderer.setTerminalTitle(
		"Trabalho Prático de PAA — Quicksort em C23 (PUC Minas)",
	);

	const repoRoot = resolve(import.meta.dir, "../..");
	const launchDemo = async (demo: DemoSpec): Promise<void> => {
		await renderer.suspend();
		try {
			Bun.spawnSync(
				["bun", "tui/demo/index.ts", ...demo.args],
				{
					cwd: repoRoot,
					stdin: "inherit",
					stdout: "inherit",
					stderr: "inherit",
				},
			);
		} finally {
			await renderer.resume();
		}
	};

	const ctrl = new PresentationController(renderer, {
		logos,
		initialSlide: opts.initialSlide,
		onLaunchDemo: launchDemo,
	});

	try {
		renderer.start();
		await renderer.closed;
	} finally {
		ctrl.dispose();
		renderer.destroy();
		await renderer.closed;
	}
}

await main();
