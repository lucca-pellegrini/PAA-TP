// SPDX-License-Identifier: ISC

/**
 * All 14 animated, mouse-reactive slides (25 cohesive beats) for the PAA Quicksort presentation.
 * Language: pt-BR, minimal text on screen, rich visual animations grounded in report/main.tex.
 */

import { type OptimizedBuffer } from "@opentui/core";
import {
	ASM_NOVEC_LINES,
	ASM_SCALAR_LINES,
	ASM_SIMD_AVX2_LINES,
	ASM_UNROLL4_LINES,
	CALIBRATION_RANDOM_50K,
	GITHUB_URL,
	JIT_APPENDIX_100K,
	LIVE_DEMOS,
	SNIPPET_DSL_ALGEBRA,
	SNIPPET_JIT_KERNEL,
	SNIPPET_KERNEL_EXEC,
	SNIPPET_MAIN_ORCHESTRATOR,
	SNIPPET_METRICS_H,
	TP_OFFICIAL_ROWS,
} from "./data.ts";
import { drawArchitectureGraph } from "./graph.ts";
import { drawRgbaSprite, type LoadedLogos } from "./logos.ts";
import {
	C,
	RGB,
	clamp,
	drawAmbientBackground,
	drawBadge,
	drawCenteredText,
	drawFractionalBar,
	drawRoundedBox,
	drawTextSafe,
	easeOutCubic,
	lerpRgb,
	rgbToRgba,
	truncate,
	type MouseState,
	type Rgb,
} from "./palette.ts";
import { drawQrCode, encodeQrCode, type QrMatrix } from "./qr.ts";

export interface SlideContext {
	buf: OptimizedBuffer;
	w: number;
	h: number;
	time: number;
	slideTime: number;
	beatTime: number;
	step: number;
	mouse: MouseState;
	logos: LoadedLogos;
	qr: QrMatrix;
	selectedDemoIdx: number;
	completedDemos: ReadonlySet<string>;
}

export interface SlideDef {
	id: string;
	shortTitle: string;
	section: string;
	accent: Rgb;
	steps: number;
	isDemoLauncher?: boolean;
	render: (ctx: SlideContext) => string | null;
}

const CACHED_QR = encodeQrCode(GITHUB_URL);

export function getPresentationQr(): QrMatrix {
	return CACHED_QR;
}

/** Shared minimal top header bar for content slides (slides 2..14). */
function drawSlideHeader(
	ctx: SlideContext,
	section: string,
	title: string,
	accent: Rgb,
	stepLabel?: string,
): number {
	const { buf, w, time } = ctx;
	const accentRgba = rgbToRgba(accent);
	const pulse = 0.5 + 0.5 * Math.sin(time * 2.2);

	// Subtle top accent ribbon
	const barY = 0;
	for (let x = 0; x < w; x++) {
		const wave =
			0.25 +
			0.55 * (0.5 + 0.5 * Math.sin(x * 0.06 - time * 1.8));
		const fg = rgbToRgba(lerpRgb(RGB.surface0, accent, wave));
		buf.setCell(x, barY, "▀", fg, C.crust, 0);
	}

	const sx = 2;
	const badgeW = drawBadge(
		buf,
		section.toUpperCase(),
		sx,
		1,
		C.crust,
		accentRgba,
		1,
	);
	drawTextSafe(
		buf,
		`  ${title}`,
		sx + badgeW,
		1,
		C.text,
		C.base,
		w - sx - badgeW - (stepLabel ? stepLabel.length + 6 : 4),
		1,
	);

	if (stepLabel) {
		const rx = w - stepLabel.length - 3;
		drawTextSafe(
			buf,
			stepLabel,
			rx,
			1,
			rgbToRgba(lerpRgb(accent, RGB.white, pulse * 0.25)),
			C.base,
			stepLabel.length,
			0,
		);
	}

	// Thin divider
	const divFg = rgbToRgba(lerpRgb(RGB.surface0, accent, 0.35));
	for (let x = 2; x < w - 2; x++) {
		buf.setCell(x, 2, "─", divFg, C.base, 0);
	}
	return 3;
}

/** Syntax highlighter helper for Intel x86-64 assembly panels. */
function drawAsmCodeBox(
	buf: OptimizedBuffer,
	x: number,
	y: number,
	w: number,
	h: number,
	title: string,
	accent: Rgb,
	lines: readonly string[],
	revealT: number,
): void {
	drawRoundedBox(
		buf,
		x,
		y,
		w,
		h,
		rgbToRgba(accent),
		C.mantle,
		title,
		rgbToRgba(accent),
		false,
	);
	const maxLines = Math.min(lines.length, h - 2);
	const shown = Math.ceil(maxLines * clamp(revealT, 0, 1));
	const instSet = new Set([
		"mov",
		"xor",
		"cmp",
		"setl",
		"setg",
		"test",
		"cmove",
		"inc",
		"dec",
		"add",
		"jne",
		"vmovups",
	]);
	const regSet = new Set([
		"eax",
		"ecx",
		"edx",
		"esi",
		"edi",
		"ebp",
		"sil",
		"dil",
		"r8b",
		"r8d",
		"rbx",
		"rcx",
		"rsi",
		"r12",
		"r13",
		"r14",
		"r15",
		"ymm0",
		"ymm1",
		"ymm2",
		"ymm3",
	]);

	for (let i = 0; i < shown; i++) {
		const raw = lines[i]!;
		const ly = y + 1 + i;
		const cIdx = raw.indexOf(";");
		const code = cIdx >= 0 ? raw.slice(0, cIdx) : raw;
		const comm = cIdx >= 0 ? raw.slice(cIdx) : "";
		let cx = x + 2;
		const maxX = x + w - 2;

		for (const tok of code.split(/(\s+|[,\[\]\+\-\*])/)) {
			if (!tok || cx >= maxX) continue;
			let fg = C.text;
			let attrs = 0;
			if (tok.startsWith(".LBB")) {
				fg = C.yellow;
				attrs = 1;
			} else if (instSet.has(tok)) {
				fg =
					tok === "cmove" || tok === "vmovups"
						? C.green
						: tok === "jne"
							? C.red
							: C.blue;
				attrs = 1;
			} else if (regSet.has(tok)) {
				fg = C.peach;
			} else if (/^-?\d+$/.test(tok)) {
				fg = C.mauve;
			}
			drawTextSafe(
				buf,
				tok,
				cx,
				ly,
				fg,
				C.mantle,
				maxX - cx,
				attrs,
			);
			cx += tok.length;
		}
		if (comm && cx < maxX) {
			drawTextSafe(
				buf,
				comm,
				cx,
				ly,
				C.overlay1,
				C.mantle,
				maxX - cx,
				0,
			);
		}
	}
}

// ============================================================================
// SLIDE 1 — CAPA (COVER)
// ============================================================================
function renderCover(ctx: SlideContext): string | null {
	const { buf, w, h, time, slideTime, mouse, logos } = ctx;
	const accent = RGB.mauve;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 1.35, true);

	const introT = easeOutCubic(clamp(slideTime / 0.8, 0, 1));

	// 1) Animated spectral sorting bars undulating gracefully between the two bottom corner logos
	const barZoneH = Math.max(4, Math.floor(h * 0.14));
	const barBaseY = h - 3;
	const leftMargin = Math.min(Math.floor(w * 0.3), 42);
	const rightMargin = Math.min(Math.floor(w * 0.32), 48);
	const barCount = Math.max(16, w - leftMargin - rightMargin);
	const barStartX = leftMargin;
	const scanPos = (time * 16) % barCount;
	for (let i = 0; i < barCount; i++) {
		const bx = barStartX + i;
		const norm = i / Math.max(1, barCount - 1);
		// Morphing smoothly between disordered wave and sorted ramp!
		const cycle = 0.5 + 0.5 * Math.sin(time * 0.55);
		const chaotic =
			0.18 +
			0.62 *
				(0.5 +
					0.32 *
						Math.sin(
							i * 0.41 + time * 1.4,
						) +
					0.18 *
						Math.cos(
							i * 0.87 - time * 1.1,
						));
		const sortedVal = 0.1 + 0.82 * norm;
		let val =
			chaotic * (1 - cycle * 0.65) +
			sortedVal * (cycle * 0.65);

		// React to mouse X proximity!
		if (mouse.active) {
			const mdx = Math.abs(bx - mouse.x);
			if (mdx < 16) {
				val = clamp(
					val +
						Math.exp(-(mdx * mdx) / 48) *
							0.32,
					0.08,
					1,
				);
			}
		}

		const bh = Math.max(1, Math.round(val * barZoneH * introT));
		const nearScan = Math.abs(i - scanPos) < 2.2;
		const barRgb = nearScan
			? RGB.yellow
			: lerpRgb(
					RGB.blue,
					RGB.mauve,
					norm * 0.7 +
						0.3 *
							Math.sin(
								time +
									norm *
										3,
							),
				);

		for (let r = 0; r < bh; r++) {
			const py = barBaseY - r;
			if (py < 2 || py >= h - 1) continue;
			const fade = 0.25 + 0.55 * (r / Math.max(1, bh));
			const col = lerpRgb(
				RGB.crust,
				barRgb,
				nearScan ? 0.95 : fade * 0.52,
			);
			buf.setCell(
				bx,
				py,
				r === bh - 1 ? "▀" : "░",
				rgbToRgba(col),
				C.crust,
				0,
			);
		}
	}

	// 2) Floating orbital particles reacting softly to mouse pointer
	const numParticles = 18;
	for (let i = 0; i < numParticles; i++) {
		const angle = time * (0.28 + (i % 4) * 0.09) + i * 1.71;
		const rx = w * (0.28 + (i % 3) * 0.08);
		const ry = h * (0.25 + (i % 2) * 0.09);
		let px = w * 0.5 + Math.cos(angle) * rx;
		let py = h * 0.46 + Math.sin(angle * 1.15) * ry;
		if (mouse.active) {
			const dx = px - mouse.x;
			const dy = py - mouse.y;
			const d = Math.sqrt(dx * dx + dy * dy);
			if (d < 22 && d > 0.5) {
				px += (dx / d) * (22 - d) * 0.35;
				py += (dy / d) * (22 - d) * 0.2;
			}
		}
		const ix = Math.round(px);
		const iy = Math.round(py);
		if (ix > 1 && ix < w - 2 && iy > 1 && iy < h - 2) {
			const pCol =
				i % 3 === 0
					? C.sky
					: i % 3 === 1
						? C.mauve
						: C.yellow;
			buf.setCell(
				ix,
				iy,
				i % 2 === 0 ? "✦" : "·",
				pCol,
				C.base,
				0,
			);
		}
	}

	// 3) Four Corner Logos!
	// Top-Left: PUC Minas official coat of arms (from pucminas.png)
	const pucX = 3;
	const pucY = 1;
	const pucDim = drawRgbaSprite(
		buf,
		logos.pucMinas,
		pucX,
		pucY,
		w,
		h,
		time,
		mouse,
		accent,
		1.35,
		introT,
		0.2,
	);
	drawCenteredText(
		buf,
		"PUC MINAS",
		pucX + pucDim.cols / 2,
		pucY + pucDim.rows,
		C.sky,
		C.crust,
		pucDim.cols + 4,
		1,
	);

	// Top-Right: Engenharia de Computação logo (auto-loads assets/curso.png if present)
	const cursoW = logos.curso.width;
	const cursoX = w - cursoW - 3;
	const cursoY = 1;
	const cursoDim = drawRgbaSprite(
		buf,
		logos.curso,
		cursoX,
		cursoY,
		w,
		h,
		time,
		mouse,
		accent,
		1.35,
		introT,
		0.35,
	);
	drawCenteredText(
		buf,
		"ENG. COMPUTAÇÃO",
		cursoX + cursoDim.cols / 2,
		cursoY + cursoDim.rows,
		C.teal,
		C.crust,
		cursoDim.cols + 4,
		1,
	);

	// Bottom-Left: Exact OpenTUI SVG logo (25x3 half-block cells)
	const otX = 3;
	const otY = h - 6;
	drawRgbaSprite(
		buf,
		logos.openTui,
		otX,
		otY,
		w,
		h,
		time,
		mouse,
		accent,
		1.35,
		introT,
		0.25,
	);
	drawTextSafe(
		buf,
		"Renderizado em 60fps com OpenTUI",
		otX,
		otY + 3,
		C.overlay1,
		C.crust,
		36,
		0,
	);

	// Bottom-Right: Google Antigravity logo + discreet attribution
	const agCols = logos.antigravity.width;
	const agRows = Math.ceil(logos.antigravity.height / 2);
	const agCredit = "Apresentação criada por Google Antigravity";
	const agX = w - Math.max(agCols, agCredit.length) - 3;
	const agSpriteX = w - agCols - 3;
	const agY = h - agRows - 3;
	drawRgbaSprite(
		buf,
		logos.antigravity,
		agSpriteX,
		agY,
		w,
		h,
		time,
		mouse,
		accent,
		1.35,
		introT,
		0.45,
	);
	drawTextSafe(
		buf,
		agCredit,
		agX,
		h - 3,
		C.overlay0,
		C.crust,
		agCredit.length,
		0,
	);

	// 4) Central Hero Card (with subtle mouse parallax!)
	const parX = mouse.active
		? clamp(Math.round((mouse.x / w - 0.5) * -3), -2, 2)
		: 0;
	const parY = mouse.active
		? clamp(Math.round((mouse.y / h - 0.5) * -2), -1, 1)
		: 0;

	const cardW = clamp(Math.round(w * 0.58), 66, 98);
	const cardH = clamp(Math.round(h * 0.44), 17, 23);
	const cardX = Math.floor((w - cardW) / 2) + parX;
	const cardY = Math.floor((h - cardH) / 2) - 1 + parY;

	const borderPulse = 0.5 + 0.5 * Math.sin(time * 2.0);
	const heroBorder = rgbToRgba(lerpRgb(RGB.mauve, RGB.sky, borderPulse));
	drawRoundedBox(
		buf,
		cardX,
		cardY,
		cardW,
		cardH,
		heroBorder,
		C.mantle,
		undefined,
		undefined,
		true,
	);

	// Decorative animated top sparkle strip inside hero card
	const cx = cardX + cardW / 2;
	const tag = "✦  PROJETO E ANÁLISE DE ALGORITMOS  ·  2026/2  ✦";
	drawCenteredText(
		buf,
		tag,
		cx,
		cardY + 2,
		rgbToRgba(lerpRgb(RGB.yellow, RGB.peach, borderPulse)),
		C.mantle,
		cardW - 4,
		1,
	);

	// Stylized big block title: TRABALHO PRÁTICO DE PAA
	const bigTitle = [
		"▀█▀ █▀█ ▄▀█ █▄▄ ▄▀█ █   █ █ █▀█   █▀█ █▀█ ▄▀█ ▀█▀ █ █▀▀ █▀█   █▀▄ █▀▀   █▀█ ▄▀█ ▄▀█",
		" █  █▀▄ █▀█ █▄█ █▀█ █▄▄ █▀█ █▄█   █▀▀ █▀▄ █▀█  █  █ █▄▄ █▄█   █▄▀ ██▄   █▀▀ █▀█ █▀█",
	];
	if (cardW >= 88) {
		for (let li = 0; li < bigTitle.length; li++) {
			const line = bigTitle[li]!;
			const lx = Math.round(cx - line.length / 2);
			for (let ci = 0; ci < line.length; ci++) {
				const ch = line[ci]!;
				if (ch === " ") continue;
				const gradT =
					(ci / line.length + time * 0.18) % 1;
				const col = lerpRgb(
					RGB.sky,
					RGB.mauve,
					0.5 +
						0.5 *
							Math.sin(
								gradT *
									Math.PI *
									2,
							),
				);
				buf.setCell(
					lx + ci,
					cardY + 4 + li,
					ch,
					rgbToRgba(col),
					C.mantle,
					1,
				);
			}
		}
	} else {
		drawCenteredText(
			buf,
			"TRABALHO PRÁTICO DE PAA",
			cx,
			cardY + 4,
			C.lavender,
			C.mantle,
			cardW - 6,
			1,
		);
	}

	drawCenteredText(
		buf,
		"Engenharia de Algoritmos e Avaliação Microarquitetural do Quicksort em C23",
		cx,
		cardY + 7,
		C.subtext1,
		C.mantle,
		cardW - 6,
		0,
	);

	// Thin gradient divider
	const divW = Math.min(cardW - 12, 64);
	const divX = Math.round(cx - divW / 2);
	for (let i = 0; i < divW; i++) {
		const col = lerpRgb(
			RGB.blue,
			RGB.mauve,
			i / Math.max(1, divW - 1),
		);
		buf.setCell(
			divX + i,
			cardY + 9,
			"━",
			rgbToRgba(col),
			C.mantle,
			0,
		);
	}

	// Authors, Professor, Course/Uni/Semester
	const rowBase = cardY + 11;
	drawCenteredText(
		buf,
		"Lucca M. A. Pellegrini   ·   Ariel Inácio Jordão",
		cx,
		rowBase,
		C.text,
		C.mantle,
		cardW - 6,
		1,
	);
	drawCenteredText(
		buf,
		"Prof. João Pedro Santos Pereira",
		cx,
		rowBase + 2,
		C.yellow,
		C.mantle,
		cardW - 6,
		0,
	);
	drawCenteredText(
		buf,
		"Engenharia de Computação  ·  PUC Minas  ·  2026/2",
		cx,
		rowBase + 4,
		C.teal,
		C.mantle,
		cardW - 6,
		0,
	);

	// Subtle call-to-action pulse inside bottom of card
	if (cardH >= 19) {
		const hintPulse = lerpRgb(
			RGB.overlay0,
			RGB.sky,
			0.5 + 0.5 * Math.sin(time * 3.0),
		);
		drawCenteredText(
			buf,
			"▶  Pressione [Espaço] ou [→] para iniciar   ·   Mova o mouse",
			cx,
			cardY + cardH - 2,
			rgbToRgba(hintPulse),
			C.mantle,
			cardW - 6,
			0,
		);
	}

	return null;
}

// ============================================================================
// SLIDE 2 — INTRODUÇÃO: TEORIA O(n log n) vs MICROARQUITETURA ZEN 3
// ============================================================================
function renderIntroMicroarch(ctx: SlideContext): string | null {
	const { buf, w, h, time, beatTime, step, mouse } = ctx;
	const accent = RGB.blue;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 0.9, true);
	const topY = drawSlideHeader(
		ctx,
		"Seção 1 · Introdução",
		"O Paradoxo do Quicksort em CPUs Superescalares",
		accent,
		step === 0
			? "Pipeline & Desvios (1/2)"
			: "Hierarquia de Cache Zen 3 (2/2)",
	);

	const availH = h - topY - 2;
	const contentW = Math.min(w - 4, 146);
	const startX = Math.floor((w - contentW) / 2);

	const topH =
		step === 0
			? Math.min(availH - 2, 22)
			: Math.min(Math.floor(availH * 0.58), 21);
	const botH = step === 1 ? Math.min(availH - topH - 2, 11) : 0;
	const totalStackH = topH + (botH > 0 ? botH + 1 : 0);
	const stackY =
		topY + Math.max(1, Math.floor((availH - totalStackH) / 2));

	const leftW = Math.floor((contentW - 2) * 0.46);
	const rightW = contentW - leftW - 2;

	// Left Card: Classical O(n log n) Partition Tree + Live Mini Partition Strip
	drawRoundedBox(
		buf,
		startX,
		stackY,
		leftW,
		topH,
		C.blue,
		C.mantle,
		"Modelo Clássico · Hoare (1961) / Sedgewick (1978)",
		C.blue,
		false,
	);
	const lcx = startX + Math.floor(leftW / 2);
	drawCenteredText(
		buf,
		"Custo Médio:  2 n ln n  ≈  1,386 n log₂ n  comparações",
		lcx,
		stackY + 2,
		C.yellow,
		C.mantle,
		leftW - 4,
		1,
	);

	// Draw animated recursion tree levels (depth 0..3)
	const levels = topH >= 22 ? 4 : 3;
	const activeNode = Math.floor(time * 2.4) % ((1 << levels) - 1);
	let nodeCounter = 0;
	let treeEndY = stackY + 4;
	for (let d = 0; d < levels; d++) {
		const count = 1 << d;
		const ny = stackY + 4 + d * 3;
		if (ny >= stackY + topH - 6) break;
		treeEndY = ny + 1;
		const span = (leftW - 8) / count;
		for (let i = 0; i < count; i++) {
			const nx = Math.round(startX + 4 + span * (i + 0.5));
			const isLit = nodeCounter === activeNode;
			const label =
				d === 0
					? "[ p ]"
					: d === 1
						? i === 0
							? "< p"
							: "> p"
						: d === 2
							? "▪▪"
							: "·";
			const col = isLit
				? C.yellow
				: d === 0
					? C.mauve
					: i % 2 === 0
						? C.sky
						: C.teal;
			drawCenteredText(
				buf,
				label,
				nx,
				ny,
				col,
				C.mantle,
				7,
				isLit ? 1 : 0,
			);
			if (d < levels - 1 && ny + 1 < stackY + topH - 6) {
				const spread = Math.max(
					1,
					Math.floor(span / 4),
				);
				drawTextSafe(
					buf,
					"╱",
					nx - spread,
					ny + 1,
					C.surface2,
					C.mantle,
					1,
				);
				drawTextSafe(
					buf,
					"╲",
					nx + spread,
					ny + 1,
					C.surface2,
					C.mantle,
					1,
				);
			}
			nodeCounter++;
		}
	}

	// Live animated partition strip right beneath the recursion tree!
	const stripY = Math.min(stackY + topH - 5, treeEndY + 2);
	if (stripY + 3 < stackY + topH) {
		const cells = Math.min(18, Math.floor((leftW - 8) / 3));
		const phase = (time * 0.55) % 1;
		const pivIdx = Math.floor(cells / 2);
		const scanL = Math.min(pivIdx - 1, Math.floor(phase * pivIdx));
		const scanR = Math.max(
			pivIdx + 1,
			cells - 1 - Math.floor(phase * (cells - pivIdx - 1)),
		);
		const stripStartX =
			startX + Math.floor((leftW - cells * 3) / 2);

		drawCenteredText(
			buf,
			"Partição ativa em torno do pivô p:",
			lcx,
			stripY - 1,
			C.subtext0,
			C.mantle,
			leftW - 4,
		);
		for (let i = 0; i < cells; i++) {
			const cx = stripStartX + i * 3;
			let col: Rgb = RGB.surface2;
			let glyph = "██";
			if (i === pivIdx) {
				col = RGB.yellow;
				glyph = "▓▓";
			} else if (i <= scanL) {
				col = RGB.sky;
			} else if (i >= scanR) {
				col = RGB.mauve;
			}
			drawTextSafe(
				buf,
				glyph,
				cx,
				stripY,
				rgbToRgba(col),
				C.mantle,
				2,
			);
			if (i === scanL)
				drawTextSafe(
					buf,
					"i→",
					cx,
					stripY + 1,
					C.sky,
					C.mantle,
					2,
					1,
				);
			else if (i === pivIdx)
				drawTextSafe(
					buf,
					"p",
					cx,
					stripY + 1,
					C.yellow,
					C.mantle,
					2,
					1,
				);
			else if (i === scanR)
				drawTextSafe(
					buf,
					"←j",
					cx,
					stripY + 1,
					C.mauve,
					C.mantle,
					2,
					1,
				);
		}
	}

	drawCenteredText(
		buf,
		"No papel: apenas comparações e trocas.",
		lcx,
		stackY + topH - 2,
		C.subtext0,
		C.mantle,
		leftW - 4,
	);

	// Right Card: Animated AMD Zen 3 Speculative Pipeline + Scrolling Cycle Timeline
	const rx = startX + leftW + 2;
	drawRoundedBox(
		buf,
		rx,
		stackY,
		rightW,
		topH,
		C.red,
		C.mantle,
		"Realidade no Silício · AMD Zen 3 (Especulação)",
		C.red,
		false,
	);

	const stages = [
		"Fetch",
		"Decode 6x",
		"Rename",
		"Dispatch",
		"Execute",
		"Retire",
	];
	const cyclePhase = time * 2.4;
	const mispredictFlash = Math.sin(cyclePhase * 0.9) > 0.55;
	const stageW = Math.max(
		8,
		Math.floor((rightW - 6) / stages.length) - 1,
	);

	const pipeY = stackY + 4;
	drawCenteredText(
		buf,
		mispredictFlash
			? "⚡ ERRO DE PREDIÇÃO (~50% entropia) → FLUSH DE 14–19 CICLOS!"
			: "✓ Fluxo especulativo em execução (até 6 instruções/ciclo)",
		rx + rightW / 2,
		stackY + 2,
		mispredictFlash ? C.red : C.green,
		C.mantle,
		rightW - 4,
		1,
	);

	for (let s = 0; s < stages.length; s++) {
		const sx = rx + 3 + s * (stageW + 1);
		const pulseIdx = Math.floor(time * 5) % stages.length;
		const isFlush = mispredictFlash && s < 4;
		const borderCol = isFlush
			? C.red
			: s === pulseIdx
				? C.yellow
				: C.sky;
		const fill = isFlush
			? rgbToRgba(lerpRgb(RGB.mantle, RGB.red, 0.25))
			: C.base;
		drawRoundedBox(buf, sx, pipeY, stageW, 5, borderCol, fill);
		drawCenteredText(
			buf,
			truncate(stages[s]!, stageW - 2),
			sx + stageW / 2,
			pipeY + 1,
			borderCol,
			fill,
			stageW - 2,
			1,
		);
		drawCenteredText(
			buf,
			isFlush
				? "FLUSH!"
				: s === pulseIdx
					? "cmp/jcc"
					: "uOp",
			sx + stageW / 2,
			pipeY + 3,
			isFlush ? C.red : C.subtext0,
			fill,
			stageW - 2,
		);
		if (s < stages.length - 1) {
			drawTextSafe(
				buf,
				"→",
				sx + stageW,
				pipeY + 2,
				isFlush ? C.red : C.overlay1,
				C.mantle,
				1,
			);
		}
	}

	// Branch entropy live meters
	const meterY = pipeY + 6;
	if (meterY + 3 < stackY + topH) {
		drawTextSafe(
			buf,
			"Aleatório (entropia máx.):",
			rx + 3,
			meterY,
			C.subtext1,
			C.mantle,
			26,
		);
		drawFractionalBar(
			buf,
			rx + 30,
			meterY,
			Math.max(10, rightW - 48),
			mispredictFlash ? 0.52 : 0.48,
			C.red,
			C.surface0,
			C.surface1,
		);
		drawTextSafe(
			buf,
			" P ≈ 50%",
			rx + rightW - 16,
			meterY,
			C.red,
			C.mantle,
			14,
			1,
		);

		drawTextSafe(
			buf,
			"Ordenado (preditor fixa) :",
			rx + 3,
			meterY + 2,
			C.subtext1,
			C.mantle,
			26,
		);
		drawFractionalBar(
			buf,
			rx + 30,
			meterY + 2,
			Math.max(10, rightW - 48),
			0.02,
			C.green,
			C.surface0,
			C.surface1,
		);
		drawTextSafe(
			buf,
			" < 0,2%",
			rx + rightW - 16,
			meterY + 2,
			C.green,
			C.mantle,
			14,
			1,
		);
	}

	// Scrolling live CPU cycle trace oscilloscope (productive vs flushed cycles!)
	const traceY = meterY + 5;
	if (traceY + 3 < stackY + topH) {
		const traceW = rightW - 6;
		drawTextSafe(
			buf,
			"Linha do tempo de ciclos (█ útil · ░ flush especulativo):",
			rx + 3,
			traceY,
			C.subtext0,
			C.mantle,
			traceW,
		);
		const scroll = Math.floor(time * 12);
		for (let i = 0; i < traceW; i++) {
			const bucket = (i + scroll) % 24;
			const isStall = bucket >= 14 && bucket < 21;
			const isTrigger = bucket === 13;
			const ch = isTrigger ? "⚡" : isStall ? "░" : "▓";
			const fg = isTrigger
				? C.yellow
				: isStall
					? C.red
					: i % 2 === 0
						? C.green
						: C.teal;
			buf.setCell(
				rx + 3 + i,
				traceY + 1,
				ch,
				fg,
				C.base,
				isTrigger ? 1 : 0,
			);
		}
		drawTextSafe(
			buf,
			"IPC aleatório: ~1,2   │   IPC ordenado: ~5,2   │   Teto Zen 3: 6,0",
			rx + 3,
			traceY + 3,
			C.yellow,
			C.mantle,
			traceW,
			1,
		);
	}

	// Step 1: Compact, lively Cache Hierarchy panel with traveling cache-line packet!
	if (step >= 1 && botH >= 8) {
		const t = easeOutCubic(clamp(beatTime * 1.8, 0, 1));
		const botY = stackY + topH + 1;
		drawRoundedBox(
			buf,
			startX,
			botY,
			contentW,
			botH,
			C.teal,
			C.mantle,
			"Hierarquia de Memória · AMD Ryzen 5 5600X (6 núcleos / 12 threads)",
			C.teal,
			true,
		);
		const tiers = [
			{
				name: "L1d Privada",
				size: "32 KiB / núcleo",
				lat: "~4 ciclos",
				col: RGB.green,
				fill: 0.14,
			},
			{
				name: "L2 Privada",
				size: "512 KiB / núcleo",
				lat: "~12 ciclos",
				col: RGB.sky,
				fill: 0.34,
			},
			{
				name: "L3 Unificada (LLC)",
				size: "32 MiB",
				lat: "~40 ciclos",
				col: RGB.yellow,
				fill: 0.65,
			},
			{
				name: "RAM Principal (DRAM)",
				size: "15,55 GiB",
				lat: "~200 ciclos",
				col: RGB.peach,
				fill: 1.0,
			},
		];
		const cardSpan = Math.floor((contentW - 6) / tiers.length);
		const activeTier = Math.floor(time * 2.2) % tiers.length;
		const innerCardH = Math.min(botH - 3, 7);
		const cardY =
			botY +
			Math.max(1, Math.floor((botH - innerCardH) / 2));

		for (let i = 0; i < tiers.length; i++) {
			const tr = tiers[i]!;
			const cx0 = startX + 3 + i * cardSpan;
			const cw = cardSpan - 3;
			const lit = i === activeTier;
			const bc = rgbToRgba(
				lerpRgb(tr.col, RGB.white, lit ? 0.4 : 0),
			);
			drawRoundedBox(
				buf,
				cx0,
				cardY,
				cw,
				innerCardH,
				bc,
				C.base,
				tr.name,
				bc,
				lit,
			);
			drawTextSafe(
				buf,
				tr.size,
				cx0 + 2,
				cardY + 2,
				C.text,
				C.base,
				cw - 4,
				1,
			);
			drawTextSafe(
				buf,
				`Latência: ${tr.lat}`,
				cx0 + 2,
				cardY + 3,
				rgbToRgba(tr.col),
				C.base,
				cw - 4,
			);
			if (innerCardH >= 6) {
				drawFractionalBar(
					buf,
					cx0 + 2,
					cardY + 4,
					cw - 4,
					tr.fill * t,
					rgbToRgba(tr.col),
					C.surface0,
				);
			}
			if (i < tiers.length - 1) {
				const pulseArrow =
					i === activeTier ? "●▸" : " ▸";
				drawTextSafe(
					buf,
					pulseArrow,
					cx0 + cw,
					cardY + Math.floor(innerCardH / 2),
					i === activeTier ? C.yellow : C.teal,
					C.mantle,
					3,
					1,
				);
			}
		}
	}

	return null;
}

// ============================================================================
// SLIDE 3 — PARTIÇÃO & ESTRATÉGIAS DE PIVÔ (SEÇÃO 2)
// ============================================================================
function renderPartitionsAndPivots(ctx: SlideContext): string | null {
	const { buf, w, h, time, step, mouse } = ctx;
	const accent = RGB.mauve;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 0.85, true);
	const topY = drawSlideHeader(
		ctx,
		"Seção 2 · Fundamentação",
		step === 0
			? "Esquemas de Particionamento em Ação"
			: "Seleção de Pivô, Hibridização & Cauda",
		accent,
		step === 0 ? "Particionamento (1/2)" : "Pivôs & Corte M (2/2)",
	);

	const bodyH = h - topY - 2;

	if (step === 0) {
		// 2x2 grid of live animated partition visualizers!
		const halfW = Math.floor((w - 6) / 2);
		const halfH = Math.floor((bodyH - 2) / 2);
		const phase = (time * 0.42) % 1; // 0..1 animation loop
		const nCells = 14;
		const sampleVals = [7, 2, 9, 5, 1, 8, 5, 3, 6, 5, 4, 9, 2, 5];

		const panels = [
			{
				title: "Hoare (1961) · Ponteiros Convergentes",
				tag: "i →   ← j   (menos trocas no caso médio)",
				accent: RGB.blue,
				x: 2,
				y: topY + 1,
				kind: "hoare" as const,
			},
			{
				title: "Lomuto · Varredura Unidirecional",
				tag: "i | j →   (mais trocas; pior em duplicatas)",
				accent: RGB.peach,
				x: 4 + halfW,
				y: topY + 1,
				kind: "lomuto" as const,
			},
			{
				title: "3-Way Bentley-McIlroy · Três Regiões",
				tag: "< p  │  == p  │  > p   (O(n) em chaves iguais!)",
				accent: RGB.yellow,
				x: 2,
				y: topY + 2 + halfH,
				kind: "threeway" as const,
			},
			{
				title: "PDQSort · Orson Peters (2021)",
				tag: "Adaptativo · detecta ordem · bloqueia adversários",
				accent: RGB.green,
				x: 4 + halfW,
				y: topY + 2 + halfH,
				kind: "pdq" as const,
			},
		];

		for (const p of panels) {
			drawRoundedBox(
				buf,
				p.x,
				p.y,
				halfW,
				halfH,
				rgbToRgba(p.accent),
				C.mantle,
				p.title,
				rgbToRgba(p.accent),
			);
			drawTextSafe(
				buf,
				p.tag,
				p.x + 2,
				p.y + 1,
				C.subtext0,
				C.mantle,
				halfW - 4,
			);

			// Animated array cells inside each card
			const cellW = Math.max(
				3,
				Math.floor((halfW - 6) / nCells),
			);
			const startX =
				p.x + Math.floor((halfW - cellW * nCells) / 2);
			const barBottom = p.y + halfH - 4;
			const maxBarH = Math.max(3, halfH - 7);

			const progress = Math.floor(phase * nCells);

			for (let i = 0; i < nCells; i++) {
				let val = sampleVals[i]!;
				let col: Rgb = RGB.surface2;
				let marker = "";

				if (p.kind === "hoare") {
					const leftPtr = Math.min(
						Math.floor(nCells / 2),
						Math.floor(phase * 8),
					);
					const rightPtr = Math.max(
						Math.floor(nCells / 2),
						nCells -
							1 -
							Math.floor(phase * 8),
					);
					if (i < leftPtr) {
						val = 1 + (i % 4);
						col = RGB.blue;
					} else if (i > rightPtr) {
						val = 6 + (i % 4);
						col = RGB.mauve;
					}
					if (i === leftPtr) {
						col = RGB.sky;
						marker = "i→";
					} else if (i === rightPtr) {
						col = RGB.pink;
						marker = "←j";
					}
				} else if (p.kind === "lomuto") {
					const j = progress;
					const bound = Math.floor(j * 0.45);
					if (i <= bound) {
						val = 1 + (i % 4);
						col = RGB.blue;
					} else if (i < j) {
						val = 6 + (i % 4);
						col = RGB.peach;
					}
					if (i === bound) marker = "i";
					if (i === j) {
						col = RGB.yellow;
						marker = "j→";
					}
					if (i === nCells - 1) {
						col = RGB.red;
						marker = "p";
					}
				} else if (p.kind === "threeway") {
					const lt = Math.min(
						4,
						Math.floor(phase * 6),
					);
					const gt = Math.max(
						9,
						nCells -
							1 -
							Math.floor(phase * 6),
					);
					const scan = clamp(
						Math.floor(
							phase * (nCells - 2),
						),
						lt,
						gt,
					);
					if (i < lt) {
						val = 2 + (i % 3);
						col = RGB.blue;
					} else if (i > gt) {
						val = 7 + (i % 3);
						col = RGB.peach;
					} else if (i <= scan) {
						val = 5;
						col = RGB.yellow;
					}
					if (i === lt) marker = "lt";
					if (i === gt) marker = "gt";
				} else {
					// PDQSort: shows adaptive region detection + guard badge
					const sortedFrac = Math.floor(
						phase * nCells,
					);
					val =
						i <= sortedFrac
							? Math.min(
									9,
									1 +
										Math.floor(
											(i *
												8) /
												nCells,
										),
								)
							: sampleVals[i]!;
					col =
						i <= sortedFrac
							? RGB.green
							: RGB.teal;
					if (i === sortedFrac) {
						col = RGB.yellow;
						marker = "⚡";
					}
				}

				const bh = Math.max(
					1,
					Math.round((val / 9) * maxBarH),
				);
				const cx = startX + i * cellW;
				for (let r = 0; r < bh; r++) {
					const py = barBottom - r;
					if (py <= p.y + 2) continue;
					for (
						let cw = 0;
						cw < cellW - 1;
						cw++
					) {
						buf.setCell(
							cx + cw,
							py,
							"█",
							rgbToRgba(col),
							C.mantle,
							0,
						);
					}
				}
				if (marker) {
					drawTextSafe(
						buf,
						marker,
						cx,
						barBottom + 1,
						rgbToRgba(col),
						C.mantle,
						cellW,
						1,
					);
				}
			}
		}
	} else {
		// Step 1: Compact & centered Pivots + Hybrid Cutoff + Tail-Call Elimination with animations!
		const contentW = Math.min(w - 4, 146);
		const startX = Math.floor((w - contentW) / 2);
		const topH = Math.min(
			16,
			Math.max(12, Math.floor(bodyH * 0.48)),
		);
		const botH = Math.min(13, Math.max(10, bodyH - topH - 3));
		const totalStackH = topH + 2 + botH;
		const stackY =
			topY +
			Math.max(1, Math.floor((bodyH - totalStackH) / 2));

		drawRoundedBox(
			buf,
			startX,
			stackY,
			contentW,
			topH,
			C.yellow,
			C.mantle,
			"Estratégias de Amostragem de Pivô",
			C.yellow,
			false,
		);

		const pivots = [
			{
				name: "Fixo (first)",
				probes: [0],
				cost: "0 cmp",
				note: "Θ(n²) em ordenados/invertidos",
				col: RGB.red,
			},
			{
				name: "Central (middle)",
				probes: [7],
				cost: "0 cmp",
				note: "Simétrico em ordenados; vulnerável a adversário",
				col: RGB.blue,
			},
			{
				name: "Mediana de 3 (Sedgewick)",
				probes: [0, 7, 14],
				cost: "3 cmp",
				note: "Elimina piores casos triviais; vulnerável ao McIlroy",
				col: RGB.teal,
			},
			{
				name: "Ninther de Tukey (3×3)",
				probes: [0, 2, 4, 6, 7, 8, 10, 12, 14],
				cost: "12 cmp",
				note: "Mediana de 3 medianas (9 amostras) — neutraliza McIlroy!",
				col: RGB.green,
			},
		];

		const activeRow = Math.floor(time * 0.7) % pivots.length;
		const rowStep = Math.max(
			2,
			Math.floor((topH - 3) / pivots.length),
		);
		const firstRowY =
			stackY +
			Math.max(
				2,
				Math.floor(
					(topH - rowStep * pivots.length) / 2,
				) + 1,
			);
		for (let r = 0; r < pivots.length; r++) {
			const pv = pivots[r]!;
			const ry = firstRowY + r * rowStep;
			if (ry >= stackY + topH - 1) break;
			const lit = r === activeRow;
			drawTextSafe(
				buf,
				(lit ? "▸ " : "  ") + pv.name,
				startX + 2,
				ry,
				rgbToRgba(pv.col),
				C.mantle,
				28,
				lit ? 1 : 0,
			);

			const stripX = startX + 31;
			for (let s = 0; s < 15; s++) {
				const isProbe = pv.probes.includes(s);
				const isFinal = s === 7 && isProbe;
				const ch = isFinal ? "◆" : isProbe ? "●" : "─";
				const c = isFinal
					? C.yellow
					: isProbe
						? rgbToRgba(pv.col)
						: C.surface1;
				buf.setCell(
					stripX + s * 2,
					ry,
					ch,
					c,
					C.mantle,
					isProbe ? 1 : 0,
				);
				if (s < 14)
					buf.setCell(
						stripX + s * 2 + 1,
						ry,
						"─",
						C.surface0,
						C.mantle,
						0,
					);
			}

			drawBadge(
				buf,
				pv.cost,
				stripX + 32,
				ry,
				C.crust,
				rgbToRgba(pv.col),
				1,
			);
			drawTextSafe(
				buf,
				pv.note,
				stripX + 42,
				ry,
				lit ? C.text : C.subtext0,
				C.mantle,
				startX + contentW - stripX - 44,
			);
		}

		// Bottom twin cards: Centered text + live animations!
		const botY = stackY + topH + 2;
		const halfW = Math.floor((contentW - 2) / 2);
		const rightHalfW = contentW - halfW - 2;
		const lcx = startX + halfW / 2;
		const rcx = startX + halfW + 2 + rightHalfW / 2;

		drawRoundedBox(
			buf,
			startX,
			botY,
			halfW,
			botH,
			C.green,
			C.mantle,
			"Hibridização · Corte M (Insertion Sort)",
			C.green,
		);
		drawCenteredText(
			buf,
			"n > M  →  Particiona recursivamente (Quicksort)",
			lcx,
			botY + 2,
			C.blue,
			C.mantle,
			halfW - 4,
			1,
		);
		drawCenteredText(
			buf,
			"n ≤ M  →  Insertion Sort (laço compacto em L1d)",
			lcx,
			botY + 4,
			C.green,
			C.mantle,
			halfW - 4,
			1,
		);
		// Live animated subarray shrinking past M* = 50 into green L1d Insertion Sort!
		const cutPhase = (time * 0.45) % 1;
		const curLen = Math.max(
			8,
			Math.round(160 * (1 - cutPhase * 0.85)),
		);
		const inInsert = curLen <= 50;
		const barW = Math.min(halfW - 18, 42);
		const barX = Math.round(lcx - (barW + 12) / 2);
		drawTextSafe(
			buf,
			`n=${String(curLen).padStart(3, " ")}`,
			barX,
			botY + 6,
			inInsert ? C.green : C.sky,
			C.mantle,
			6,
			1,
		);
		drawFractionalBar(
			buf,
			barX + 7,
			botY + 6,
			barW,
			curLen / 160,
			inInsert ? C.green : C.blue,
			C.surface0,
		);
		drawTextSafe(
			buf,
			inInsert ? " INS!" : " QS",
			barX + 7 + barW,
			botY + 6,
			inInsert ? C.yellow : C.subtext0,
			C.mantle,
			6,
			1,
		);
		drawCenteredText(
			buf,
			"Calibrado empiricamente neste estudo: M* = 50",
			lcx,
			botY + botH - 2,
			C.yellow,
			C.mantle,
			halfW - 4,
			1,
		);

		drawRoundedBox(
			buf,
			startX + halfW + 2,
			botY,
			rightHalfW,
			botH,
			C.sky,
			C.mantle,
			"Controle de Pilha · Cauda & Introsort",
			C.sky,
		);
		drawCenteredText(
			buf,
			"Eliminação de Cauda: recursão no MENOR subvetor",
			rcx,
			botY + 2,
			C.sky,
			C.mantle,
			rightHalfW - 4,
			1,
		);
		drawCenteredText(
			buf,
			"Garante pilha ≤ O(log n) mesmo em pior caso!",
			rcx,
			botY + 4,
			C.text,
			C.mantle,
			rightHalfW - 4,
		);
		// Live animated stack-frame meter (Tail-Call O(log n) vs Introsort Heapsort guard)
		const stDepth = 1 + (Math.floor(time * 3.5) % 6);
		const framesStr = Array.from({ length: 6 }, (_, i) =>
			i < stDepth ? "[▪]" : " · ",
		).join(" ");
		drawCenteredText(
			buf,
			`Pilha O(log n):  ${framesStr}   │   Teto → Heapsort`,
			rcx,
			botY + 6,
			stDepth === 6 ? C.yellow : C.teal,
			C.mantle,
			rightHalfW - 4,
			1,
		);
		drawCenteredText(
			buf,
			"Salvaguarda: d ≥ max_depth → Heapsort O(n log n)",
			rcx,
			botY + botH - 2,
			C.peach,
			C.mantle,
			rightHalfW - 4,
			1,
		);
	}

	return null;
}

// ============================================================================
// SLIDE 4 — CARGAS ADVERSARIAIS & DEGENERAÇÃO QUADRÁTICA (SEÇÕES 2–3)
// ============================================================================
function renderAdversarialWorkloads(ctx: SlideContext): string | null {
	const { buf, w, h, time, step, mouse } = ctx;
	const accent = RGB.red;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 0.9, true);
	const topY = drawSlideHeader(
		ctx,
		"Seções 2–3 · Cargas & Adversários",
		step === 0
			? "Anatomia das 6 Distribuições de Teste"
			: "Degeneração Quadrática Θ(n²) vs Salvaguardas",
		accent,
		step === 0
			? "Massas de Teste (1/2)"
			: "Colapso Recursivo (2/2)",
	);

	const bodyH = h - topY - 2;

	if (step === 0) {
		const cols = 3;
		const rows = 2;
		const cw = Math.floor((w - 8) / cols);
		const ch = Math.floor((bodyH - 2) / rows);

		const workloads: Array<{
			name: string;
			tag: string;
			accent: Rgb;
			fn: (i: number, n: number) => number;
		}> = [
			{
				name: "Aleatória (Uniforme)",
				tag: "xoshiro256** · entropia máxima (~50% br)",
				accent: RGB.blue,
				fn: (i) =>
					(((Math.sin(i * 12.9898 + 4.1414) *
						43758.5453) %
						1) +
						1) %
					1,
			},
			{
				name: "Pré-Ordenada (Asc)",
				tag: "Pior caso do pivô fixo (1 vs n-1)",
				accent: RGB.green,
				fn: (i, n) => i / Math.max(1, n - 1),
			},
			{
				name: "Invertida (Desc)",
				tag: "Pior caso do pivô fixo + inversões",
				accent: RGB.teal,
				fn: (i, n) => 1 - i / Math.max(1, n - 1),
			},
			{
				name: "Chaves Repetidas (k=5..10)",
				tag: "Partição binária redundante · 3-Way O(n)",
				accent: RGB.yellow,
				fn: (i) => (((i * 7 + 3) % 5) + 0.5) / 5,
			},
			{
				name: "Tubo de Órgão (Organ Pipe)",
				tag: "Sobe até n/2 e desce · desafia Med3",
				accent: RGB.peach,
				fn: (i, n) =>
					1 -
					Math.abs(
						(i / Math.max(1, n - 1)) * 2 -
							1,
					),
			},
			{
				name: "Adversário de McIlroy (1999)",
				tag: "Killer determinístico contra Mediana de 3!",
				accent: RGB.red,
				fn: (i, n) =>
					i % 2 === 0
						? (i / n) * 0.5
						: 0.5 + (i / n) * 0.5,
			},
		];

		let hovered: string | null = null;
		for (let idx = 0; idx < workloads.length; idx++) {
			const wl = workloads[idx]!;
			const colIdx = idx % cols;
			const rowIdx = Math.floor(idx / cols);
			const x = 2 + colIdx * (cw + 2);
			const y = topY + 1 + rowIdx * (ch + 1);
			const isHover =
				mouse.active &&
				mouse.x >= x &&
				mouse.x < x + cw &&
				mouse.y >= y &&
				mouse.y < y + ch;
			if (isHover) hovered = `${wl.name} — ${wl.tag}`;

			const bc = rgbToRgba(isHover ? RGB.white : wl.accent);
			drawRoundedBox(
				buf,
				x,
				y,
				cw,
				ch,
				bc,
				C.mantle,
				wl.name,
				rgbToRgba(wl.accent),
				isHover,
			);
			drawTextSafe(
				buf,
				wl.tag,
				x + 2,
				y + 1,
				C.subtext0,
				C.mantle,
				cw - 4,
			);

			const plotW = Math.max(10, cw - 4);
			const plotH = Math.max(3, ch - 4);
			const baseY = y + ch - 2;
			const scanX = Math.floor(
				(time * 16 + idx * 7) % plotW,
			);

			for (let px = 0; px < plotW; px++) {
				const v = wl.fn(px, plotW);
				const bh = Math.max(1, Math.round(v * plotH));
				const lit = Math.abs(px - scanX) <= 1;
				const col = lit
					? C.yellow
					: rgbToRgba(
							lerpRgb(
								RGB.surface1,
								wl.accent,
								0.45 +
									v *
										0.55,
							),
						);
				for (let r = 0; r < bh; r++) {
					buf.setCell(
						x + 2 + px,
						baseY - r,
						r === bh - 1 ? "▀" : "█",
						col,
						C.mantle,
						0,
					);
				}
			}
		}
		return hovered;
	}

	// Step 1: Balanced vs Quadratic Collapse + Defense Matrix
	const leftW = Math.floor((w - 6) * 0.48);
	const rightW = w - 6 - leftW - 2;
	drawRoundedBox(
		buf,
		2,
		topY + 1,
		leftW,
		bodyH - 1,
		C.red,
		C.mantle,
		"Colapso de Partição (1 vs n−1) → Θ(n²)",
		C.red,
		true,
	);

	const depthSteps = Math.min(12, Math.max(6, bodyH - 8));
	const animDepth = Math.floor((time * 4.5) % (depthSteps + 3));
	drawTextSafe(
		buf,
		"T(n) = T(n−1) + O(n)  ⇒  n(n−1)/2 comparações",
		4,
		topY + 3,
		C.yellow,
		C.mantle,
		leftW - 4,
		1,
	);

	for (let d = 0; d < depthSteps; d++) {
		const y = topY + 5 + d;
		const active = d <= animDepth;
		const barLen = Math.max(
			2,
			Math.round(
				((leftW - 14) * (depthSteps - d)) / depthSteps,
			),
		);
		const x = 4 + d * 2;
		drawTextSafe(
			buf,
			`d=${String(d + 1).padStart(2, "0")}`,
			4,
			y,
			active ? C.red : C.surface2,
			C.mantle,
			5,
		);
		if (active && x + barLen < leftW) {
			drawTextSafe(
				buf,
				"1│",
				x + 5,
				y,
				C.yellow,
				C.mantle,
				2,
				1,
			);
			drawFractionalBar(
				buf,
				x + 7,
				y,
				Math.min(barLen, leftW - x - 9),
				1,
				d === animDepth ? C.yellow : C.red,
				C.mantle,
			);
		}
	}
	drawTextSafe(
		buf,
		"Pilha explode O(n) · Tempo explode 200×–400×!",
		4,
		topY + bodyH - 2,
		C.red,
		C.mantle,
		leftW - 4,
		1,
	);

	// Right card: Defense Evolution Ladder
	const rx = 4 + leftW;
	drawRoundedBox(
		buf,
		rx,
		topY + 1,
		rightW,
		bodyH - 1,
		C.green,
		C.mantle,
		"Evolução das Defesas Algorítmicas (Literatura)",
		C.green,
	);

	const defenses = [
		{
			who: "Sedgewick (1978)",
			what: "Mediana de 3 + Corte M + Cauda O(log n)",
			stops: "Neutraliza ordenados e invertidos",
			gap: "Ainda cai no Adversário de McIlroy (1999)",
			col: RGB.blue,
		},
		{
			who: "Bentley & McIlroy (1993)",
			what: "Partição 3-Way + Ninther de Tukey (9 amostras)",
			stops: "O(n) em duplicatas · derrota McIlroy (309×)",
			gap: "Overhead moderado (+8,5%) em aleatórios puros",
			col: RGB.yellow,
		},
		{
			who: "Musser (1997) · Introsort",
			what: "Teto de profundidade → comuta para Heapsort",
			stops: "Pior caso estritamente O(n log n) garantido",
			gap: "Heapsort tem menor localidade de cache",
			col: RGB.peach,
		},
		{
			who: "Orson Peters (2021) · PDQSort",
			what: "Adaptativo: padrão + 3-Way + Ninther + Introsort",
			stops: "399× no McIlroy · 2× em repetidas · competitivo em tudo",
			gap: "Estado da arte em ordenação geral",
			col: RGB.green,
		},
	];

	const dSpan = Math.max(4, Math.floor((bodyH - 4) / defenses.length));
	for (let i = 0; i < defenses.length; i++) {
		const df = defenses[i]!;
		const dy = topY + 3 + i * dSpan;
		if (dy + 2 >= topY + bodyH - 1) break;
		drawBadge(
			buf,
			df.who,
			rx + 2,
			dy,
			C.crust,
			rgbToRgba(df.col),
			1,
		);
		drawTextSafe(
			buf,
			df.what,
			rx + 2 + df.who.length + 3,
			dy,
			C.text,
			C.mantle,
			rightW - df.who.length - 7,
			1,
		);
		drawTextSafe(
			buf,
			`✓ ${df.stops}`,
			rx + 4,
			dy + 1,
			C.green,
			C.mantle,
			rightW - 6,
		);
		if (dSpan >= 4) {
			drawTextSafe(
				buf,
				`↳ ${df.gap}`,
				rx + 4,
				dy + 2,
				C.subtext0,
				C.mantle,
				rightW - 6,
			);
		}
	}
	return null;
}

// ============================================================================
// SLIDES 5–8 — PROGRESSIVE ARCHITECTURE GRAPH (MAIN PROGRAM + DSL + BUILD)
// ============================================================================
function renderArchSlide(
	ctx: SlideContext,
	section: string,
	title: string,
	accent: Rgb,
	stepLabels: readonly string[],
	stage: number,
	revealStage: number | undefined,
	getBeatConfig: (step: number) => {
		focusNodes?: readonly string[];
		focusEdges?: readonly string[];
		zoom?: Parameters<typeof drawArchitectureGraph>[5]["zoom"];
		caption: string;
	},
): string | null {
	const { buf, w, h, time, beatTime, step, mouse } = ctx;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 0.72, true);
	const topY = drawSlideHeader(
		ctx,
		section,
		title,
		accent,
		stepLabels[step],
	);

	const cfg = getBeatConfig(step);
	const graphH = h - topY - 4;
	const hovered = drawArchitectureGraph(buf, 1, topY, w - 2, graphH, {
		stage,
		revealStage: step === 0 ? revealStage : undefined,
		focusNodes: cfg.focusNodes,
		focusEdges: cfg.focusEdges,
		zoom: cfg.zoom,
		beatT: clamp(beatTime * 1.4, 0, 1),
		time,
		mouse,
	});

	// Subtle stage progress pill bar at bottom above global footer
	const capY = h - 3;
	const capText = hovered ?? cfg.caption;
	drawCenteredText(
		buf,
		capText,
		w / 2,
		capY,
		hovered ? C.yellow : rgbToRgba(lerpRgb(accent, RGB.text, 0.4)),
		C.crust,
		w - 8,
		hovered ? 1 : 0,
	);
	return hovered;
}

// ============================================================================
// SLIDE 9 — LIVE DEMO LAUNCHER (AUTO-RETURN VIA SUSPEND / RESUME)
// ============================================================================
function renderDemoLauncher(ctx: SlideContext): string | null {
	const { buf, w, h, time, mouse, selectedDemoIdx, completedDemos } =
		ctx;
	const accent = RGB.green;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 1.0, true);
	const topY = drawSlideHeader(
		ctx,
		"Demonstração ao Vivo",
		"Simulações Reais do Artigo em 60fps (OpenTUI Visualizer)",
		accent,
		"Enter: Executar · q no demo retorna automaticamente",
	);

	const listW = Math.min(w - 8, 124);
	const listX = Math.floor((w - listW) / 2);
	const cardH = Math.max(
		5,
		Math.min(7, Math.floor((h - topY - 7) / LIVE_DEMOS.length)),
	);

	for (let i = 0; i < LIVE_DEMOS.length; i++) {
		const demo = LIVE_DEMOS[i]!;
		const y = topY + 2 + i * (cardH + 1);
		const isSel = i === selectedDemoIdx;
		const done = completedDemos.has(demo.id);
		const pulse = 0.5 + 0.5 * Math.sin(time * 3.2);

		const bc = isSel
			? rgbToRgba(
					lerpRgb(
						RGB.green,
						RGB.yellow,
						pulse * 0.45,
					),
				)
			: done
				? C.teal
				: C.surface2;
		const fill = isSel
			? rgbToRgba(lerpRgb(RGB.mantle, RGB.green, 0.12))
			: C.mantle;

		drawRoundedBox(
			buf,
			listX,
			y,
			listW,
			cardH,
			bc,
			fill,
			undefined,
			undefined,
			isSel,
		);

		const statusIcon = done ? "✓" : isSel ? "▶" : "○";
		const statusCol = done
			? C.teal
			: isSel
				? C.yellow
				: C.overlay1;
		drawTextSafe(
			buf,
			` ${statusIcon} `,
			listX + 2,
			y + 1,
			statusCol,
			fill,
			4,
			1,
		);
		drawTextSafe(
			buf,
			demo.title,
			listX + 6,
			y + 1,
			isSel ? C.text : C.subtext1,
			fill,
			54,
			1,
		);

		const fileBadge = demo.file;
		drawBadge(
			buf,
			fileBadge,
			listX + listW - fileBadge.length - 5,
			y + 1,
			C.crust,
			isSel ? C.yellow : C.surface2,
			1,
		);

		if (cardH >= 5) {
			drawTextSafe(
				buf,
				demo.subtitle,
				listX + 6,
				y + 2,
				C.subtext0,
				fill,
				listW - 10,
			);
		}
		if (cardH >= 6) {
			drawTextSafe(
				buf,
				`Datasets: ${demo.datasetsHint}`,
				listX + 6,
				y + 3,
				C.sky,
				fill,
				listW - 10,
			);
		}

		// Live mini animated wave on the selected demo row!
		if (isSel && cardH >= 5) {
			const waveW = 24;
			const wx = listX + listW - waveW - 4;
			const wy = y + cardH - 2;
			for (let k = 0; k < waveW; k++) {
				const v =
					0.5 +
					0.5 * Math.sin(time * 5.2 + k * 0.45);
				const ch =
					v > 0.75
						? "█"
						: v > 0.5
							? "▆"
							: v > 0.25
								? "▃"
								: "▁";
				buf.setCell(
					wx + k,
					wy,
					ch,
					rgbToRgba(
						lerpRgb(
							RGB.green,
							RGB.sky,
							k / waveW,
						),
					),
					fill,
					0,
				);
			}
		}
	}

	const hintY = h - 4;
	drawCenteredText(
		buf,
		"[↑/↓ ou 1–4] Selecionar   ·   [Enter] Abrir Visualizador ao Vivo   ·   [→ / PgDn] Ir para Resultados",
		w / 2,
		hintY,
		C.yellow,
		C.crust,
		w - 6,
		1,
	);
	return null;
}

// ============================================================================
// SLIDE 10 — RESULTADOS I: CALIBRAÇÃO DE M & MATRIZ OFICIAL DO TP
// ============================================================================
function renderResultsPart1(ctx: SlideContext): string | null {
	const { buf, w, h, time, beatTime, step, mouse } = ctx;
	const accent = RGB.yellow;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 0.85, true);
	const topY = drawSlideHeader(
		ctx,
		"Seção 5.1 · Resultados I",
		step === 0
			? "Calibração Empírica do Ponto de Corte M (R = 30 · IC 95%)"
			: "Matriz Canônica Oficial do TP (473 configs · 100% válidas)",
		accent,
		step === 0
			? "Calibração M* = 50 (1/2)"
			: "Matriz Oficial (2/2)",
	);

	const t = easeOutCubic(clamp(beatTime * 1.45, 0, 1));
	const bodyH = h - topY - 3;

	if (step === 0) {
		const contentW = Math.min(w - 4, 148);
		const startX = Math.floor((w - contentW) / 2);
		const blockH = Math.min(bodyH, 30);
		const stackY =
			topY + Math.max(1, Math.floor((bodyH - blockH) / 2));

		const chartW = Math.floor((contentW - 2) * 0.62);
		const sideW = contentW - chartW - 2;
		drawRoundedBox(
			buf,
			startX,
			stackY,
			chartW,
			blockH,
			C.yellow,
			C.mantle,
			"Tempo Médio vs Limiar M · Aleatório N = 50.000 (Cache Frio 64 MiB)",
			C.yellow,
		);

		const maxMs = 2.8;
		const barAreaW = Math.max(16, chartW - 28);
		const rowStep = Math.max(
			1,
			Math.floor(
				(blockH - 4) / CALIBRATION_RANDOM_50K.length,
			),
		);
		const firstRowY =
			stackY +
			Math.max(
				2,
				Math.floor(
					(blockH -
						rowStep *
							CALIBRATION_RANDOM_50K.length) /
						2,
				),
			);

		for (let i = 0; i < CALIBRATION_RANDOM_50K.length; i++) {
			const pt = CALIBRATION_RANDOM_50K[i]!;
			const ry = firstRowY + i * rowStep;
			if (ry >= stackY + blockH - 1) break;
			const inPlateau = pt.m >= 30 && pt.m <= 64;
			const label = `M = ${String(pt.m).padStart(2, " ")}`;
			const fg = pt.highlight
				? C.green
				: inPlateau
					? C.teal
					: pt.m === 0
						? C.red
						: C.sky;
			drawTextSafe(
				buf,
				label,
				startX + 2,
				ry,
				fg,
				C.mantle,
				7,
				pt.highlight ? 1 : 0,
			);

			const frac = (pt.ms / maxMs) * t;
			drawFractionalBar(
				buf,
				startX + 10,
				ry,
				barAreaW,
				frac,
				fg,
				C.surface0,
				C.surface1,
			);

			const valStr = `${pt.ms.toFixed(4).replace(".", ",")} ms${pt.highlight ? " ★" : inPlateau ? " ·" : ""}`;
			drawTextSafe(
				buf,
				valStr,
				startX + 11 + barAreaW,
				ry,
				fg,
				C.mantle,
				14,
				pt.highlight ? 1 : 0,
			);
		}

		// Right KPI summary cards — compact, vertically centered text + mini trend bar!
		const sx = startX + chartW + 2;
		const scx = sx + sideW / 2;
		const kpis = [
			{
				title: "Base Pura (M = 0)",
				big: "2,6331 ms",
				sub: "Sobrecarga máxima de chamadas recursivas",
				bar: 1.0,
				col: RGB.red,
			},
			{
				title: "Corte Pequeno (M = 16)",
				big: "2,1804 ms  (−17,2%)",
				sub: "Redução imediata na árvore recursiva",
				bar: 2.1804 / 2.6331,
				col: RGB.sky,
			},
			{
				title: "Ótimo Empírico (M* = 50)",
				big: "2,0138 ms  (−23,5%)",
				sub: "Platô [30..64] · IC 95% indistinguível (6 células)",
				bar: 2.0138 / 2.6331,
				col: RGB.green,
			},
			{
				title: "Rigor Sem Overfitting",
				big: "72 configs · R = 30 reps",
				sub: "Semente dedicada, isolada da matriz oficial",
				bar: 0.95,
				col: RGB.mauve,
			},
		];
		const cardGap = 1;
		const cardH = Math.max(
			5,
			Math.floor(
				(blockH - cardGap * (kpis.length - 1)) /
					kpis.length,
			),
		);
		const kpiStackH =
			cardH * kpis.length + cardGap * (kpis.length - 1);
		const kpiStartY =
			stackY +
			Math.max(0, Math.floor((blockH - kpiStackH) / 2));

		for (let i = 0; i < kpis.length; i++) {
			const k = kpis[i]!;
			const ky = kpiStartY + i * (cardH + cardGap);
			const pulse =
				i === 2 ? 0.5 + 0.5 * Math.sin(time * 2.8) : 0;
			const bc = rgbToRgba(
				lerpRgb(k.col, RGB.white, pulse * 0.25),
			);
			drawRoundedBox(
				buf,
				sx,
				ky,
				sideW,
				cardH,
				bc,
				C.mantle,
				k.title,
				bc,
				i === 2,
			);

			const innerH = cardH - 2;
			const textStart =
				ky +
				1 +
				Math.max(
					0,
					Math.floor(
						(innerH -
							(innerH >= 4
								? 3
								: 2)) /
							2,
					),
				);
			drawCenteredText(
				buf,
				k.big,
				scx,
				textStart,
				rgbToRgba(k.col),
				C.mantle,
				sideW - 4,
				1,
			);
			drawCenteredText(
				buf,
				k.sub,
				scx,
				textStart + 1,
				C.subtext0,
				C.mantle,
				sideW - 4,
			);
			if (innerH >= 4) {
				const mbw = Math.min(sideW - 10, 32);
				drawFractionalBar(
					buf,
					Math.round(scx - mbw / 2),
					textStart + 2,
					mbw,
					k.bar * t,
					rgbToRgba(k.col),
					C.surface0,
				);
			}
		}
		return null;
	}

	// Step 1: Canonical TP Official Matrix + Compact Animated Insight Cards (vertically centered)
	const contentW = Math.min(w - 4, 146);
	const startX = Math.floor((w - contentW) / 2);
	const tableH = 11;
	const botH = Math.min(14, Math.max(10, bodyH - tableH - 3));
	const totalH = tableH + 2 + botH;
	const stackY = topY + Math.max(1, Math.floor((bodyH - totalH) / 2));

	drawRoundedBox(
		buf,
		startX,
		stackY,
		contentW,
		tableH,
		C.blue,
		C.mantle,
		"Tabela 2 · Matriz Canônica (Tradicional · Híbrido M=50 · Híb+Med3 · Pivô Fixo)",
		C.blue,
	);

	const colOffsets = [2, 22, 30, 48, 66, 84, 102];
	const headers = [
		"Carga",
		"n",
		"Trad (centro)",
		"Híbrido M=50",
		"Híb+Med3",
		"Pivô Fixo",
		"Salvaguarda d≥4096",
	];
	for (let c = 0; c < headers.length; c++) {
		const cx = startX + colOffsets[c]!;
		if (cx < startX + contentW - 4) {
			drawTextSafe(
				buf,
				headers[c]!,
				cx,
				stackY + 2,
				C.yellow,
				C.mantle,
				22,
				1,
			);
		}
	}
	for (let x = startX + 2; x < startX + contentW - 2; x++)
		buf.setCell(x, stackY + 3, "─", C.surface1, C.mantle, 0);

	const visibleRows = Math.ceil(TP_OFFICIAL_ROWS.length * t);
	for (let r = 0; r < visibleRows; r++) {
		const row = TP_OFFICIAL_ROWS[r]!;
		const ry = stackY + 4 + r;
		if (ry >= stackY + tableH - 1) break;
		const rowBg = r % 2 === 0 ? C.mantle : C.base;
		buf.fillRect(startX + 1, ry, contentW - 2, 1, rowBg);
		const cells = [
			row.workload,
			row.nLabel,
			row.tradMs,
			row.hybMs,
			row.medMs,
			row.fixedMs,
			row.guard,
		];
		for (let c = 0; c < cells.length; c++) {
			const cx = startX + colOffsets[c]!;
			let fg = C.text;
			if (c === 3 || c === 4)
				fg =
					row.highlight === "warn"
						? C.peach
						: C.green;
			if (c === 5 && row.fixedMs.includes("†")) fg = C.red;
			if (c === 6)
				fg =
					row.guard === "Não"
						? C.green
						: row.highlight === "danger"
							? C.red
							: C.peach;
			drawTextSafe(
				buf,
				cells[c]!,
				cx,
				ry,
				fg,
				rowBg,
				22,
				c === 0 || c === 6 ? 1 : 0,
			);
		}
	}

	// Bottom 3 compact cards with live animated mini-visualizations!
	const botY = stackY + tableH + 2;
	const cardW = Math.floor((contentW - 4) / 3);
	const pulse = 0.5 + 0.5 * Math.sin(time * 2.5);

	// Card 1: Paradoxo da Hibridização (animated Time vs Comparisons bars)
	const c1x = startX;
	drawRoundedBox(
		buf,
		c1x,
		botY,
		cardW,
		botH,
		C.green,
		C.mantle,
		"Paradoxo da Hibridização",
		C.green,
	);
	drawTextSafe(
		buf,
		"−35,5% tempo  (mesmo +11,8% cmp)",
		c1x + 2,
		botY + 2,
		C.green,
		C.mantle,
		cardW - 4,
		1,
	);
	const bw1 = Math.max(10, cardW - 22);
	drawTextSafe(
		buf,
		"Trad 3,10ms",
		c1x + 2,
		botY + 4,
		C.subtext0,
		C.mantle,
		12,
	);
	drawFractionalBar(
		buf,
		c1x + 15,
		botY + 4,
		bw1,
		1.0 * t,
		C.peach,
		C.surface0,
	);
	drawTextSafe(
		buf,
		"Híb  2,00ms",
		c1x + 2,
		botY + 5,
		C.green,
		C.mantle,
		12,
		1,
	);
	drawFractionalBar(
		buf,
		c1x + 15,
		botY + 5,
		bw1,
		(2.0 / 3.1) * t,
		C.green,
		C.surface0,
	);
	drawTextSafe(
		buf,
		"Cmp  +11,8%",
		c1x + 2,
		botY + 7,
		C.yellow,
		C.mantle,
		12,
	);
	drawFractionalBar(
		buf,
		c1x + 15,
		botY + 7,
		bw1,
		0.88 * t,
		C.yellow,
		C.surface0,
	);
	// Animated L1d sequential scan sweep
	if (botH >= 11) {
		const sweepW = cardW - 14;
		const pos = Math.floor(time * 14) % Math.max(1, sweepW);
		drawTextSafe(
			buf,
			"L1d hit:",
			c1x + 2,
			botY + 9,
			C.teal,
			C.mantle,
			9,
		);
		for (let k = 0; k < sweepW; k++) {
			const near = Math.abs(k - pos) <= 1;
			buf.setCell(
				c1x + 11 + k,
				botY + 9,
				near ? "█" : "▒",
				near ? C.green : C.surface2,
				C.mantle,
				0,
			);
		}
	}

	// Card 2: Colapso do Pivô Fixo (208x visual scale shock)
	const c2x = startX + cardW + 2;
	drawRoundedBox(
		buf,
		c2x,
		botY,
		cardW,
		botH,
		C.red,
		C.mantle,
		"Colapso do Pivô Fixo",
		C.red,
	);
	drawTextSafe(
		buf,
		"208× mais lento (Ord. 30k)",
		c2x + 2,
		botY + 2,
		C.red,
		C.mantle,
		cardW - 4,
		1,
	);
	const bw2 = Math.max(10, cardW - 22);
	drawTextSafe(
		buf,
		"Med3 0,17ms",
		c2x + 2,
		botY + 4,
		C.green,
		C.mantle,
		12,
		1,
	);
	drawFractionalBar(
		buf,
		c2x + 15,
		botY + 4,
		bw2,
		0.03 * t,
		C.green,
		C.surface0,
	);
	drawTextSafe(
		buf,
		"Fixo 53,3ms",
		c2x + 2,
		botY + 5,
		C.red,
		C.mantle,
		12,
		1,
	);
	drawFractionalBar(
		buf,
		c2x + 15,
		botY + 5,
		bw2,
		1.0 * t,
		rgbToRgba(lerpRgb(RGB.red, RGB.yellow, pulse * 0.3)),
		C.surface0,
	);
	drawTextSafe(
		buf,
		"100k: 184,7 ms vs 1,11 ms (167×)",
		c2x + 2,
		botY + 7,
		C.subtext1,
		C.mantle,
		cardW - 4,
	);
	if (botH >= 11) {
		drawTextSafe(
			buf,
			"−99,64% operações com Med3/centro",
			c2x + 2,
			botY + 9,
			C.yellow,
			C.mantle,
			cardW - 4,
			1,
		);
	}

	// Card 3: Salvaguarda & Aderência Teórica (animated depth gauge -> Heapsort shield!)
	const c3x = startX + (cardW + 2) * 2;
	const c3w = contentW - (cardW + 2) * 2;
	drawRoundedBox(
		buf,
		c3x,
		botY,
		c3w,
		botH,
		C.mauve,
		C.mantle,
		"Salvaguarda & Teoria",
		C.mauve,
	);
	drawTextSafe(
		buf,
		"26 ativações †  ·  Δ teórico 0,3%",
		c3x + 2,
		botY + 2,
		C.mauve,
		C.mantle,
		c3w - 4,
		1,
	);
	const gaugePhase = (time * 0.45) % 1;
	const tripped = gaugePhase > 0.72;
	const bw3 = Math.max(10, c3w - 22);
	drawTextSafe(
		buf,
		"Profund. d:",
		c3x + 2,
		botY + 4,
		C.subtext1,
		C.mantle,
		12,
	);
	drawFractionalBar(
		buf,
		c3x + 15,
		botY + 4,
		bw3,
		Math.min(1, gaugePhase * 1.35),
		tripped ? C.red : C.sky,
		C.surface0,
	);
	drawTextSafe(
		buf,
		tripped
			? "⚡ d ≥ 4096 → HEAPSORT O(n log n)!"
			: "   d < 4096 (recursão nominal)",
		c3x + 2,
		botY + 6,
		tripped ? C.yellow : C.subtext0,
		C.mantle,
		c3w - 4,
		tripped ? 1 : 0,
	);
	drawTextSafe(
		buf,
		"Med3 50k: 1,079M vs 1,082M (2n ln n)",
		c3x + 2,
		botY + 8,
		C.teal,
		C.mantle,
		c3w - 4,
	);
	if (botH >= 11) {
		drawTextSafe(
			buf,
			"473 / 473 configs = 100% sorted_ok",
			c3x + 2,
			botY + 9,
			C.green,
			C.mantle,
			c3w - 4,
			1,
		);
	}
	return null;
}

// ============================================================================
// SLIDE 11 — RESULTADOS II: EXTENSÕES, ADVERSÁRIOS & PARALELISMO
// ============================================================================
function renderResultsPart2(ctx: SlideContext): string | null {
	const { buf, w, h, beatTime, step, mouse, time } = ctx;
	const accent = RGB.teal;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 0.85, true);
	const topY = drawSlideHeader(
		ctx,
		"Seção 5.2 · Resultados II",
		step === 0
			? "Adversário de McIlroy, Chaves Repetidas & Organ Pipe"
			: "Pilha Explícita & Paralelismo C23 (<threads.h>)",
		accent,
		step === 0
			? "Resiliência & 3-Way/PDQ (1/2)"
			: "Iterativo & Multi-Core (2/2)",
	);

	const t = easeOutCubic(clamp(beatTime * 1.4, 0, 1));
	const bodyH = h - topY - 3;

	if (step === 0) {
		// Top Card: McIlroy Killer Log-Scale Speedup (399x!)
		const topH = Math.floor(bodyH * 0.54);
		drawRoundedBox(
			buf,
			2,
			topY + 1,
			w - 4,
			topH,
			C.red,
			C.mantle,
			"Adversário de McIlroy (N = 50.000 · sem teto de profundidade) — Escala Logarítmica",
			C.red,
			true,
		);

		const killerBars = [
			{
				name: "hoare_med3 (cauda)",
				ms: 286.12,
				cmp: "625,1M cmp · 38,1M L1d",
				tag: "Colapso n²/4",
				col: RGB.red,
			},
			{
				name: "hoare_iter (heap)",
				ms: 285.08,
				cmp: "625,1M cmp",
				tag: "Colapso n²/4",
				col: RGB.maroon,
			},
			{
				name: "ninther_hybrid",
				ms: 0.9251,
				cmp: "777,2k cmp",
				tag: "309× mais rápido!",
				col: RGB.yellow,
			},
			{
				name: "pdq_sort",
				ms: 0.7166,
				cmp: "769,5k cmp · 14,2k L1d",
				tag: "399× mais rápido!",
				col: RGB.green,
			},
		];
		const logMax = Math.log10(350);
		const logMin = Math.log10(0.3);
		const barW = Math.max(20, w - 76);
		const rStep = Math.max(
			2,
			Math.floor((topH - 3) / killerBars.length),
		);

		for (let i = 0; i < killerBars.length; i++) {
			const kb = killerBars[i]!;
			const ry = topY + 3 + i * rStep;
			if (ry >= topY + topH) break;
			const ratio =
				clamp(
					(Math.log10(kb.ms) - logMin) /
						(logMax - logMin),
					0.04,
					1,
				) * t;
			drawTextSafe(
				buf,
				kb.name,
				4,
				ry,
				rgbToRgba(kb.col),
				C.mantle,
				20,
				1,
			);
			drawFractionalBar(
				buf,
				25,
				ry,
				barW,
				ratio,
				rgbToRgba(kb.col),
				C.surface0,
				C.surface1,
			);
			drawTextSafe(
				buf,
				`${kb.ms.toFixed(2).replace(".", ",")} ms  │  ${kb.tag}`,
				26 + barW,
				ry,
				rgbToRgba(kb.col),
				C.mantle,
				46,
				1,
			);
			if (rStep >= 3) {
				drawTextSafe(
					buf,
					kb.cmp,
					25,
					ry + 1,
					C.subtext0,
					C.mantle,
					barW + 20,
				);
			}
		}

		// Bottom Twin Cards: Chaves Repetidas (k=5) + Organ Pipe
		const botY = topY + topH + 2;
		const botH = h - botY - 2;
		const halfW = Math.floor((w - 6) / 2);

		drawRoundedBox(
			buf,
			2,
			botY,
			halfW,
			botH,
			C.yellow,
			C.mantle,
			"Chaves Repetidas (N = 50k · k = 5 chaves)",
			C.yellow,
		);
		const repBars = [
			{
				name: "hoare_med3",
				ms: 0.7059,
				extra: "600k cmp (base)",
				col: RGB.peach,
			},
			{
				name: "pdq_sort",
				ms: 0.3551,
				extra: "188k cmp (3,19× ↓ · 1,99× ↑)",
				col: RGB.green,
			},
			{
				name: "three_way",
				ms: 0.3471,
				extra: "200k cmp (3,00× ↓ · 2,03× ↑)",
				col: RGB.yellow,
			},
		];
		for (let i = 0; i < repBars.length; i++) {
			const rb = repBars[i]!;
			const ry = botY + 2 + i * 2;
			if (ry >= botY + botH - 1) break;
			drawTextSafe(
				buf,
				rb.name,
				4,
				ry,
				rgbToRgba(rb.col),
				C.mantle,
				12,
				1,
			);
			drawFractionalBar(
				buf,
				17,
				ry,
				Math.max(10, halfW - 46),
				(rb.ms / 0.75) * t,
				rgbToRgba(rb.col),
				C.surface0,
			);
			drawTextSafe(
				buf,
				`${rb.ms.toFixed(3).replace(".", ",")} ms`,
				halfW - 26,
				ry,
				rgbToRgba(rb.col),
				C.mantle,
				12,
				1,
			);
			if (ry + 1 < botY + botH - 1) {
				drawTextSafe(
					buf,
					rb.extra,
					17,
					ry + 1,
					C.subtext0,
					C.mantle,
					halfW - 20,
				);
			}
		}

		drawRoundedBox(
			buf,
			4 + halfW,
			botY,
			w - 6 - halfW,
			botH,
			C.sky,
			C.mantle,
			"Tubo de Órgão (Organ Pipe · N = 50k)",
			C.sky,
		);
		const orgBars = [
			{
				name: "three_way",
				ms: 3.5414,
				extra: "4,44M cmp (trocas extras)",
				col: RGB.red,
			},
			{
				name: "hoare_med3",
				ms: 1.7422,
				extra: "2,70M cmp · 73,5k L1d",
				col: RGB.peach,
			},
			{
				name: "pdq_sort",
				ms: 1.1213,
				extra: "860k cmp · 15,3k L1d",
				col: RGB.green,
			},
			{
				name: "ninther",
				ms: 1.0429,
				extra: "848k cmp · 13,3k L1d (>3× ↓)",
				col: RGB.sky,
			},
		];
		const ow = w - 6 - halfW;
		for (let i = 0; i < orgBars.length; i++) {
			const ob = orgBars[i]!;
			const ry = botY + 2 + i * 2;
			if (ry >= botY + botH - 1) break;
			drawTextSafe(
				buf,
				ob.name,
				6 + halfW,
				ry,
				rgbToRgba(ob.col),
				C.mantle,
				11,
				1,
			);
			drawFractionalBar(
				buf,
				18 + halfW,
				ry,
				Math.max(8, ow - 44),
				(ob.ms / 3.7) * t,
				rgbToRgba(ob.col),
				C.surface0,
			);
			drawTextSafe(
				buf,
				`${ob.ms.toFixed(2).replace(".", ",")} ms`,
				4 + halfW + ow - 23,
				ry,
				rgbToRgba(ob.col),
				C.mantle,
				12,
				1,
			);
			if (ry + 1 < botY + botH - 1) {
				drawTextSafe(
					buf,
					ob.extra,
					18 + halfW,
					ry + 1,
					C.subtext0,
					C.mantle,
					ow - 20,
				);
			}
		}
		return null;
	}

	// Step 1: Iterative vs Tail-Call parity + Parallel Thread Pool Scaling (4t vs 6t)
	const leftW = Math.floor((w - 6) * 0.36);
	const rightW = w - 6 - leftW - 2;

	drawRoundedBox(
		buf,
		2,
		topY + 1,
		leftW,
		bodyH,
		C.mauve,
		C.mantle,
		"Cauda vs Pilha Explícita (Heap)",
		C.mauve,
	);
	drawTextSafe(
		buf,
		"Equivalência Matemática Exata (50k):",
		4,
		topY + 3,
		C.text,
		C.mantle,
		leftW - 4,
		1,
	);
	drawTextSafe(
		buf,
		"Comparações : 1.088.018  ===  1.088.018",
		4,
		topY + 5,
		C.green,
		C.mantle,
		leftW - 4,
		1,
	);
	drawTextSafe(
		buf,
		"Trocas      :   538.715  ===    538.715",
		4,
		topY + 6,
		C.green,
		C.mantle,
		leftW - 4,
		1,
	);
	drawTextSafe(
		buf,
		"hoare_med3  : 2,0333 ms (cauda)",
		4,
		topY + 9,
		C.sky,
		C.mantle,
		leftW - 4,
	);
	drawTextSafe(
		buf,
		"hoare_iter  : 2,0496 ms (pilha heap)",
		4,
		topY + 10,
		C.lavender,
		C.mantle,
		leftW - 4,
	);
	drawBadge(
		buf,
		"Δ temporal = apenas 0,8%",
		4,
		topY + 12,
		C.crust,
		C.mauve,
		1,
	);
	drawTextSafe(
		buf,
		"Compilador Clang -O3 elimina o",
		4,
		topY + 15,
		C.subtext0,
		C.mantle,
		leftW - 4,
	);
	drawTextSafe(
		buf,
		"overhead de chamada na recursão",
		4,
		topY + 16,
		C.subtext0,
		C.mantle,
		leftW - 4,
	);
	drawTextSafe(
		buf,
		"de cauda — escolha é arquitetural.",
		4,
		topY + 17,
		C.subtext0,
		C.mantle,
		leftW - 4,
	);

	// Parallel speedup chart
	const rx = 4 + leftW;
	drawRoundedBox(
		buf,
		rx,
		topY + 1,
		rightW,
		bodyH,
		C.sapphire,
		C.mantle,
		"Escalabilidade Paralela · C23 <threads.h> + sched_setaffinity (Ryzen 5 5600X · 6 cores)",
		C.sapphire,
		true,
	);

	const parScales = [
		{
			label: "50k (aleat.)",
			s4: 2.97,
			e4: "74,3%",
			s6: 2.79,
			note: "overhead de fila",
		},
		{
			label: "50k (part.80%)",
			s4: 3.0,
			e4: "75,0%",
			s6: 2.85,
			note: "0,79 → 0,26 ms",
		},
		{
			label: "100k (aleat.)",
			s4: 3.11,
			e4: "77,8%",
			s6: 3.29,
			note: "4,32 → 1,31 ms",
		},
		{
			label: "10M (aleat.)",
			s4: 3.65,
			e4: "91,4% ★",
			s6: 3.57,
			note: "pico de eficiência!",
		},
		{
			label: "100M (aleat.)",
			s4: 3.53,
			e4: "88,3%",
			s6: 3.5,
			note: "saturação banda DRAM",
		},
	];
	const pbW = Math.max(18, rightW - 44);
	const rowH = Math.max(3, Math.floor((bodyH - 5) / parScales.length));

	for (let i = 0; i < parScales.length; i++) {
		const ps = parScales[i]!;
		const ry = topY + 3 + i * rowH;
		if (ry + 1 >= topY + bodyH) break;
		drawTextSafe(
			buf,
			ps.label,
			rx + 2,
			ry,
			C.text,
			C.mantle,
			16,
			1,
		);
		// 4 threads bar
		drawFractionalBar(
			buf,
			rx + 19,
			ry,
			pbW,
			(ps.s4 / 4.2) * t,
			C.green,
			C.surface0,
		);
		drawTextSafe(
			buf,
			` 4t: ${ps.s4.toFixed(2).replace(".", ",")}× (${ps.e4})`,
			rx + 19 + pbW,
			ry,
			C.green,
			C.mantle,
			22,
			1,
		);
		// 6 threads bar
		drawFractionalBar(
			buf,
			rx + 19,
			ry + 1,
			pbW,
			(ps.s6 / 4.2) * t,
			C.sky,
			C.surface0,
		);
		drawTextSafe(
			buf,
			` 6t: ${ps.s6.toFixed(2).replace(".", ",")}× · ${ps.note}`,
			rx + 19 + pbW,
			ry + 1,
			C.subtext0,
			C.mantle,
			24,
		);
	}
	drawTextSafe(
		buf,
		"★ 4 threads supera 6 threads em N ≥ 10⁷: saturação de largura de banda de memória + contenção na fila!",
		rx + 2,
		topY + bodyH - 1,
		C.yellow,
		C.mantle,
		rightW - 4,
		1,
	);
	return null;
}

// ============================================================================
// SLIDE 12 — RESULTADOS III: PMU, APÊNDICE A (JIT) & APÊNDICE B (ASSEMBLY)
// ============================================================================
function renderResultsJitAndAsm(ctx: SlideContext): string | null {
	const { buf, w, h, time, beatTime, step, mouse } = ctx;
	const accent = RGB.pink;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 0.85, true);
	const topY = drawSlideHeader(
		ctx,
		"Sec. 5.2.4 · Apêndices A & B",
		step === 0
			? "Telemetria PMU & Compilação Dinâmica JIT (Apêndice A)"
			: step === 1
				? "Apêndice B · Assembly x86-64: Escalar vs pragma unroll(4)"
				: "Apêndice B · Vetorização AVX2 na Base vs Partição Escalar",
		accent,
		step === 0
			? "Apêndice A · PMU & JIT (1/3)"
			: step === 1
				? "Apêndice B · Unroll (2/3)"
				: "Apêndice B · AVX2 (3/3)",
	);

	const t = easeOutCubic(clamp(beatTime * 1.4, 0, 1));
	const bodyH = h - topY - 3;

	if (step === 0) {
		// Top banner: IPC vs Branch-Miss shockwave (Random vs Sorted)
		const topH = 8;
		const halfW = Math.floor((w - 6) / 2);

		drawRoundedBox(
			buf,
			2,
			topY + 1,
			halfW,
			topH,
			C.red,
			C.mantle,
			"Dados Aleatórios (N = 100k) · Entropia Máxima",
			C.red,
		);
		drawTextSafe(
			buf,
			"Falhas de Desvio:",
			4,
			topY + 3,
			C.text,
			C.mantle,
			18,
		);
		drawFractionalBar(
			buf,
			23,
			topY + 3,
			halfW - 36,
			0.2 * 4 * t,
			C.red,
			C.surface0,
		);
		drawTextSafe(
			buf,
			" 13,2–20,0%",
			halfW - 12,
			topY + 3,
			C.red,
			C.mantle,
			12,
			1,
		);

		drawTextSafe(
			buf,
			"IPC (Zen 3)     :",
			4,
			topY + 5,
			C.text,
			C.mantle,
			18,
		);
		drawFractionalBar(
			buf,
			23,
			topY + 5,
			halfW - 36,
			(1.24 / 6.0) * t,
			C.peach,
			C.surface0,
		);
		drawTextSafe(
			buf,
			" 1,14–1,28",
			halfW - 12,
			topY + 5,
			C.peach,
			C.mantle,
			12,
			1,
		);
		drawTextSafe(
			buf,
			"Pipeline travado por descartes especulativos (14–19 cyc)",
			4,
			topY + 7,
			C.subtext0,
			C.mantle,
			halfW - 4,
		);

		drawRoundedBox(
			buf,
			4 + halfW,
			topY + 1,
			w - 6 - halfW,
			topH,
			C.green,
			C.mantle,
			"Vetores Ordenados (N = 100k) · Preditor Converge",
			C.green,
		);
		const rw = w - 6 - halfW;
		drawTextSafe(
			buf,
			"Falhas de Desvio:",
			6 + halfW,
			topY + 3,
			C.text,
			C.mantle,
			18,
		);
		drawFractionalBar(
			buf,
			25 + halfW,
			topY + 3,
			rw - 36,
			0.015 * t,
			C.green,
			C.surface0,
		);
		drawTextSafe(
			buf,
			" 0,13–0,26%",
			4 + halfW + rw - 12,
			topY + 3,
			C.green,
			C.mantle,
			12,
			1,
		);

		drawTextSafe(
			buf,
			"IPC (Zen 3)     :",
			6 + halfW,
			topY + 5,
			C.text,
			C.mantle,
			18,
		);
		drawFractionalBar(
			buf,
			25 + halfW,
			topY + 5,
			rw - 36,
			(5.22 / 6.0) * t,
			C.teal,
			C.surface0,
		);
		drawTextSafe(
			buf,
			" 4,37–5,22!",
			4 + halfW + rw - 12,
			topY + 5,
			C.teal,
			C.mantle,
			12,
			1,
		);
		drawTextSafe(
			buf,
			"Quase o limite teórico de 6 instruções/ciclo do Zen 3!",
			6 + halfW,
			topY + 7,
			C.subtext0,
			C.mantle,
			rw - 4,
		);

		// Bottom: Appendix A JIT Flags & Pragmas table + bars (N = 100k Random)
		const botY = topY + topH + 2;
		const botH = h - botY - 2;
		drawRoundedBox(
			buf,
			2,
			botY,
			w - 4,
			botH,
			C.pink,
			C.mantle,
			"Apêndice A · Tabela 3 (N = 100.000 Aleatório · M = 16) — Por que flags JIT mudam tão pouco?",
			C.pink,
			true,
		);

		const barW = Math.max(16, Math.min(34, w - 102));
		const rowStep = Math.max(
			1,
			Math.floor((botH - 4) / JIT_APPENDIX_100K.length),
		);
		for (let i = 0; i < JIT_APPENDIX_100K.length; i++) {
			const row = JIT_APPENDIX_100K[i]!;
			const ry = botY + 2 + i * rowStep;
			if (ry >= botY + botH - 2) break;
			const isBad = row.variant.includes("unroll(4)");
			const isBest = row.variant.includes("-O3");
			const fg = isBad ? C.red : isBest ? C.green : C.sky;

			drawTextSafe(
				buf,
				row.variant.padEnd(18),
				4,
				ry,
				fg,
				C.mantle,
				19,
				isBad || isBest ? 1 : 0,
			);
			drawFractionalBar(
				buf,
				24,
				ry,
				barW,
				(row.randMs / 5.5) * t,
				fg,
				C.surface0,
			);
			const stats = ` ${row.randMs.toFixed(4).replace(".", ",")} ms │ ${row.randInstM.toFixed(2).replace(".", ",")}M inst │ IPC ${row.randIpc.toFixed(2).replace(".", ",")} │ Br ${row.randBrPct.toFixed(1).replace(".", ",")}% │ ${row.note}`;
			drawTextSafe(
				buf,
				stats,
				25 + barW,
				ry,
				isBad ? C.red : C.text,
				C.mantle,
				w - 28 - barW,
				isBad ? 1 : 0,
			);
		}
		drawTextSafe(
			buf,
			"Conclusão Apêndice A: de -O1 a -O3 variação de apenas 7,4%; unroll(4) PIORA +12,8% (+25% insts); no_vec Δ < 2%!",
			4,
			botY + botH - 2,
			C.yellow,
			C.mantle,
			w - 8,
			1,
		);
		return null;
	}

	if (step === 1) {
		// Appendix B.1 — Compact centered Intel x86-64 Assembly + Split Animated Unroll Diagnostic!
		const contentW = Math.min(w - 4, 148);
		const startX = Math.floor((w - contentW) / 2);
		const halfW = Math.floor((contentW - 2) / 2);
		const codeH = Math.min(15, bodyH - 13);
		const botH = Math.min(13, Math.max(10, bodyH - codeH - 2));
		const totalH = codeH + 2 + botH;
		const stackY =
			topY + Math.max(1, Math.floor((bodyH - totalH) / 2));

		drawAsmCodeBox(
			buf,
			startX,
			stackY,
			halfW,
			codeH,
			"Fig. 3 · Hoare Escalar (-O3 -march=native)",
			RGB.green,
			ASM_SCALAR_LINES,
			t,
		);
		drawAsmCodeBox(
			buf,
			startX + halfW + 2,
			stackY,
			contentW - halfW - 2,
			codeH,
			"Fig. 4 · Hoare Desenrolado 4× (pragma unroll(4))",
			RGB.red,
			ASM_UNROLL4_LINES,
			t,
		);

		const botY = stackY + codeH + 2;
		const diagLeftW = Math.floor((contentW - 2) * 0.56);
		const diagRightW = contentW - diagLeftW - 2;

		// Left bottom card: Compact Instruction & Branch Inflation Bars
		drawRoundedBox(
			buf,
			startX,
			botY,
			diagLeftW,
			botH,
			C.yellow,
			C.mantle,
			"Impacto no Módulo (Apêndice B.1)",
			C.yellow,
		);
		drawTextSafe(
			buf,
			"✓ cmove sem salto: 1.368 (-O3) vs 896 (-O2)",
			startX + 2,
			botY + 2,
			C.green,
			C.mantle,
			diagLeftW - 4,
			1,
		);
		const barW = Math.max(12, diagLeftW - 44);
		drawTextSafe(
			buf,
			"Inst no_unroll:",
			startX + 2,
			botY + 4,
			C.sky,
			C.mantle,
			16,
		);
		drawFractionalBar(
			buf,
			startX + 18,
			botY + 4,
			barW,
			(24187 / 48000) * t,
			C.sky,
			C.surface0,
		);
		drawTextSafe(
			buf,
			" 24.187",
			startX + 19 + barW,
			botY + 4,
			C.sky,
			C.mantle,
			22,
		);

		drawTextSafe(
			buf,
			"Inst unroll(4):",
			startX + 2,
			botY + 5,
			C.red,
			C.mantle,
			16,
			1,
		);
		drawFractionalBar(
			buf,
			startX + 18,
			botY + 5,
			barW,
			(44917 / 48000) * t,
			C.red,
			C.surface0,
		);
		drawTextSafe(
			buf,
			" 44.917 (+85,7%!)",
			startX + 19 + barW,
			botY + 5,
			C.red,
			C.mantle,
			22,
			1,
		);

		drawTextSafe(
			buf,
			"Saltos no_unr :",
			startX + 2,
			botY + 7,
			C.teal,
			C.mantle,
			16,
		);
		drawFractionalBar(
			buf,
			startX + 18,
			botY + 7,
			barW,
			(3311 / 7200) * t,
			C.teal,
			C.surface0,
		);
		drawTextSafe(
			buf,
			"  3.311",
			startX + 19 + barW,
			botY + 7,
			C.teal,
			C.mantle,
			22,
		);

		drawTextSafe(
			buf,
			"Saltos unroll :",
			startX + 2,
			botY + 8,
			C.peach,
			C.mantle,
			16,
			1,
		);
		drawFractionalBar(
			buf,
			startX + 18,
			botY + 8,
			barW,
			(6749 / 7200) * t,
			C.peach,
			C.surface0,
		);
		drawTextSafe(
			buf,
			"  6.749 (+103,8%!)",
			startX + 19 + barW,
			botY + 8,
			C.peach,
			C.mantle,
			22,
			1,
		);

		if (botH >= 12) {
			drawTextSafe(
				buf,
				"Resultado em 100k aleatório: +12,8% MAIS LENTO!",
				startX + 2,
				botY + 10,
				C.red,
				C.mantle,
				diagLeftW - 4,
				1,
			);
		}

		// Right bottom card: Live Animated Early-Exit Simulation of Hoare 4x Unroll!
		const drx = startX + diagLeftW + 2;
		drawRoundedBox(
			buf,
			drx,
			botY,
			diagRightW,
			botH,
			C.red,
			C.mantle,
			"Simulação ao Vivo · Saída Antecipada (4×)",
			C.red,
		);
		const exitSlot = Math.floor(time * 1.4) % 3; // stops early at replica 1, 2, or 3!
		const stepSlot = Math.floor(time * 5.6) % 4;
		const slotW = Math.max(9, Math.floor((diagRightW - 8) / 4));
		drawTextSafe(
			buf,
			"Hoare para em poucas iterações → desperdiça réplicas:",
			drx + 2,
			botY + 2,
			C.subtext1,
			C.mantle,
			diagRightW - 4,
		);
		for (let s = 0; s < 4; s++) {
			const sx = drx + 2 + s * (slotW + 1);
			const isExit = s === exitSlot;
			const isUnused = s > exitSlot;
			const isActive = s === Math.min(stepSlot, exitSlot);
			const bc = isExit
				? C.red
				: isUnused
					? C.surface1
					: isActive
						? C.yellow
						: C.green;
			drawRoundedBox(
				buf,
				sx,
				botY + 4,
				slotW,
				4,
				bc,
				C.base,
			);
			drawCenteredText(
				buf,
				`arr[k+${s + 1}]`,
				sx + slotW / 2,
				botY + 5,
				bc,
				C.base,
				slotW - 2,
				isExit ? 1 : 0,
			);
			drawCenteredText(
				buf,
				isExit
					? "✗ EXIT"
					: isUnused
						? "morto"
						: "✓ ok",
				sx + slotW / 2,
				botY + 6,
				isExit
					? C.red
					: isUnused
						? C.overlay0
						: C.green,
				C.base,
				slotW - 2,
				isExit ? 1 : 0,
			);
		}
		const exitLabel = `.LBB4_${322 + exitSlot}`;
		drawTextSafe(
			buf,
			`⚡ jne ${exitLabel} sai na ${exitSlot + 1}ª réplica → infla I-cache!`,
			drx + 2,
			botY + 9,
			C.yellow,
			C.mantle,
			diagRightW - 4,
			1,
		);
		return null;
	}

	// Step 2: Appendix B.2 — Compact centered AVX2 vs Scalar + Animated YMM Register Visualizer!
	const contentW = Math.min(w - 4, 148);
	const startX = Math.floor((w - contentW) / 2);
	const halfW = Math.floor((contentW - 2) / 2);
	const codeH = Math.min(15, bodyH - 13);
	const botH = Math.min(13, Math.max(10, bodyH - codeH - 2));
	const totalH = codeH + 2 + botH;
	const stackY = topY + Math.max(1, Math.floor((bodyH - totalH) / 2));

	drawAsmCodeBox(
		buf,
		startX,
		stackY,
		halfW,
		codeH,
		"Fig. 5 · Inserção Binária Vetorizada (AVX2 · 128 B/iter)",
		RGB.sky,
		ASM_SIMD_AVX2_LINES,
		t,
	);
	drawAsmCodeBox(
		buf,
		startX + halfW + 2,
		stackY,
		contentW - halfW - 2,
		codeH,
		"Fig. 6 · Mesmo Laço sem Vetorização (-fno-vectorize)",
		RGB.peach,
		ASM_NOVEC_LINES,
		t,
	);

	const botY = stackY + codeH + 2;
	const diagLeftW = Math.floor((contentW - 2) * 0.52);
	const diagRightW = contentW - diagLeftW - 2;

	// Left bottom card: SIMD vs Scalar metrics
	drawRoundedBox(
		buf,
		startX,
		botY,
		diagLeftW,
		botH,
		C.teal,
		C.mantle,
		"Por que SIMD pouco altera o Quicksort (Apêndice B.2)",
		C.teal,
	);
	drawTextSafe(
		buf,
		"• Partição Hoare: ponteiros dependentes de dados → 480 avisos!",
		startX + 2,
		botY + 2,
		C.peach,
		C.mantle,
		diagLeftW - 4,
		1,
	);
	drawTextSafe(
		buf,
		"• Apenas deslocamento da inserção binária usa AVX2 (128 B/iter).",
		startX + 2,
		botY + 4,
		C.sky,
		C.mantle,
		diagLeftW - 4,
	);
	const barW = Math.max(12, diagLeftW - 44);
	drawTextSafe(
		buf,
		"Ops AVX2 (-O3):",
		startX + 2,
		botY + 6,
		C.sky,
		C.mantle,
		16,
		1,
	);
	drawFractionalBar(
		buf,
		startX + 18,
		botY + 6,
		barW,
		(173 / 185) * t,
		C.sky,
		C.surface0,
	);
	drawTextSafe(
		buf,
		" 173 YMM (256-bit)",
		startX + 19 + barW,
		botY + 6,
		C.sky,
		C.mantle,
		22,
	);

	drawTextSafe(
		buf,
		"Ops (no_vec)  :",
		startX + 2,
		botY + 8,
		C.peach,
		C.mantle,
		16,
	);
	drawFractionalBar(
		buf,
		startX + 18,
		botY + 8,
		barW,
		(12 / 185) * t,
		C.peach,
		C.surface0,
	);
	drawTextSafe(
		buf,
		"  12 residuais (Δ < 2%)",
		startX + 19 + barW,
		botY + 8,
		C.peach,
		C.mantle,
		24,
	);

	if (botH >= 12) {
		drawTextSafe(
			buf,
			"Gargalo dominante: previsibilidade de desvios na partição!",
			startX + 2,
			botY + 10,
			C.yellow,
			C.mantle,
			diagLeftW - 4,
			1,
		);
	}

	// Right bottom card: Live Animated YMM0..3 (32 ints / 128 B) vs Scalar (1 int / 4 B) Shift!
	const drx = startX + diagLeftW + 2;
	drawRoundedBox(
		buf,
		drx,
		botY,
		diagRightW,
		botH,
		C.sky,
		C.mantle,
		"Largura de Transferência · AVX2 vs Escalar",
		C.sky,
	);
	const shiftStep = Math.floor(time * 5) % 8;
	drawTextSafe(
		buf,
		"AVX2 (4× ymm · 32 ints = 128 B / iter):",
		drx + 2,
		botY + 2,
		C.sky,
		C.mantle,
		diagRightW - 4,
		1,
	);
	const ymmColors = [RGB.sky, RGB.blue, RGB.teal, RGB.green];
	const laneW = Math.max(8, Math.floor((diagRightW - 10) / 4));
	for (let yIdx = 0; yIdx < 4; yIdx++) {
		const lx = drx + 2 + yIdx * (laneW + 1);
		const lit = yIdx === shiftStep % 4;
		const fg = rgbToRgba(
			lerpRgb(ymmColors[yIdx]!, RGB.white, lit ? 0.35 : 0),
		);
		drawTextSafe(
			buf,
			`[ymm${yIdx}:8×i32]`,
			lx,
			botY + 4,
			fg,
			C.base,
			laneW,
			lit ? 1 : 0,
		);
		drawFractionalBar(
			buf,
			lx,
			botY + 5,
			laneW,
			lit ? 1 : 0.72,
			fg,
			C.surface0,
		);
	}
	drawTextSafe(
		buf,
		"Escalar no_vec (1× mov · 1 int = 4 B / iter):",
		drx + 2,
		botY + 7,
		C.peach,
		C.mantle,
		diagRightW - 4,
		1,
	);
	const scalarTrackW = diagRightW - 6;
	const scPos = Math.floor(time * 10) % Math.max(1, scalarTrackW - 4);
	for (let i = 0; i < scalarTrackW; i++) {
		const isHead = i >= scPos && i < scPos + 3;
		buf.setCell(
			drx + 2 + i,
			botY + 9,
			isHead ? "█" : "·",
			isHead ? C.peach : C.surface2,
			C.base,
			0,
		);
	}
	if (botH >= 12) {
		drawTextSafe(
			buf,
			"32× mais banda na base, mas < 2% no total (partição escalar domina)",
			drx + 2,
			botY + 10,
			C.subtext0,
			C.mantle,
			diagRightW - 4,
		);
	}
	return null;
}

// ============================================================================
// SLIDE 13 — CONCLUSÃO (SEÇÃO 6)
// ============================================================================
function renderConclusion(ctx: SlideContext): string | null {
	const { buf, w, h, time, slideTime, mouse } = ctx;
	const accent = RGB.lavender;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 1.05, true);
	const topY = drawSlideHeader(
		ctx,
		"Seção 6 · Conclusão",
		"Síntese Científica & Microarquitetural",
		accent,
		"473 configurações · 100% integridade",
	);

	const t = easeOutCubic(clamp(slideTime * 1.2, 0, 1));
	const availH = h - topY - 2;
	const contentW = Math.min(w - 6, 138);
	const startX = Math.floor((w - contentW) / 2);
	const halfW = Math.floor((contentW - 2) / 2);
	const cardH = Math.min(11, Math.max(9, Math.floor((availH - 7) / 2)));
	const totalH = cardH * 2 + 1 + 2 + 3; // 2 rows + gap + banner gap + banner
	const stackY = topY + Math.max(1, Math.floor((availH - totalH) / 2));

	const takeaways = [
		{
			num: "01",
			title: "Metodologia em Duas Passagens",
			big: "Zero Efeito Observador",
			lines: [
				"Passada limpa (PMU + ns) separada da passada contada",
				"Cache frio 2×LLC (64 MiB) + afinidade estática de núcleos",
				"473 / 473 configs auditadas com 100% de acerto (hash 64b)",
			],
			col: RGB.blue,
		},
		{
			num: "02",
			title: "Corte Ótimo Empírico (M* = 50)",
			big: "−23,5% a −35,5% no Tempo",
			lines: [
				"Platô estável [30..64] validado com IC 95% (R = 30)",
				"Localidade L1d da inserção vence +11,8% comparações",
				"Aderência à teoria 2 n ln n com apenas 0,3% de desvio",
			],
			col: RGB.green,
		},
		{
			num: "03",
			title: "Resiliência em Produção",
			big: "Até 399× sob Ataque",
			lines: [
				"Pivô fixo (208×) e Med3 caem sob adversários determinísticos",
				"3-Way / PDQSort atingem O(n) em chaves duplicadas (2,03×)",
				"Ninther + PDQSort + Introsort garantem O(n log n) robusto",
			],
			col: RGB.yellow,
		},
		{
			num: "04",
			title: "Silício Governa o Desempenho",
			big: "Branch-Miss > Flags JIT",
			lines: [
				"Entropia de desvios limita IPC em ~1,2 (vs ~5,2 ordenado)",
				"unroll(4) piora +12,8% (+85,7% código, +103,8% saltos)",
				"Paralelismo C23 atinge 3,65× (91,4% ef.) antes da banda DRAM",
			],
			col: RGB.pink,
		},
	];

	for (let i = 0; i < takeaways.length; i++) {
		const tk = takeaways[i]!;
		const colIdx = i % 2;
		const rowIdx = Math.floor(i / 2);
		const x = startX + colIdx * (halfW + 2);
		const y = stackY + rowIdx * (cardH + 1);
		const cx = x + halfW / 2;
		const pulse = 0.5 + 0.5 * Math.sin(time * 2.2 + i * 1.4);
		const isHover =
			mouse.active &&
			mouse.x >= x &&
			mouse.x < x + halfW &&
			mouse.y >= y &&
			mouse.y < y + cardH;
		const bc = rgbToRgba(
			lerpRgb(
				tk.col,
				RGB.white,
				isHover ? 0.55 : pulse * 0.22,
			),
		);

		drawRoundedBox(
			buf,
			x,
			y,
			halfW,
			cardH,
			bc,
			C.mantle,
			`${tk.num} · ${tk.title}`,
			bc,
			isHover,
		);

		if (t > i * 0.14) {
			drawCenteredText(
				buf,
				tk.big,
				cx,
				y + 2,
				rgbToRgba(tk.col),
				C.mantle,
				halfW - 4,
				1,
			);
			for (let li = 0; li < tk.lines.length; li++) {
				const ly = y + 4 + li;
				if (ly >= y + cardH - 2) break;
				drawCenteredText(
					buf,
					tk.lines[li]!,
					cx,
					ly,
					C.text,
					C.mantle,
					halfW - 4,
				);
			}

			// Bespoke live mini-animation at the bottom of each conclusion card!
			const animY = y + cardH - 2;
			if (animY > y + 5) {
				if (i === 0) {
					const pass1 =
						Math.floor(time * 1.4) % 2 ===
						0;
					const tag = pass1
						? "▸ [Passada 1: PMU + ns]   ⇄   [Passada 2: ops]   ✓ 473/473"
						: "  [Passada 1: PMU + ns]   ⇄ ▸ [Passada 2: ops]   ✓ 473/473";
					drawCenteredText(
						buf,
						tag,
						cx,
						animY,
						pass1 ? C.sky : C.green,
						C.mantle,
						halfW - 4,
						1,
					);
				} else if (i === 1) {
					const curve = [
						"█",
						"▇",
						"▆",
						"▅",
						"▄",
						"▃",
						"▂",
						"▁",
						"▁",
						"★",
						"▁",
					];
					const scan =
						Math.floor(time * 5) %
						curve.length;
					const startCurveX = Math.round(
						cx - 18,
					);
					drawTextSafe(
						buf,
						"M=0 ",
						startCurveX,
						animY,
						C.red,
						C.mantle,
						4,
					);
					for (
						let k = 0;
						k < curve.length;
						k++
					) {
						const ch = curve[k]!;
						const fg =
							k === 9
								? C.yellow
								: k === scan
									? C.white
									: k >=
										  7
										? C.green
										: C.sky;
						buf.setCell(
							startCurveX +
								4 +
								k * 2,
							animY,
							ch,
							fg,
							C.mantle,
							k === 9 ? 1 : 0,
						);
					}
					drawTextSafe(
						buf,
						" M*=50",
						startCurveX +
							4 +
							curve.length * 2,
						animY,
						C.green,
						C.mantle,
						7,
						1,
					);
				} else if (i === 2) {
					const bw = Math.min(26, halfW - 34);
					const bx = Math.round(
						cx - (bw + 24) / 2,
					);
					drawTextSafe(
						buf,
						"McIlroy ",
						bx,
						animY,
						C.red,
						C.mantle,
						8,
						1,
					);
					drawFractionalBar(
						buf,
						bx + 8,
						animY,
						bw,
						0.95 * t,
						C.red,
						C.surface0,
					);
					drawTextSafe(
						buf,
						"  PDQ 399× ⚡",
						bx + 8 + bw,
						animY,
						C.green,
						C.mantle,
						14,
						1,
					);
				} else {
					const hiIpc = Math.sin(time * 1.8) > 0;
					const bw = Math.min(24, halfW - 34);
					const bx = Math.round(
						cx - (bw + 28) / 2,
					);
					drawTextSafe(
						buf,
						hiIpc
							? "Ord. IPC 5,2 "
							: "Aleat IPC 1,2",
						bx,
						animY,
						hiIpc ? C.green : C.peach,
						C.mantle,
						13,
						1,
					);
					drawFractionalBar(
						buf,
						bx + 14,
						animY,
						bw,
						hiIpc ? 0.87 : 0.21,
						hiIpc ? C.teal : C.red,
						C.surface0,
					);
					drawTextSafe(
						buf,
						" / 6,0",
						bx + 14 + bw,
						animY,
						C.subtext0,
						C.mantle,
						7,
					);
				}
			}
		}
	}

	// Bottom luminous synthesis banner (aligned to contentW!)
	const synY = stackY + cardH * 2 + 2;
	const synBorder = rgbToRgba(
		lerpRgb(
			RGB.lavender,
			RGB.sky,
			0.5 + 0.5 * Math.sin(time * 2.4),
		),
	);
	drawRoundedBox(
		buf,
		startX,
		synY,
		contentW,
		3,
		synBorder,
		C.base,
		undefined,
		undefined,
		true,
	);
	drawCenteredText(
		buf,
		"✦  Algoritmos adaptativos + consciência da microarquitetura superam micro-otimizações cegas de compilador  ✦",
		w / 2,
		synY + 1,
		C.lavender,
		C.base,
		contentW - 6,
		1,
	);
	return null;
}

// ============================================================================
// SLIDE 14 — ENCERRAMENTO, QR CODE GITHUB, TECNOLOGIAS & GOOGLE CLOUD
// ============================================================================
function renderClosingSlide(ctx: SlideContext): string | null {
	const { buf, w, h, time, mouse, qr, logos } = ctx;
	const accent = RGB.sky;
	drawAmbientBackground(buf, w, h, time, mouse, accent, 1.25, true);
	const topY = drawSlideHeader(
		ctx,
		"Obrigado!",
		"Código-Fonte, Reprodutibilidade & Tecnologias",
		accent,
		"PUC Minas · Engenharia de Computação · 2026/2",
	);

	// Compact, balanced centered container so zero empty void sits inside the cards!
	const availH = h - topY - 2;
	const qrTotalW = qr.size + 4; // quietZone = 2
	const qrTotalH = Math.ceil(qrTotalW / 2);

	const containerW = Math.min(w - 6, 134);
	const leftCardW = Math.max(qrTotalW + 10, 44);
	const rightW = containerW - leftCardW - 2;

	const techH = 9;
	const metaH = 7;
	const thanksH = 12;
	const containerH = Math.min(
		availH - 1,
		Math.max(qrTotalH + 10, techH + metaH + thanksH + 2),
	);

	const startX = Math.floor((w - containerW) / 2);
	const startY =
		topY + Math.max(1, Math.floor((availH - containerH) / 2));
	const rightX = startX + leftCardW + 2;

	// Subtle animated celebratory spectral ribbon along the bottom margin if room allows
	if (startY + containerH + 2 < h - 1) {
		const ribW = containerW;
		const ribY = startY + containerH + 1;
		for (let i = 0; i < ribW; i++) {
			const wave =
				0.5 + 0.5 * Math.sin(i * 0.12 - time * 2.6);
			const col = lerpRgb(RGB.sky, RGB.mauve, wave);
			buf.setCell(
				startX + i,
				ribY,
				wave > 0.72 ? "━" : "─",
				rgbToRgba(col),
				C.crust,
				0,
			);
		}
	}

	// Left Card: Scannable High-Contrast GitHub QR Code
	const pulse = 0.5 + 0.5 * Math.sin(time * 2.2);
	const qrBorder = rgbToRgba(lerpRgb(RGB.sky, RGB.mauve, pulse));
	drawRoundedBox(
		buf,
		startX,
		startY,
		leftCardW,
		containerH,
		qrBorder,
		C.mantle,
		"Repositório GitHub",
		qrBorder,
		true,
	);

	const qrX = startX + Math.floor((leftCardW - qrTotalW) / 2);
	const qrY =
		startY +
		Math.max(2, Math.floor((containerH - qrTotalH - 6) / 2));
	drawQrCode(buf, qr, qrX, qrY, 2);

	const urlY = qrY + qrTotalH + 1;
	if (urlY + 3 < startY + containerH) {
		drawCenteredText(
			buf,
			"Escaneie com o celular:",
			startX + leftCardW / 2,
			urlY,
			C.subtext0,
			C.mantle,
			leftCardW - 4,
		);
		drawCenteredText(
			buf,
			"github.com/lucca-pellegrini/PAA-TP",
			startX + leftCardW / 2,
			urlY + 1,
			C.sky,
			C.mantle,
			leftCardW - 4,
			1,
		);
		drawCenteredText(
			buf,
			"make all · test · demo · present",
			startX + leftCardW / 2,
			urlY + 3,
			C.overlay1,
			C.mantle,
			leftCardW - 4,
		);
	}

	// Right Column: 3 tightly-fitted cards (zero dead space!)
	// 1) Tech Stack Badges (wrapped cleanly to rightW)
	drawRoundedBox(
		buf,
		rightX,
		startY,
		rightW,
		techH,
		C.blue,
		C.mantle,
		"Stack Tecnológico",
		C.blue,
	);
	const badges: Array<{ label: string; col: Rgb }> = [
		{ label: "C23 (ISO 9899:2024)", col: RGB.blue },
		{ label: "Clang 23 + LLVM PGO", col: RGB.sky },
		{ label: "Flex + Bison", col: RGB.peach },
		{ label: "perf_event_open", col: RGB.red },
		{ label: "<threads.h> + Affinity", col: RGB.sapphire },
		{ label: "JIT dlopen (.so/.s)", col: RGB.pink },
		{ label: "Zig 0.17.1", col: RGB.yellow },
		{ label: "kcov Coverage", col: RGB.green },
		{ label: "Bun + OpenTUI", col: RGB.mauve },
		{ label: "LuaLaTeX + PGFPlots", col: RGB.teal },
		{ label: "mise Toolchain", col: RGB.lavender },
	];
	const activeBadge = Math.floor(time * 2.0) % badges.length;
	let bx = rightX + 2;
	let by = startY + 2;
	for (let bi = 0; bi < badges.length; bi++) {
		const b = badges[bi]!;
		const bw = b.label.length + 2;
		if (bx + bw > rightX + rightW - 2) {
			bx = rightX + 2;
			by += 2;
		}
		if (by >= startY + techH - 1) break;
		const lit = bi === activeBadge;
		const bgCol = rgbToRgba(
			lit ? lerpRgb(b.col, RGB.white, 0.28) : b.col,
		);
		drawBadge(buf, b.label, bx, by, C.crust, bgCol, 1);
		bx += bw + 1;
	}

	// 2) Team & Engineering Metrics Card (tight fit!)
	const metaY = startY + techH + 1;
	drawRoundedBox(
		buf,
		rightX,
		metaY,
		rightW,
		metaH,
		C.teal,
		C.mantle,
		"Equipe & Engenharia",
		C.teal,
	);
	drawTextSafe(
		buf,
		"Lucca M. A. Pellegrini  ·  Ariel Inácio Jordão   │   Prof. João Pedro Santos Pereira",
		rightX + 2,
		metaY + 2,
		C.text,
		C.mantle,
		rightW - 4,
		1,
	);
	// Compact live KPI pill row inside Equipe card
	const kpiPills: Array<[string, Rgb]> = [
		["473/473 ✓", RGB.green],
		["18 suítes .qs", RGB.yellow],
		["22 testes Zig", RGB.sky],
		["0 asm inline", RGB.mauve],
		["Artigo SBC 100% auto", RGB.teal],
	];
	let kx = rightX + 2;
	for (const [label, col] of kpiPills) {
		if (kx + label.length + 3 > rightX + rightW - 2) break;
		kx +=
			drawBadge(
				buf,
				label,
				kx,
				metaY + 4,
				C.crust,
				rgbToRgba(col),
				1,
			) + 1;
	}

	// 3) Special Thanks to Google Cloud + Antigravity & OpenTUI Logos side by side!
	const thY = metaY + metaH + 1;
	const remH = Math.max(8, startY + containerH - thY);
	drawRoundedBox(
		buf,
		rightX,
		thY,
		rightW,
		remH,
		C.yellow,
		C.mantle,
		"Agradecimento Especial · Google Cloud",
		C.yellow,
		true,
	);
	drawTextSafe(
		buf,
		"✦  Agradecimento especial ao Google Cloud pelos tokens gratuitos utilizados",
		rightX + 2,
		thY + 2,
		C.yellow,
		C.mantle,
		rightW - 4,
		1,
	);
	drawTextSafe(
		buf,
		"   na criação das visualizações interativas e desta apresentação no terminal.",
		rightX + 2,
		thY + 3,
		C.text,
		C.mantle,
		rightW - 4,
	);

	// Render OpenTUI wordmark on left + Google Antigravity emblem on right inside the Thanks card!
	if (remH >= 10 && rightW >= 54) {
		const logoRowY = thY + remH - 5;
		drawRgbaSprite(
			buf,
			logos.openTui,
			rightX + 3,
			logoRowY + 1,
			w,
			h,
			time,
			mouse,
			accent,
			1.25,
			0.95,
			0.3,
		);
		const agW = logos.antigravity.width;
		const agH = Math.ceil(logos.antigravity.height / 2);
		drawRgbaSprite(
			buf,
			logos.antigravity,
			rightX + rightW - agW - 3,
			Math.max(thY + 4, thY + remH - agH - 1),
			w,
			h,
			time,
			mouse,
			accent,
			1.25,
			0.95,
			0.45,
		);
		drawCenteredText(
			buf,
			"Google Antigravity  ×  OpenTUI",
			rightX + rightW / 2,
			thY + remH - 2,
			C.overlay1,
			C.mantle,
			rightW - 48,
		);
	}

	return null;
}

// ============================================================================
// MASTER SLIDE DECK (14 SLIDES)
// ============================================================================
export const SLIDES: readonly SlideDef[] = [
	{
		id: "cover",
		shortTitle: "Capa",
		section: "Capa",
		accent: RGB.mauve,
		steps: 1,
		render: renderCover,
	},
	{
		id: "intro",
		shortTitle: "Paradoxo Zen 3",
		section: "Introdução",
		accent: RGB.blue,
		steps: 2,
		render: renderIntroMicroarch,
	},
	{
		id: "partitions",
		shortTitle: "Partições & Pivôs",
		section: "Teoria",
		accent: RGB.mauve,
		steps: 2,
		render: renderPartitionsAndPivots,
	},
	{
		id: "adversarial",
		shortTitle: "Adversários Θ(n²)",
		section: "Teoria",
		accent: RGB.red,
		steps: 2,
		render: renderAdversarialWorkloads,
	},
	{
		id: "arch_initial",
		shortTitle: "Arq. Inicial (TP)",
		section: "Arquitetura",
		accent: RGB.peach,
		steps: 2,
		render: (ctx) =>
			renderArchSlide(
				ctx,
				"Arquitetura · Passo 1",
				"Ponto de Partida: O Que o Enunciado do TP Especifica",
				RGB.peach,
				[
					"Visão Geral Inicial (1/2)",
					"Problema: Efeito Observador (2/2)",
				],
				0,
				0,
				(step) =>
					step === 0
						? {
								caption: "Arquitetura mínima derivada diretamente de TP Quicksort.pdf (3 variantes · 5 perfis · validação)",
							}
						: {
								focusNodes: [
									"tp_sort",
									"tp_measure",
								],
								focusEdges: [
									"e_tp_2",
								],
								caption: "⚠ Contadores de software no laço interno distorcem tempo, registradores e predição de desvios!",
							},
			),
	},
	{
		id: "arch_pmu",
		shortTitle: "Arq. II · PMU & 2-Pass",
		section: "Arquitetura",
		accent: RGB.red,
		steps: 4,
		render: (ctx) =>
			renderArchSlide(
				ctx,
				"Arquitetura · Passo 2",
				"Expansão I: Duas Passagens, PMU Linux & Cache Frio 2×LLC",
				RGB.red,
				[
					"Separação em 2 Passagens (1/4)",
					"Fluxo Passada Limpa (2/4)",
					"Zoom: src/main.c (3/4)",
					"Zoom: include/metrics.h (4/4)",
				],
				1,
				1,
				(step) =>
					step === 0
						? {
								caption: "Dissociação completa: passada limpa (ns + PMU) vs passada contada (cmp/swaps/moves em cópia idêntica)",
							}
						: step === 1
							? {
									focusNodes: [
										"sysinfo",
										"metrics",
										"runner",
										"kernel",
									],
									focusEdges: [
										"e_sys_metrics",
										"e_metrics_kernel",
										"e_runner_kernel",
									],
									caption: "Fluxo Passada Limpa: sysinfo detecta L3 32 MiB → expurgo 64 MiB → perf_event_open (user-only) → qs_run_clean",
								}
							: step === 2
								? {
										zoom: {
											nodeId: "runner",
											title: "src/main.c · Orquestração em Duas Passagens",
											badge: "C23 · Loop de Benchmark",
											lang: "c",
											lines: SNIPPET_MAIN_ORCHESTRATOR,
											accent: RGB.mauve,
										},
										caption: "Zoom em main.c: clonagem idêntica, expurgo 2×LLC, passada limpa, auditoria 64b e passada contada",
									}
								: {
										zoom: {
											nodeId: "metrics",
											title: "include/metrics.h",
											badge: "C23 · perf_event_open + 2×LLC",
											lang: "c",
											lines: SNIPPET_METRICS_H,
											accent: RGB.red,
										},
										caption: "Zoom na interface de telemetria e controle de cache frio",
									},
			),
	},
	{
		id: "arch_dsl",
		shortTitle: "Arq. III · DSL .qs",
		section: "Arquitetura",
		accent: RGB.yellow,
		steps: 3,
		render: (ctx) =>
			renderArchSlide(
				ctx,
				"Arquitetura · Passo 3",
				"Expansão II: Linguagem Declarativa .qs (Flex + Bison) & Álgebra Vetorial",
				RGB.yellow,
				[
					"Pipeline Declarativo .qs (1/3)",
					"Zoom: Apêndice C (.qs) (2/3)",
					"Fluxo de Dados Reprodutível (3/3)",
				],
				2,
				2,
				(step) =>
					step === 0
						? {
								caption: "Reprodutibilidade sem recompilar: arquivos .qs descrevem host, datasets algébricos, variantes e benchmarks",
							}
						: step === 1
							? {
									zoom: {
										nodeId: "parser",
										title: "Apêndice C · Sintaxe .qs & Álgebra Vetorial",
										badge: "Flex + Bison Reentrante",
										lang: "qs",
										lines: SNIPPET_DSL_ALGEBRA,
										accent: RGB.yellow,
									},
									caption: "Zoom na gramática declarativa e nos operadores algébricos de vetores",
								}
							: {
									focusNodes: [
										"qs_files",
										"parser",
										"vec",
										"runner",
										"verify",
										"report",
									],
									focusEdges: [
										"e_qs_parser",
										"e_parser_vec",
										"e_parser_runner",
										"e_vec_runner",
										"e_runner_kernel",
										"e_kernel_verify",
										"e_verify_report",
									],
									caption: "Fluxo ponta a ponta: *.qs → AST → cópias determinísticas (xoshiro256**) → auditoria 64b → CSV/LaTeX",
								},
			),
	},
	{
		id: "arch_full",
		shortTitle: "Arq. Completa · JIT & Pool",
		section: "Arquitetura",
		accent: RGB.pink,
		steps: 4,
		render: (ctx) =>
			renderArchSlide(
				ctx,
				"Arquitetura · Completa",
				"Arquitetura Final: JIT Dinâmico (.so/.s), Thread Pool C23 & Build System",
				RGB.pink,
				[
					"Sistema Completo (1/4)",
					"Fluxo JIT Dinâmico (2/4)",
					"Zoom: src/quicksort_kernel.c (3/4)",
					"Zoom: quicksort.h + jit.h (4/4)",
				],
				3,
				3,
				(step) =>
					step === 0
						? {
								caption: "Sistema principal completo: C23 puro, PGO/kcov/Zig tests, JIT sob demanda e pool paralelo com pinagem",
							}
						: step === 1
							? {
									focusNodes: [
										"build",
										"jit",
										"kernel",
										"report",
									],
									focusEdges: [
										"e_build_jit",
										"e_jit_kernel",
										"e_jit_report",
									],
									caption: "Caminho JIT: hash FNV-1a(cflags + pragmas) → clang -shared → dlopen/dlsym + listagem Intel .s",
								}
							: step === 2
								? {
										zoom: {
											nodeId: "kernel",
											title: "src/quicksort_kernel.c · Núcleo Dual-Pass",
											badge: "C23 · const bool count_ops",
											lang: "c",
											lines: SNIPPET_KERNEL_EXEC,
											accent: RGB.lavender,
										},
										caption: "Zoom em quicksort_kernel.c: count_ops em compile-time zera overhead na passada limpa e unifica 4 partições",
									}
								: {
										zoom: {
											nodeId: "jit",
											title: "include/quicksort.h + include/jit.h",
											badge: "C23 · Static Fast-Path & dlopen",
											lang: "c",
											lines: SNIPPET_JIT_KERNEL,
											accent: RGB.pink,
										},
										caption: "Zoom na interface dual-pass e no carregador dinâmico de módulos JIT",
									},
			),
	},
	{
		id: "demos",
		shortTitle: "Demos ao Vivo",
		section: "Demonstração",
		accent: RGB.green,
		steps: 1,
		isDemoLauncher: true,
		render: renderDemoLauncher,
	},
	{
		id: "results_1",
		shortTitle: "Res. I · M & TP",
		section: "Resultados",
		accent: RGB.yellow,
		steps: 2,
		render: renderResultsPart1,
	},
	{
		id: "results_2",
		shortTitle: "Res. II · PDQ & Par.",
		section: "Resultados",
		accent: RGB.teal,
		steps: 2,
		render: renderResultsPart2,
	},
	{
		id: "results_3",
		shortTitle: "Res. III · JIT & Asm",
		section: "Apêndices A–B",
		accent: RGB.pink,
		steps: 3,
		render: renderResultsJitAndAsm,
	},
	{
		id: "conclusion",
		shortTitle: "Conclusão",
		section: "Conclusão",
		accent: RGB.lavender,
		steps: 1,
		render: renderConclusion,
	},
	{
		id: "closing",
		shortTitle: "QR & Créditos",
		section: "Encerramento",
		accent: RGB.sky,
		steps: 1,
		render: renderClosingSlide,
	},
];
