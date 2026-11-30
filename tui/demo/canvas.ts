// SPDX-License-Identifier: ISC

import {
	RGBA,
	Renderable,
	type NativeRenderableIntegration,
	type OptimizedBuffer,
	type RenderableOptions,
	type RenderContext,
} from "@opentui/core";
import {
	EventKind,
	type DemoPlan,
	type TraceEvent,
	type VariantTrace,
} from "./types.ts";
import { formatEventLine, type TracePlayer } from "./tracer.ts";

// Catppuccin Mocha palette matching tui/src/root.zig
const C = {
	crust: RGBA.fromHex("#11111b"),
	mantle: RGBA.fromHex("#181825"),
	base: RGBA.fromHex("#1e1e2e"),
	rangeTint: RGBA.fromHex("#27273c"),
	surface0: RGBA.fromHex("#313244"),
	surface1: RGBA.fromHex("#45475a"),
	surface2: RGBA.fromHex("#585b70"),
	overlay0: RGBA.fromHex("#6c7086"),
	subtext0: RGBA.fromHex("#a6adc8"),
	text: RGBA.fromHex("#cdd6f4"),
	bright: RGBA.fromHex("#ffffff"),
	blue: RGBA.fromHex("#89b4fa"),
	lavender: RGBA.fromHex("#b4befe"),
	sapphire: RGBA.fromHex("#74c7ec"),
	sky: RGBA.fromHex("#89dceb"),
	teal: RGBA.fromHex("#94e2d5"),
	green: RGBA.fromHex("#a6e3a1"),
	yellow: RGBA.fromHex("#f9e2af"),
	peach: RGBA.fromHex("#fab387"),
	red: RGBA.fromHex("#f38ba8"),
	mauve: RGBA.fromHex("#cba6f7"),
	flamingo: RGBA.fromHex("#f2cdcd"),
};

const WORKER_COLORS = [
	C.blue,
	C.green,
	C.peach,
	C.mauve,
	C.teal,
	C.flamingo,
	C.sky,
	C.yellow,
];
const VBLOCKS = [" ", "▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];
const HBLOCKS = [" ", "▏", "▎", "▍", "▌", "▋", "▊", "▉", "█"];
const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

export type ViewMode = "single" | "race";
export type PlayDir = 1 | -1;

export interface DemoMouseState {
	x: number;
	y: number;
	active: boolean;
	draggingScrubber: boolean;
	clickX: number;
	clickY: number;
	clickTime: number;
}

export interface DemoState {
	plan: DemoPlan;
	availableFiles: string[];
	fileIdx: number;
	datasetIdx: number;
	sizeIdx: number;
	variantIdx: number;
	mode: ViewMode;
	playing: boolean;
	playDir: PlayDir;
	speedOpsPerSec: number;
	fps: number;
	animTime: number;
	mouse: DemoMouseState;
	players: TracePlayer[];
	finishOrder: number[];
	statusMessage: string;
	nativeBenchRunning: boolean;
	showHelp: boolean;
	scrubberRect: { x: number; y: number; w: number };
	headerModeRect: { x: number; y: number; w: number };
	headerPlayRect: { x: number; y: number; w: number };
	inspectorVariantRects: Array<{
		x: number;
		y: number;
		w: number;
		variantIdx: number;
	}>;
	raceCellRects: Array<{
		x: number;
		y: number;
		w: number;
		h: number;
		variantIdx: number;
	}>;
}

function clamp01(v: number): number {
	return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function lerpRgba(a: RGBA, b: RGBA, t: number): RGBA {
	const u = clamp01(t);
	return RGBA.fromValues(
		a.r + (b.r - a.r) * u,
		a.g + (b.g - a.g) * u,
		a.b + (b.b - a.b) * u,
		1,
	);
}

/**
 * Unobtrusive ambient background tint for bar-chart cells:
 * blends a soft mouse aura and a brief expanding click ripple into the existing
 * cell background without ever overwriting text or taking extra screen space.
 */
function ambientCellBg(
	baseBg: RGBA,
	cx: number,
	cy: number,
	st: DemoState,
): RGBA {
	let tint = 0;
	let tintCol = C.blue;

	if (st.mouse.active) {
		const dx = cx - st.mouse.x;
		const dy = (cy - st.mouse.y) * 2.0; // aspect ratio correction
		const d2 = dx * dx + dy * dy;
		if (d2 < 81) {
			const aura = Math.exp(-d2 / 24) * 0.14;
			if (aura > tint) {
				tint = aura;
				tintCol = C.sapphire;
			}
		}
	}

	const age = st.animTime - st.mouse.clickTime;
	if (age >= 0 && age < 0.55) {
		const dx = cx - st.mouse.clickX;
		const dy = (cy - st.mouse.clickY) * 2.0;
		const dist = Math.sqrt(dx * dx + dy * dy);
		const ringR = age * 46;
		const ringDiff = Math.abs(dist - ringR);
		if (ringDiff < 2.6) {
			const wave =
				(1 - ringDiff / 2.6) * (1 - age / 0.55) * 0.28;
			if (wave > tint) {
				tint = wave;
				tintCol = C.lavender;
			}
		}
	}

	return tint > 0.01 ? lerpRgba(baseBg, tintCol, tint) : baseBg;
}

function trunc(s: string, maxLen: number): string {
	if (maxLen <= 0) return "";
	if (s.length <= maxLen) return s;
	if (maxLen === 1) return "…";
	return s.slice(0, maxLen - 1) + "…";
}

function fmtNum(n: number): string {
	if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
	if (n >= 10_000) return `${(n / 1_000).toFixed(1)}k`;
	return String(n);
}

function fmtNs(ns: number): string {
	if (ns >= 1e6) return `${(ns / 1e6).toFixed(2)}ms`;
	if (ns >= 1e3) return `${(ns / 1e3).toFixed(1)}us`;
	return `${ns.toFixed(0)}ns`;
}

function drawTextClamped(
	buf: OptimizedBuffer,
	text: string,
	x: number,
	y: number,
	maxW: number,
	fg: RGBA,
	bg?: RGBA,
): void {
	if (maxW <= 0 || y < 0 || y >= buf.height || x >= buf.width) return;
	const clipped = trunc(text, Math.min(maxW, buf.width - x));
	if (clipped.length > 0) buf.drawText(clipped, x, y, fg, bg);
}

function drawHLine(
	buf: OptimizedBuffer,
	x: number,
	y: number,
	w: number,
	fg: RGBA,
	bg: RGBA,
	leftCh = "─",
	rightCh = "─",
): void {
	if (w <= 0 || y < 0 || y >= buf.height) return;
	for (let dx = 0; dx < w; dx++) {
		const ch = dx === 0 ? leftCh : dx === w - 1 ? rightCh : "─";
		buf.setCell(x + dx, y, ch, fg, bg);
	}
}

function drawVLine(
	buf: OptimizedBuffer,
	x: number,
	y: number,
	h: number,
	fg: RGBA,
	bg: RGBA,
): void {
	if (h <= 0 || x < 0 || x >= buf.width) return;
	for (let dy = 0; dy < h; dy++) {
		buf.setCell(x, y + dy, "│", fg, bg);
	}
}

function drawProgressBar(
	buf: OptimizedBuffer,
	x: number,
	y: number,
	w: number,
	ratio: number,
	fillFg: RGBA,
	trackFg: RGBA,
	bg: RGBA,
	fillEndFg?: RGBA,
	shimmerTime = -1,
): void {
	if (w <= 0 || y < 0 || y >= buf.height) return;
	const r = Math.max(0, Math.min(1, ratio));
	const eighths = Math.round(r * w * 8);
	const full = Math.floor(eighths / 8);
	const rem = eighths % 8;
	const shimmerPos =
		shimmerTime >= 0 && full > 2
			? ((shimmerTime * 1.4) % 1.35) * full - 1.5
			: -100;
	for (let dx = 0; dx < w; dx++) {
		if (dx < full || (dx === full && rem > 0)) {
			const gradT = w > 1 ? dx / (w - 1) : 0;
			let col = fillEndFg
				? lerpRgba(fillFg, fillEndFg, gradT)
				: fillFg;
			if (shimmerPos > -50) {
				const dist = Math.abs(dx - shimmerPos);
				if (dist < 3.0) {
					const glow = (1 - dist / 3.0) * 0.48;
					col = lerpRgba(col, C.bright, glow);
				}
			}
			const ch = dx < full ? "█" : HBLOCKS[rem]!;
			buf.setCell(x + dx, y, ch, col, bg);
		} else {
			buf.setCell(x + dx, y, "░", trackFg, bg);
		}
	}
}

function pickBarColor(
	idx: number,
	valNorm: number,
	ev: TraceEvent,
	isDone: boolean,
	isParallel: boolean,
	workerForIdx: number,
): RGBA {
	if (isDone) return C.green;
	if (ev.kind === EventKind.Swap && (idx === ev.i || idx === ev.j))
		return C.red;
	if (ev.kind === EventKind.Move && (idx === ev.i || idx === ev.j))
		return C.peach;
	if (ev.kind === EventKind.Compare && (idx === ev.i || idx === ev.j))
		return C.sky;
	if (ev.pivotIdx === idx) return C.yellow;
	if (ev.kind === EventKind.PdqShuffle && idx >= ev.i && idx <= ev.j)
		return C.flamingo;
	if (ev.kind === EventKind.PdqPartialOk && idx >= ev.i && idx <= ev.j)
		return C.green;
	if (
		ev.kind === EventKind.HeapsortFallback &&
		idx >= ev.i &&
		idx <= ev.j
	)
		return C.red;

	if (isParallel && workerForIdx >= 0) {
		return WORKER_COLORS[workerForIdx % WORKER_COLORS.length]!;
	}

	const inRange = idx >= ev.low && idx <= ev.high;
	if (inRange) {
		if (
			ev.phase === "insertion" ||
			ev.phase === "binary_insertion" ||
			ev.phase === "pdq_ins"
		)
			return C.mauve;
		if (ev.phase === "shell") return C.teal;
		if (ev.phase === "heapsort") return C.peach;
		return valNorm > 0.66
			? C.lavender
			: valNorm > 0.33
				? C.blue
				: C.sapphire;
	}
	return C.surface2;
}

function drawBars(
	buf: OptimizedBuffer,
	x: number,
	y: number,
	w: number,
	h: number,
	player: TracePlayer,
	showRuler: boolean,
	st: DemoState,
): void {
	if (w <= 0 || h <= 0) return;
	const trace: VariantTrace = player.trace;
	const arr = player.arr;
	const n = arr.length;
	const ev = player.currentEvent;
	const isDone = player.isDone;
	const isParallel = trace.variant.execution === "parallel";

	const barH = showRuler && h >= 3 ? h - 1 : h;
	if (n === 0 || barH <= 0) return;

	const span = Math.max(1, trace.maxVal - trace.minVal);
	const totalSubRows = barH * 8;

	// Precompute per-index worker ownership for parallel visualization
	let workerMap: Int8Array | null = null;
	if (isParallel && !isDone && ev.activeStack.length > 0) {
		workerMap = new Int8Array(n);
		workerMap.fill(-1);
		for (const iv of ev.activeStack) {
			if (iv.workerId >= 0) {
				const lo = Math.max(0, iv.low);
				const hi = Math.min(n - 1, iv.high);
				for (let k = lo; k <= hi; k++)
					workerMap[k] = iv.workerId;
			}
		}
	}

	// Column-to-element mapping:
	// - When w >= n, each element gets floor(w/n) columns centered across w.
	// - When w < n, each column aggregates a bucket [idxStart..idxEnd] and highlights active events inside it.
	const totalCols =
		w >= n ? Math.min(w, n * Math.max(1, Math.floor(w / n))) : w;
	const colWidth = w >= n ? Math.max(1, Math.floor(w / n)) : 1;
	const startX = x + Math.floor((w - totalCols) / 2);

	const idxToCol = (idx: number): number => {
		if (idx < 0 || idx >= n) return -1;
		if (w >= n)
			return (
				startX +
				idx * colWidth +
				Math.floor(colWidth / 2)
			);
		return startX + Math.min(w - 1, Math.floor((idx * w) / n));
	};

	// Detect hovered bar column in Single view (zero extra space: readout sits on ruler row)
	let hoverCol = -1;
	let hoverInfo = "";
	if (
		showRuler &&
		st.mouse.active &&
		!st.showHelp &&
		st.mouse.y >= y &&
		st.mouse.y < y + barH &&
		st.mouse.x >= startX &&
		st.mouse.x < startX + totalCols
	) {
		hoverCol =
			w >= n
				? Math.floor((st.mouse.x - startX) / colWidth)
				: st.mouse.x - startX;
	}

	const colsCount = w >= n ? n : w;
	for (let c = 0; c < colsCount; c++) {
		let repIdx: number;
		let val: number;
		let inRange: boolean;
		let workerId = -1;

		if (w >= n) {
			repIdx = c;
			val = arr[c]!;
			inRange = !isDone && c >= ev.low && c <= ev.high;
			if (workerMap) workerId = workerMap[c]!;
		} else {
			const i0 = Math.floor((c * n) / w);
			const i1 = Math.max(
				i0,
				Math.floor(((c + 1) * n) / w) - 1,
			);
			// Prefer highlighting an active event index if it falls in this bucket
			repIdx = i0;
			let sum = 0;
			for (let k = i0; k <= i1; k++) sum += arr[k]!;
			val = Math.round(sum / (i1 - i0 + 1));
			if (ev.i >= i0 && ev.i <= i1) {
				repIdx = ev.i;
				val = arr[ev.i]!;
			} else if (ev.j >= i0 && ev.j <= i1) {
				repIdx = ev.j;
				val = arr[ev.j]!;
			} else if (ev.pivotIdx >= i0 && ev.pivotIdx <= i1) {
				repIdx = ev.pivotIdx;
				val = arr[ev.pivotIdx]!;
			}
			inRange = !isDone && i1 >= ev.low && i0 <= ev.high;
			if (workerMap) workerId = workerMap[repIdx]!;
		}

		const isHoveredCol = c === hoverCol;
		if (isHoveredCol) {
			hoverInfo = ` arr[${repIdx}] = ${val} `;
		}

		const norm = (val - trace.minVal) / span;
		const subH = Math.max(
			1,
			Math.round(norm * (totalSubRows - 1)) + 1,
		);
		let fg = pickBarColor(
			repIdx,
			norm,
			ev,
			isDone,
			isParallel,
			workerId,
		);
		if (isHoveredCol) {
			fg = lerpRgba(fg, C.bright, 0.35);
		}
		const baseBg = isHoveredCol
			? C.surface0
			: inRange
				? C.rangeTint
				: C.base;

		const bx = w >= n ? startX + c * colWidth : startX + c;
		const bw = w >= n ? colWidth : 1;

		for (let row = 0; row < barH; row++) {
			const rowFromBottom = barH - 1 - row;
			const rowBottomSub = rowFromBottom * 8;
			const fill = Math.max(
				0,
				Math.min(8, subH - rowBottomSub),
			);
			const ch = VBLOCKS[fill]!;
			const cy = y + row;
			for (let dx = 0; dx < bw; dx++) {
				// Leave a hairline gap between wide bars (>=3 cols) for crisp visual separation
				const isGap = bw >= 3 && dx === bw - 1;
				const cx = bx + dx;
				const bg = ambientCellBg(baseBg, cx, cy, st);
				buf.setCell(cx, cy, isGap ? " " : ch, fg, bg);
			}
		}
	}

	if (showRuler && h >= 3) {
		const ry = y + barH;
		buf.fillRect(x, ry, w, 1, C.mantle);
		if (!isDone) {
			const cLo = idxToCol(ev.low);
			const cHi = idxToCol(ev.high);
			if (cLo >= x && cLo < x + w)
				buf.setCell(
					cLo,
					ry,
					"L",
					C.overlay0,
					C.mantle,
				);
			if (cHi >= x && cHi < x + w)
				buf.setCell(
					cHi,
					ry,
					"H",
					C.overlay0,
					C.mantle,
				);
			if (ev.pivotIdx >= 0) {
				const cP = idxToCol(ev.pivotIdx);
				if (cP >= x && cP < x + w)
					buf.setCell(
						cP,
						ry,
						"P",
						C.yellow,
						C.mantle,
					);
			}
			if (ev.i >= 0 && ev.i < n) {
				const cI = idxToCol(ev.i);
				const colI =
					ev.kind === EventKind.Swap
						? C.red
						: ev.kind === EventKind.Move
							? C.peach
							: C.sky;
				if (cI >= x && cI < x + w)
					buf.setCell(
						cI,
						ry,
						"i",
						colI,
						C.mantle,
					);
			}
			if (ev.j >= 0 && ev.j < n) {
				const cJ = idxToCol(ev.j);
				const colJ =
					ev.kind === EventKind.Swap
						? C.red
						: ev.kind === EventKind.Move
							? C.peach
							: C.sky;
				if (cJ >= x && cJ < x + w)
					buf.setCell(
						cJ,
						ry,
						"j",
						colJ,
						C.mantle,
					);
			}
		} else {
			drawTextClamped(
				buf,
				"✓ SORTED — multiset & order verified",
				startX,
				ry,
				w,
				C.green,
				C.mantle,
			);
		}
		if (hoverInfo.length > 0 && w > hoverInfo.length + 2) {
			// Show hovered bar pointer on ruler + right-aligned live value pill
			const hx =
				w >= n
					? startX +
						hoverCol * colWidth +
						Math.floor(colWidth / 2)
					: startX + hoverCol;
			if (hx >= x && hx < x + w - hoverInfo.length - 1) {
				buf.setCell(hx, ry, "▲", C.lavender, C.mantle);
			}
			drawTextClamped(
				buf,
				hoverInfo,
				x + w - hoverInfo.length,
				ry,
				hoverInfo.length,
				C.lavender,
				C.surface0,
			);
		}
	}
}

export class DemoCanvasRenderable extends Renderable {
	static override readonly nativeIntegration: NativeRenderableIntegration =
		{
			kind: "custom",
			body: "host",
		};

	private state: DemoState;

	constructor(
		ctx: RenderContext,
		options: RenderableOptions<DemoCanvasRenderable>,
		state: DemoState,
	) {
		super(ctx, options);
		this.state = state;
	}

	updateState(state: DemoState): void {
		this.state = state;
		this.requestRender();
	}

	protected override renderSelf(buffer: OptimizedBuffer): void {
		const w = this.width;
		const h = this.height;
		if (w < 20 || h < 10) return;

		const x0 = this.buffered ? 0 : this.screenX;
		const y0 = this.buffered ? 0 : this.screenY;

		buffer.fillRect(x0, y0, w, h, C.base);
		this.state.raceCellRects = [];
		this.state.inspectorVariantRects = [];

		// Row 0: Top status bar
		this.renderHeader(buffer, x0, y0, w);

		// Rows 1 .. h-4: Main stage
		const mainY = y0 + 1;
		const mainH = Math.max(4, h - 4);
		if (this.state.mode === "single") {
			this.renderSingleView(buffer, x0, mainY, w, mainH);
		} else {
			this.renderRaceView(buffer, x0, mainY, w, mainH);
		}

		// Row h-3: Timeline scrubber
		this.renderScrubber(buffer, x0, y0 + h - 3, w);

		// Rows h-2 .. h-1: Keybind footer
		this.renderFooter(buffer, x0, y0 + h - 2, w);

		// Optional centered Legend & Help modal overlay
		if (this.state.showHelp) {
			this.renderHelpModal(buffer, x0, y0, w, h);
		}
	}

	private renderHeader(
		buf: OptimizedBuffer,
		x: number,
		y: number,
		w: number,
	): void {
		buf.fillRect(x, y, w, 1, C.crust);
		const st = this.state;
		const ds = st.plan.datasets[st.datasetIdx];
		const sample = ds?.samples[st.sizeIdx];
		const fileShort =
			st.plan.path.split("/").pop() ?? st.plan.path;

		let cx = x + 1;
		const brandPulse = 0.5 + 0.5 * Math.sin(st.animTime * 2.6);
		const brandCol = lerpRgba(C.mauve, C.lavender, brandPulse);
		const brand = "◆ QUICKSORT LAB ";
		drawTextClamped(
			buf,
			brand,
			cx,
			y,
			w - (cx - x),
			brandCol,
			C.crust,
		);
		cx += brand.length;

		const modeBadge = st.mode === "single" ? " SINGLE " : " RACE ";
		this.state.headerModeRect = {
			x: cx,
			y,
			w: modeBadge.length,
		};
		const modeHover =
			st.mouse.active &&
			!st.showHelp &&
			st.mouse.y === y &&
			st.mouse.x >= cx &&
			st.mouse.x < cx + modeBadge.length;
		const baseModeBg = st.mode === "single" ? C.blue : C.peach;
		const modeBg = modeHover
			? lerpRgba(baseModeBg, C.bright, 0.25)
			: baseModeBg;
		drawTextClamped(
			buf,
			modeBadge,
			cx,
			y,
			w - (cx - x),
			C.crust,
			modeBg,
		);
		cx += modeBadge.length + 1;

		const allDone =
			st.players.length > 0 &&
			st.players.every((p) => p.isDone);
		const spin =
			SPINNER[
				Math.floor(st.animTime * 10) % SPINNER.length
			]!;
		const playBadge =
			allDone && st.playDir === 1
				? " ✓ DONE "
				: st.playing
					? st.playDir === 1
						? ` ${spin} PLAY `
						: ` ${spin} REW `
					: " ⏸ PAUSE ";
		this.state.headerPlayRect = {
			x: cx,
			y,
			w: playBadge.length,
		};
		const playHover =
			st.mouse.active &&
			!st.showHelp &&
			st.mouse.y === y &&
			st.mouse.x >= cx &&
			st.mouse.x < cx + playBadge.length;
		const basePlayBg =
			allDone && st.playDir === 1
				? C.green
				: st.playing
					? st.playDir === 1
						? C.teal
						: C.yellow
					: C.surface1;
		const playBg = playHover
			? lerpRgba(basePlayBg, C.bright, 0.25)
			: basePlayBg;
		const playFg =
			st.playing || (allDone && st.playDir === 1)
				? C.crust
				: C.text;
		drawTextClamped(
			buf,
			playBadge,
			cx,
			y,
			w - (cx - x),
			playFg,
			playBg,
		);
		cx += playBadge.length + 1;

		const fileTag = `${fileShort}`;
		drawTextClamped(
			buf,
			fileTag,
			cx,
			y,
			Math.max(0, w - (cx - x) - 42),
			C.subtext0,
			C.crust,
		);

		const nTag = sample
			? sample.capped
				? `n=${sample.effective_n} (cap/${fmtNum(sample.requested_n)})`
				: `n=${sample.effective_n}`
			: "n=0";
		const rightStr = ` ${ds?.name ?? "-"} [${nTag}] │ ${st.speedOpsPerSec} op/s │ ${Math.round(st.fps)}fps `;
		const rx = Math.max(cx + 1, x + w - rightStr.length);
		drawTextClamped(
			buf,
			rightStr,
			rx,
			y,
			x + w - rx,
			C.text,
			C.crust,
		);
	}

	private renderSingleView(
		buf: OptimizedBuffer,
		x: number,
		y: number,
		w: number,
		h: number,
	): void {
		const st = this.state;
		const player = st.players[st.variantIdx];
		if (!player) return;

		const sideW =
			w >= 100
				? Math.min(
						42,
						Math.max(
							32,
							Math.floor(w * 0.29),
						),
					)
				: 0;
		const mainW = sideW > 0 ? w - sideW : w;

		// Outer top border
		drawHLine(buf, x, y, w, C.surface1, C.base, "┌", "┐");
		if (sideW > 0)
			buf.setCell(x + mainW, y, "┬", C.surface1, C.base);

		const v = player.trace.variant;
		const ev = player.currentEvent;
		const mainTitle = ` ${v.name} (${v.partition} · ${v.pivot} · cutoff=${v.cutoff} · ${v.execution}) `;
		drawTextClamped(
			buf,
			mainTitle,
			x + 2,
			y,
			mainW - 3,
			C.blue,
			C.base,
		);

		if (sideW > 0) {
			drawTextClamped(
				buf,
				" Inspector & Variants ",
				x + mainW + 2,
				y,
				sideW - 3,
				C.mauve,
				C.base,
			);
		}

		// Vertical outer borders
		drawVLine(buf, x, y + 1, h - 2, C.surface1, C.base);
		drawVLine(buf, x + w - 1, y + 1, h - 2, C.surface1, C.base);
		if (sideW > 0)
			drawVLine(
				buf,
				x + mainW,
				y + 1,
				h - 2,
				C.surface1,
				C.base,
			);

		// Bottom border
		drawHLine(buf, x, y + h - 1, w, C.surface1, C.base, "└", "┘");
		if (sideW > 0)
			buf.setCell(
				x + mainW,
				y + h - 1,
				"┴",
				C.surface1,
				C.base,
			);

		// Main stage split: Bar chart (top) + Stack/Concurrency flamegraph (bottom)
		const innerW = mainW - 2;
		const innerH = h - 2;
		const stackH =
			innerH >= 14
				? Math.min(
						7,
						Math.max(
							4,
							Math.floor(
								innerH * 0.24,
							),
						),
					)
				: 0;
		const chartH = stackH > 0 ? innerH - stackH - 1 : innerH;

		drawBars(buf, x + 1, y + 1, innerW, chartH, player, true, st);

		if (stackH > 0) {
			const divY = y + 1 + chartH;
			drawHLine(
				buf,
				x,
				divY,
				mainW + (sideW > 0 ? 1 : 0),
				C.surface1,
				C.base,
				"├",
				sideW > 0 ? "┤" : "┤",
			);
			const stackTitle =
				v.execution === "parallel"
					? ` Thread Pool Active Subranges (${v.threads} workers) `
					: v.execution === "iterative"
						? ` Explicit Heap Stack (${ev.activeStack.length} frames, depth=${ev.depth}) `
						: ` Call Stack / Partition Tree (depth=${ev.depth}, max=${player.trace.maxDepthReached}) `;
			drawTextClamped(
				buf,
				stackTitle,
				x + 2,
				divY,
				innerW - 2,
				C.teal,
				C.base,
			);
			this.renderStackStrip(
				buf,
				x + 1,
				divY + 1,
				innerW,
				stackH,
				player,
			);
		}

		if (sideW > 0) {
			this.renderInspector(
				buf,
				x + mainW + 1,
				y + 1,
				sideW - 2,
				innerH,
				player,
			);
		}
	}

	private renderStackStrip(
		buf: OptimizedBuffer,
		x: number,
		y: number,
		w: number,
		h: number,
		player: TracePlayer,
	): void {
		buf.fillRect(x, y, w, h, C.mantle);
		const ev = player.currentEvent;
		const n = Math.max(1, player.arr.length);
		const intervals = ev.activeStack;
		if (intervals.length === 0) {
			const msg = player.isDone
				? "Stack empty — sorting complete"
				: "Waiting…";
			drawTextClamped(
				buf,
				msg,
				x + 1,
				y,
				w - 2,
				C.overlay0,
				C.mantle,
			);
			return;
		}

		const isParallel =
			player.trace.variant.execution === "parallel";
		const maxRows = h;
		// Show the deepest / most recent intervals that fit
		const visible =
			intervals.length > maxRows
				? intervals.slice(intervals.length - maxRows)
				: intervals;

		for (let r = 0; r < visible.length; r++) {
			const iv = visible[r]!;
			const ry = y + r;
			const label = isParallel
				? iv.workerId >= 0
					? `w${iv.workerId}`
					: "Q "
				: `d${iv.depth}`;
			const lblW = 4;
			const barX = x + lblW;
			const barW = Math.max(1, w - lblW);

			const c0 = Math.floor((iv.low * barW) / n);
			const c1 = Math.max(
				c0,
				Math.min(
					barW - 1,
					Math.floor(
						((iv.high + 1) * barW) / n,
					) - 1,
				),
			);
			const color = isParallel
				? iv.workerId >= 0
					? WORKER_COLORS[
							iv.workerId %
								WORKER_COLORS.length
						]!
					: C.overlay0
				: r === visible.length - 1
					? C.blue
					: iv.phase === "queued"
						? C.overlay0
						: C.surface2;

			drawTextClamped(
				buf,
				label.padEnd(3),
				x,
				ry,
				lblW,
				color,
				C.mantle,
			);
			const isActiveBar =
				r === visible.length - 1 &&
				iv.phase !== "queued" &&
				this.state.playing;
			const spanLen = c1 - c0 + 1;
			const pulsePos =
				isActiveBar && spanLen > 2
					? c0 +
						((this.state.animTime * 1.8) %
							1.2) *
							spanLen
					: -100;
			for (let cx = c0; cx <= c1; cx++) {
				let cellCol = color;
				if (pulsePos > -50) {
					const dist = Math.abs(cx - pulsePos);
					if (dist < 2.5) {
						cellCol = lerpRgba(
							color,
							C.bright,
							(1 - dist / 2.5) * 0.5,
						);
					}
				}
				buf.setCell(
					barX + cx,
					ry,
					iv.phase === "queued" ? "▒" : "━",
					cellCol,
					C.mantle,
				);
			}
			const spanTxt = ` [${iv.low}..${iv.high}]`;
			if (c1 + 2 + spanTxt.length < barW) {
				drawTextClamped(
					buf,
					spanTxt,
					barX + c1 + 1,
					ry,
					barW - c1 - 1,
					C.subtext0,
					C.mantle,
				);
			}
		}
	}

	private renderInspector(
		buf: OptimizedBuffer,
		x: number,
		y: number,
		w: number,
		h: number,
		player: TracePlayer,
	): void {
		const st = this.state;
		const v = player.trace.variant;
		const ev = player.currentEvent;
		let cy = y;

		// 1. Variants list
		for (
			let i = 0;
			i < st.players.length &&
			cy < y + Math.min(h - 10, st.players.length);
			i++
		) {
			const p = st.players[i]!;
			const selected = i === st.variantIdx;
			const hovered =
				st.mouse.active &&
				!st.showHelp &&
				st.mouse.y === cy &&
				st.mouse.x >= x &&
				st.mouse.x < x + w;
			st.inspectorVariantRects.push({
				x,
				y: cy,
				w,
				variantIdx: i,
			});
			const bg = selected
				? hovered
					? C.surface1
					: C.surface0
				: hovered
					? C.rangeTint
					: C.base;
			buf.fillRect(x, cy, w, 1, bg);
			const prefix = selected ? "▸" : hovered ? "›" : " ";
			const status = p.isDone ? "✓" : "·";
			const left = `${prefix}${i + 1} ${p.trace.variant.name}`;
			const right = `${status} ${fmtNum(p.totalSteps)}`;
			drawTextClamped(
				buf,
				left,
				x,
				cy,
				w - right.length - 1,
				selected
					? C.bright
					: hovered
						? C.lavender
						: C.text,
				bg,
			);
			drawTextClamped(
				buf,
				right,
				x + w - right.length,
				cy,
				right.length,
				p.isDone ? C.green : C.overlay0,
				bg,
			);
			cy++;
		}

		// Divider
		if (cy < y + h) {
			drawHLine(
				buf,
				x - 1,
				cy,
				w + 2,
				C.surface1,
				C.base,
				"├",
				"┤",
			);
			drawTextClamped(
				buf,
				" Telemetry ",
				x + 1,
				cy,
				w - 2,
				C.yellow,
				C.base,
			);
			cy++;
		}

		// 2. Live metrics
		const metrics: Array<[string, string, RGBA]> = [
			["Phase", ev.phase, C.mauve],
			[
				"Step",
				`${fmtNum(player.step)} / ${fmtNum(player.totalSteps)}`,
				C.text,
			],
			[
				"Comp",
				`${fmtNum(ev.comparisons)} (tot ${fmtNum(player.trace.totalComparisons)})`,
				C.sky,
			],
			[
				"Swaps",
				`${fmtNum(ev.swaps)} (tot ${fmtNum(player.trace.totalSwaps)})`,
				C.red,
			],
			[
				"Moves",
				`${fmtNum(ev.moves)} (tot ${fmtNum(player.trace.totalMoves)})`,
				C.peach,
			],
			[
				"Depth",
				`${ev.depth} (max ${player.trace.maxDepthReached})`,
				C.teal,
			],
		];
		if (
			player.trace.badPartitions > 0 ||
			player.trace.heapsortFallbacks > 0
		) {
			metrics.push([
				"PDQ/FB",
				`bad=${ev.badPartitions} heap=${ev.heapsortFallbacks}`,
				C.yellow,
			]);
		}
		if (v.cflags && v.cflags !== "-O3 -march=native") {
			metrics.push(["CFlags", v.cflags, C.subtext0]);
		}
		if (
			v.pragma_unroll_count > 0 ||
			v.pragma_no_unroll ||
			v.pragma_vectorize ||
			v.pragma_no_vectorize
		) {
			const ps: string[] = [];
			if (v.pragma_unroll_count > 0)
				ps.push(`unroll(${v.pragma_unroll_count})`);
			if (v.pragma_no_unroll) ps.push("no_unroll");
			if (v.pragma_vectorize) ps.push("vec");
			if (v.pragma_no_vectorize) ps.push("no_vec");
			metrics.push(["Pragma", ps.join(","), C.flamingo]);
		}
		if (
			player.trace.nativeNs !== undefined &&
			player.trace.nativeNs > 0
		) {
			metrics.push([
				"C Time",
				`${fmtNs(player.trace.nativeNs)} (native)`,
				C.green,
			]);
		}

		for (const [k, val, col] of metrics) {
			if (cy >= y + h - 4) break;
			drawTextClamped(
				buf,
				`${k.padEnd(7)}`,
				x,
				cy,
				7,
				C.overlay0,
				C.base,
			);
			drawTextClamped(
				buf,
				val,
				x + 7,
				cy,
				w - 7,
				col,
				C.base,
			);
			cy++;
		}

		// Legend
		if (cy + 2 < y + h) {
			drawHLine(
				buf,
				x - 1,
				cy,
				w + 2,
				C.surface1,
				C.base,
				"├",
				"┤",
			);
			drawTextClamped(
				buf,
				" Legend ",
				x + 1,
				cy,
				w - 2,
				C.subtext0,
				C.base,
			);
			cy++;
			const legItems: Array<[string, RGBA]> = [
				["■Piv ", C.yellow],
				["■Cmp ", C.sky],
				["■Swp ", C.red],
				["■Mov ", C.peach],
				["■Ins ", C.mauve],
				["■Ok", C.green],
			];
			let lx = x;
			for (const [lbl, col] of legItems) {
				if (lx + lbl.length <= x + w) {
					drawTextClamped(
						buf,
						lbl,
						lx,
						cy,
						lbl.length,
						col,
						C.base,
					);
					lx += lbl.length;
				}
			}
			cy++;
		}

		// Event tape
		if (cy + 2 < y + h) {
			drawHLine(
				buf,
				x - 1,
				cy,
				w + 2,
				C.surface1,
				C.base,
				"├",
				"┤",
			);
			drawTextClamped(
				buf,
				" Operation Tape ",
				x + 1,
				cy,
				w - 2,
				C.blue,
				C.base,
			);
			cy++;
			const rowsLeft = y + h - cy;
			const startIdx = Math.max(
				0,
				player.step - rowsLeft + 1,
			);
			for (
				let idx = startIdx;
				idx <= player.step && cy < y + h;
				idx++
			) {
				const e = player.trace.events[idx]!;
				const isCur = idx === player.step;
				const fg = isCur
					? e.kind === EventKind.Swap
						? C.red
						: e.kind === EventKind.Compare
							? C.sky
							: e.kind ===
								  EventKind.Pivot
								? C.yellow
								: e.kind ===
									  EventKind.Done
									? C.green
									: C.text
					: C.overlay0;
				const bg = isCur ? C.surface0 : C.base;
				buf.fillRect(x, cy, w, 1, bg);
				drawTextClamped(
					buf,
					`${isCur ? "▸" : " "}${formatEventLine(e)}`,
					x,
					cy,
					w,
					fg,
					bg,
				);
				cy++;
			}
		}
	}

	private renderRaceView(
		buf: OptimizedBuffer,
		x: number,
		y: number,
		w: number,
		h: number,
	): void {
		const st = this.state;
		const count = st.players.length;
		if (count === 0) return;

		// Choose compact zero-gap grid dimensions
		let cols = 1;
		if (count <= 2) cols = count;
		else if (count <= 4) cols = 2;
		else if (count <= 6) cols = w >= 120 ? 3 : 2;
		else cols = w >= 140 ? 4 : w >= 96 ? 3 : 2;
		const rows = Math.ceil(count / cols);

		const cellW = Math.floor(w / cols);
		const cellH = Math.floor(h / rows);

		for (let idx = 0; idx < count; idx++) {
			const r = Math.floor(idx / cols);
			const c = idx % cols;
			const cx = x + c * cellW;
			const cy = y + r * cellH;
			const cw = c === cols - 1 ? w - c * cellW : cellW;
			const ch = r === rows - 1 ? h - r * cellH : cellH;
			if (cw < 10 || ch < 5) continue;

			const p = st.players[idx]!;
			const v = p.trace.variant;
			const ev = p.currentEvent;
			const isSelected = idx === st.variantIdx;
			const isHovered =
				st.mouse.active &&
				!st.showHelp &&
				st.mouse.x >= cx &&
				st.mouse.x < cx + cw &&
				st.mouse.y >= cy &&
				st.mouse.y < cy + ch;
			const pulse =
				0.5 + 0.5 * Math.sin(st.animTime * 3.0 + idx);
			const borderCol = isHovered
				? p.isDone
					? C.teal
					: C.sky
				: p.isDone
					? lerpRgba(
							C.green,
							C.teal,
							pulse * 0.3,
						)
					: isSelected
						? lerpRgba(
								C.blue,
								C.lavender,
								pulse * 0.45,
							)
						: C.surface1;

			this.state.raceCellRects.push({
				x: cx,
				y: cy,
				w: cw,
				h: ch,
				variantIdx: idx,
			});

			// Box frame
			drawHLine(
				buf,
				cx,
				cy,
				cw,
				borderCol,
				C.base,
				"┌",
				"┐",
			);
			drawHLine(
				buf,
				cx,
				cy + ch - 1,
				cw,
				borderCol,
				C.base,
				"└",
				"┘",
			);
			drawVLine(buf, cx, cy + 1, ch - 2, borderCol, C.base);
			drawVLine(
				buf,
				cx + cw - 1,
				cy + 1,
				ch - 2,
				borderCol,
				C.base,
			);

			// Top title with variant name + rank if finished
			const rankPos = st.finishOrder.indexOf(idx);
			const rankBadge =
				p.isDone && rankPos >= 0
					? ` #${rankPos + 1} ✓`
					: "";
			const title = ` ${idx + 1}:${v.name}${rankBadge} `;
			const inspectHint =
				isHovered && cw >= 28 ? " ▸ inspect " : "";
			drawTextClamped(
				buf,
				title,
				cx + 1,
				cy,
				Math.max(0, cw - 2 - inspectHint.length),
				p.isDone
					? C.green
					: isHovered || isSelected
						? C.bright
						: C.blue,
				C.base,
			);
			if (inspectHint.length > 0) {
				drawTextClamped(
					buf,
					inspectHint,
					cx + cw - 1 - inspectHint.length,
					cy,
					inspectHint.length,
					C.sky,
					C.base,
				);
			}

			// Sub-header stats row
			const innerW = cw - 2;
			const statsY = cy + 1;
			const statsBg = isHovered ? C.surface0 : C.mantle;
			buf.fillRect(cx + 1, statsY, innerW, 1, statsBg);
			const tagLeft = `${v.partition}/${v.pivot}${v.cutoff > 0 ? `/M${v.cutoff}` : ""}${v.execution === "parallel" ? `/${v.threads}t` : ""}`;
			const tagRight = `c:${fmtNum(ev.comparisons)} s:${fmtNum(ev.swaps)} d:${ev.depth}`;
			drawTextClamped(
				buf,
				tagLeft,
				cx + 1,
				statsY,
				Math.max(0, innerW - tagRight.length - 1),
				isHovered ? C.text : C.subtext0,
				statsBg,
			);
			drawTextClamped(
				buf,
				tagRight,
				cx + 1 + Math.max(0, innerW - tagRight.length),
				statsY,
				tagRight.length,
				C.text,
				statsBg,
			);

			// Bars
			const barsY = cy + 2;
			const barsH = Math.max(1, ch - 4);
			drawBars(
				buf,
				cx + 1,
				barsY,
				innerW,
				barsH,
				p,
				false,
				st,
			);

			// Bottom mini progress strip inside cell
			const progY = cy + ch - 2;
			const ratio =
				p.totalSteps > 0 ? p.step / p.totalSteps : 1;
			const nativeTag =
				p.trace.nativeNs && p.trace.nativeNs > 0
					? ` [${fmtNs(p.trace.nativeNs)}]`
					: "";
			const pctTxt = p.isDone
				? ` DONE ${fmtNum(p.totalSteps)} ops${nativeTag}`
				: ` ${(ratio * 100).toFixed(0).padStart(3)}% ${ev.phase}${nativeTag}`;
			const barW = Math.max(4, innerW - pctTxt.length);
			drawProgressBar(
				buf,
				cx + 1,
				progY,
				barW,
				ratio,
				p.isDone ? C.green : C.blue,
				C.surface1,
				C.mantle,
				p.isDone ? C.teal : C.sky,
				!p.isDone && st.playing
					? st.animTime + idx * 0.25
					: -1,
			);
			drawTextClamped(
				buf,
				pctTxt,
				cx + 1 + barW,
				progY,
				innerW - barW,
				p.isDone
					? C.green
					: nativeTag
						? C.teal
						: C.subtext0,
				C.mantle,
			);
		}
	}

	private renderScrubber(
		buf: OptimizedBuffer,
		x: number,
		y: number,
		w: number,
	): void {
		buf.fillRect(x, y, w, 1, C.mantle);
		const st = this.state;

		let curStep = 0;
		let maxStep = 1;
		if (st.mode === "single") {
			const p = st.players[st.variantIdx];
			if (p) {
				curStep = p.step;
				maxStep = Math.max(1, p.totalSteps);
			}
		} else {
			for (const p of st.players) {
				if (p.totalSteps > maxStep)
					maxStep = p.totalSteps;
				if (p.step > curStep) curStep = p.step;
			}
		}

		const leftLbl =
			st.playDir === 1 ? " ⏱ TIMELINE " : " ⏪ REWIND  ";
		const baseRightLbl = ` ${fmtNum(curStep)} / ${fmtNum(maxStep)} (${((curStep / maxStep) * 100).toFixed(1)}%) `;
		// Reserve a stable width so hovering never shifts the scrubber track!
		const rightW = Math.max(baseRightLbl.length, 24);
		const barX = x + leftLbl.length;
		const barW = Math.max(8, w - leftLbl.length - rightW);

		this.state.scrubberRect = { x: barX, y, w: barW };

		const hoverScrub =
			st.mouse.active &&
			!st.showHelp &&
			st.mouse.y === y &&
			st.mouse.x >= barX &&
			st.mouse.x < barX + barW;
		const hoverDx = hoverScrub ? st.mouse.x - barX : -1;

		const allDone =
			st.players.length > 0 &&
			st.players.every((p) => p.isDone);
		const fillStart =
			allDone && st.playDir === 1
				? C.green
				: st.playDir === 1
					? C.blue
					: C.mauve;
		const fillEnd =
			allDone && st.playDir === 1
				? C.teal
				: st.playDir === 1
					? C.sky
					: C.flamingo;

		const lblPulse = st.playing
			? 0.5 + 0.5 * Math.sin(st.animTime * 4.5)
			: 0;
		drawTextClamped(
			buf,
			leftLbl,
			x,
			y,
			leftLbl.length,
			lerpRgba(
				st.playDir === 1 ? C.blue : C.yellow,
				C.bright,
				lblPulse * 0.28,
			),
			C.mantle,
		);

		const ratio = Math.max(0, Math.min(1, curStep / maxStep));
		const knob = Math.min(
			barW - 1,
			Math.round(ratio * (barW - 1)),
		);
		const shimmerPos =
			st.playing && knob > 2
				? st.playDir === 1
					? ((st.animTime * 1.15) % 1.35) *
							knob -
						1.5
					: (1 - ((st.animTime * 1.15) % 1.35)) *
						knob
				: -100;
		const knobPulse = 0.5 + 0.5 * Math.sin(st.animTime * 5.0);
		const knobCol = st.mouse.draggingScrubber
			? C.bright
			: hoverScrub
				? C.yellow
				: lerpRgba(
						C.yellow,
						C.bright,
						st.playing
							? knobPulse * 0.4
							: 0.1,
					);

		for (let dx = 0; dx < barW; dx++) {
			const cellX = barX + dx;
			const gradT = barW > 1 ? dx / (barW - 1) : 0;

			if (dx === knob) {
				const ch =
					st.playing ||
					hoverScrub ||
					st.mouse.draggingScrubber
						? "◆"
						: "●";
				buf.setCell(
					cellX,
					y,
					ch,
					knobCol,
					hoverScrub ? C.surface0 : C.mantle,
				);
			} else if (dx === hoverDx) {
				buf.setCell(
					cellX,
					y,
					"▲",
					C.lavender,
					C.surface0,
				);
			} else if (dx < knob) {
				let col = lerpRgba(fillStart, fillEnd, gradT);
				if (shimmerPos > -50) {
					const dist = Math.abs(dx - shimmerPos);
					if (dist < 4.5) {
						col = lerpRgba(
							col,
							C.bright,
							(1 - dist / 4.5) *
								0.55,
						);
					}
				}
				if (Math.abs(dx - knob) === 1) {
					col = lerpRgba(col, C.yellow, 0.35);
				}
				const inHoverPreview =
					hoverDx >= 0 && dx > hoverDx;
				buf.setCell(
					cellX,
					y,
					"━",
					inHoverPreview
						? lerpRgba(
								col,
								C.surface2,
								0.45,
							)
						: col,
					C.mantle,
				);
			} else {
				const inHoverPreview =
					hoverDx >= 0 && dx < hoverDx;
				buf.setCell(
					cellX,
					y,
					inHoverPreview ? "━" : "─",
					inHoverPreview
						? lerpRgba(
								C.lavender,
								C.surface1,
								0.35,
							)
						: C.surface1,
					C.mantle,
				);
			}
		}

		// In race mode, mark completion milestones of faster variants
		if (st.mode === "race" && maxStep > 0) {
			for (let i = 0; i < st.players.length; i++) {
				const p = st.players[i]!;
				const mx = Math.min(
					barW - 1,
					Math.round(
						(p.totalSteps / maxStep) *
							(barW - 1),
					),
				);
				if (mx !== knob && mx !== hoverDx)
					buf.setCell(
						barX + mx,
						y,
						"┆",
						C.green,
						C.mantle,
					);
			}
		}

		if (hoverDx >= 0) {
			const hRatio = hoverDx / Math.max(1, barW - 1);
			const hStep = Math.round(hRatio * maxStep);
			const previewLbl = ` → ${fmtNum(hStep)} / ${fmtNum(maxStep)} (${(hRatio * 100).toFixed(0)}%) `;
			drawTextClamped(
				buf,
				previewLbl.padStart(rightW),
				barX + barW,
				y,
				rightW,
				C.sky,
				C.mantle,
			);
		} else {
			drawTextClamped(
				buf,
				baseRightLbl.padStart(rightW),
				barX + barW,
				y,
				rightW,
				C.text,
				C.mantle,
			);
		}
	}

	private renderFooter(
		buf: OptimizedBuffer,
		x: number,
		y: number,
		w: number,
	): void {
		buf.fillRect(x, y, w, 2, C.crust);
		const keys: Array<[string, string]> = [
			["Spc", "Play"],
			["←→", "Step"],
			["r", "Rew"],
			["↑↓", "Spd"],
			["[]", "Scrub"],
			["0/G", "0/End"],
			["Tab", "View"],
			["1-9", "Var"],
			["d", "Data"],
			["s", "Size"],
			["f", "Suite"],
			["j", "Bench"],
			["?", "Legend"],
			["q", "Quit"],
		];
		let cx = x + 1;
		for (const [k, desc] of keys) {
			const need = k.length + desc.length + 2;
			if (cx + need > x + w) break;
			drawTextClamped(
				buf,
				k,
				cx,
				y,
				k.length,
				C.crust,
				C.surface2,
			);
			cx += k.length;
			drawTextClamped(
				buf,
				` ${desc} `,
				cx,
				y,
				desc.length + 2,
				C.subtext0,
				C.crust,
			);
			cx += desc.length + 2;
		}
		const msg =
			this.state.statusMessage ||
			"Press ? for color legend & controls · Click timeline to scrub";
		const active =
			this.state.playing || this.state.nativeBenchRunning;
		const dotPulse =
			0.5 + 0.5 * Math.sin(this.state.animTime * 5.0);
		const dotCol = this.state.nativeBenchRunning
			? lerpRgba(C.yellow, C.peach, dotPulse)
			: active
				? lerpRgba(C.teal, C.sky, dotPulse)
				: C.overlay0;
		buf.setCell(x + 1, y + 1, active ? "●" : "○", dotCol, C.crust);
		drawTextClamped(
			buf,
			` ${msg}`,
			x + 2,
			y + 1,
			w - 2,
			this.state.nativeBenchRunning ? C.yellow : C.overlay0,
			C.crust,
		);
	}

	private renderHelpModal(
		buf: OptimizedBuffer,
		x: number,
		y: number,
		w: number,
		h: number,
	): void {
		const mw = Math.min(w - 4, 84);
		const mh = Math.min(h - 2, 26);
		if (mw < 36 || mh < 12) return;

		const mx = x + Math.floor((w - mw) / 2);
		const my = y + Math.floor((h - mh) / 2);
		const innerW = mw - 2;

		buf.fillRect(mx, my, mw, mh, C.mantle);
		drawHLine(buf, mx, my, mw, C.blue, C.mantle, "╔", "╗");
		drawHLine(
			buf,
			mx,
			my + mh - 1,
			mw,
			C.blue,
			C.mantle,
			"╚",
			"╝",
		);
		for (let dy = 1; dy < mh - 1; dy++) {
			buf.setCell(mx, my + dy, "║", C.blue, C.mantle);
			buf.setCell(
				mx + mw - 1,
				my + dy,
				"║",
				C.blue,
				C.mantle,
			);
		}
		drawTextClamped(
			buf,
			" ◆ Color Legend & Visualizer Guide ",
			mx + 2,
			my,
			mw - 4,
			C.bright,
			C.mantle,
		);
		const closeHint = " [? / Esc to close] ";
		drawTextClamped(
			buf,
			closeHint,
			mx + mw - closeHint.length - 1,
			my + mh - 1,
			closeHint.length,
			C.yellow,
			C.mantle,
		);

		let cy = my + 1;
		const maxY = my + mh - 1;

		drawTextClamped(
			buf,
			"BAR COLORS",
			mx + 2,
			cy,
			innerW - 2,
			C.mauve,
			C.mantle,
		);
		cy++;

		const colorRows: Array<[RGBA, string, string]> = [
			[
				C.yellow,
				"Pivot (P)",
				"Selected partition pivot (tracks across swaps)",
			],
			[
				C.sky,
				"Compare (i/j)",
				"Elements currently being compared",
			],
			[
				C.red,
				"Swap / Fallback",
				"Elements swapped, or Heapsort depth/bad-part fallback",
			],
			[
				C.peach,
				"Move / Heapsort",
				"Shift write in Insertion/Shell, or active Heapsort range",
			],
			[
				C.mauve,
				"Insertion Sort",
				"Hybrid small-subarray cutoff (insertion / bin_ins / pdq)",
			],
			[
				C.teal,
				"Shellsort",
				"Active Ciura-gap Shellsort cutoff range",
			],
			[
				C.flamingo,
				"PDQ Shuffle",
				"Pattern-breaking swaps after unbalanced partition",
			],
			[
				C.blue,
				"Active [L..H]",
				"Current partition subrange (tinted background)",
			],
			[
				C.surface2,
				"Inactive",
				"Elements outside the active subrange",
			],
			[
				C.green,
				"Sorted / Done",
				"Finalized sorted array (or PDQ partial-ins early finish)",
			],
		];

		for (const [col, name, desc] of colorRows) {
			if (cy >= maxY - 1) break;
			buf.setCell(mx + 2, cy, "█", col, C.mantle);
			buf.setCell(mx + 3, cy, "█", col, C.mantle);
			drawTextClamped(
				buf,
				` ${name.padEnd(16)}`,
				mx + 4,
				cy,
				17,
				col,
				C.mantle,
			);
			drawTextClamped(
				buf,
				desc,
				mx + 21,
				cy,
				Math.max(0, innerW - 20),
				C.text,
				C.mantle,
			);
			cy++;
		}

		// Parallel workers swatch row
		if (cy < maxY - 1) {
			let wx = mx + 2;
			drawTextClamped(
				buf,
				"Parallel Workers:",
				wx,
				cy,
				18,
				C.subtext0,
				C.mantle,
			);
			wx += 18;
			for (
				let wi = 0;
				wi < 6 && wx + 5 < mx + mw - 1;
				wi++
			) {
				const wc = WORKER_COLORS[wi]!;
				buf.setCell(wx, cy, "█", wc, C.mantle);
				drawTextClamped(
					buf,
					`w${wi} `,
					wx + 1,
					cy,
					3,
					wc,
					C.mantle,
				);
				wx += 4;
			}
			drawTextClamped(
				buf,
				"(disjoint core subranges)",
				wx,
				cy,
				Math.max(0, mx + mw - 1 - wx),
				C.overlay0,
				C.mantle,
			);
			cy++;
		}

		// Ruler & Stack section
		if (cy + 1 < maxY) {
			drawHLine(
				buf,
				mx,
				cy,
				mw,
				C.surface1,
				C.mantle,
				"╟",
				"╢",
			);
			drawTextClamped(
				buf,
				" RULER, STACK & TIMELINE SYMBOLS ",
				mx + 2,
				cy,
				mw - 4,
				C.teal,
				C.mantle,
			);
			cy++;
		}

		const symRows: Array<[string, RGBA, string]> = [
			[
				"L / H",
				C.overlay0,
				"Left and right bounds of the active partition [low..high]",
			],
			[
				"P / i / j",
				C.yellow,
				"Pivot position (P) and active scan/swap cursors (i, j)",
			],
			[
				"dN ━━ / ▒",
				C.blue,
				"Call-stack / heap-stack frames by depth (━ active, ▒ queued)",
			],
			[
				"┆ (track)",
				C.green,
				"Race mode milestone where a faster variant finishes",
			],
		];
		for (const [sym, col, desc] of symRows) {
			if (cy >= maxY - 1) break;
			drawTextClamped(
				buf,
				sym.padEnd(11),
				mx + 2,
				cy,
				11,
				col,
				C.mantle,
			);
			drawTextClamped(
				buf,
				desc,
				mx + 13,
				cy,
				Math.max(0, innerW - 12),
				C.text,
				C.mantle,
			);
			cy++;
		}

		// Compact controls summary if vertical space permits
		if (cy + 2 < maxY) {
			drawHLine(
				buf,
				mx,
				cy,
				mw,
				C.surface1,
				C.mantle,
				"╟",
				"╢",
			);
			drawTextClamped(
				buf,
				" CONTROLS ",
				mx + 2,
				cy,
				mw - 4,
				C.blue,
				C.mantle,
			);
			cy++;
			const ctrlLines = [
				"Space: Play/Pause │ ←/→ (Shift=×10): Step │ r: Rewind │ ↑/↓: Speed (1–5000 op/s)",
				"[/]: Scrub ±5% │ 0/G: Start/End │ Tab: Race↔Single │ 1-9/v: Variant │ Mouse: Seek",
				"d: Dataset │ s: Array size │ f: Switch .qs suite │ j: Native C/JIT bench │ q: Quit",
			];
			for (const line of ctrlLines) {
				if (cy >= maxY) break;
				drawTextClamped(
					buf,
					line,
					mx + 2,
					cy,
					innerW - 2,
					C.subtext0,
					C.mantle,
				);
				cy++;
			}
		}
	}
}
