// SPDX-License-Identifier: ISC

import { RGBA, type OptimizedBuffer } from "@opentui/core";

export interface Rgb {
	r: number;
	g: number;
	b: number;
}

/** Catppuccin Mocha palette in RGB tuples for fast per-frame interpolation. */
export const RGB = {
	crust: { r: 17, g: 17, b: 27 },
	mantle: { r: 24, g: 24, b: 37 },
	base: { r: 30, g: 30, b: 46 },
	surface0: { r: 49, g: 50, b: 68 },
	surface1: { r: 69, g: 71, b: 90 },
	surface2: { r: 88, g: 91, b: 112 },
	overlay0: { r: 108, g: 112, b: 134 },
	overlay1: { r: 127, g: 132, b: 156 },
	subtext0: { r: 166, g: 173, b: 200 },
	subtext1: { r: 186, g: 194, b: 222 },
	text: { r: 205, g: 214, b: 244 },
	lavender: { r: 180, g: 190, b: 254 },
	blue: { r: 137, g: 180, b: 250 },
	sapphire: { r: 116, g: 199, b: 236 },
	sky: { r: 137, g: 220, b: 235 },
	teal: { r: 148, g: 226, b: 213 },
	green: { r: 166, g: 227, b: 161 },
	yellow: { r: 249, g: 226, b: 175 },
	peach: { r: 250, g: 179, b: 135 },
	maroon: { r: 235, g: 160, b: 172 },
	red: { r: 243, g: 139, b: 168 },
	mauve: { r: 203, g: 166, b: 247 },
	pink: { r: 245, g: 194, b: 231 },
	rosewater: { r: 245, g: 224, b: 220 },
	white: { r: 255, g: 255, b: 255 },
	black: { r: 12, g: 12, b: 18 },
	// Google brand accents for Antigravity logo
	gBlue: { r: 66, g: 133, b: 244 },
	gRed: { r: 234, g: 67, b: 53 },
	gYellow: { r: 251, g: 188, b: 5 },
	gGreen: { r: 52, g: 168, b: 83 },
} as const satisfies Record<string, Rgb>;

export function rgbToRgba(c: Rgb, a = 1): RGBA {
	return RGBA.fromValues(c.r / 255, c.g / 255, c.b / 255, a);
}

export function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
	const u = Math.max(0, Math.min(1, t));
	return {
		r: Math.round(a.r + (b.r - a.r) * u),
		g: Math.round(a.g + (b.g - a.g) * u),
		b: Math.round(a.b + (b.b - a.b) * u),
	};
}

export function mixRgba(a: Rgb, b: Rgb, t: number): RGBA {
	return rgbToRgba(lerpRgb(a, b, t));
}

export const C = {
	crust: rgbToRgba(RGB.crust),
	mantle: rgbToRgba(RGB.mantle),
	base: rgbToRgba(RGB.base),
	surface0: rgbToRgba(RGB.surface0),
	surface1: rgbToRgba(RGB.surface1),
	surface2: rgbToRgba(RGB.surface2),
	overlay0: rgbToRgba(RGB.overlay0),
	overlay1: rgbToRgba(RGB.overlay1),
	subtext0: rgbToRgba(RGB.subtext0),
	subtext1: rgbToRgba(RGB.subtext1),
	text: rgbToRgba(RGB.text),
	lavender: rgbToRgba(RGB.lavender),
	blue: rgbToRgba(RGB.blue),
	sapphire: rgbToRgba(RGB.sapphire),
	sky: rgbToRgba(RGB.sky),
	teal: rgbToRgba(RGB.teal),
	green: rgbToRgba(RGB.green),
	yellow: rgbToRgba(RGB.yellow),
	peach: rgbToRgba(RGB.peach),
	maroon: rgbToRgba(RGB.maroon),
	red: rgbToRgba(RGB.red),
	mauve: rgbToRgba(RGB.mauve),
	pink: rgbToRgba(RGB.pink),
	rosewater: rgbToRgba(RGB.rosewater),
	white: rgbToRgba(RGB.white),
	black: rgbToRgba(RGB.black),
};

export function clamp(v: number, lo: number, hi: number): number {
	return v < lo ? lo : v > hi ? hi : v;
}

export function easeOutCubic(t: number): number {
	const u = clamp(t, 0, 1);
	return 1 - (1 - u) * (1 - u) * (1 - u);
}

export function easeInOutCubic(t: number): number {
	const u = clamp(t, 0, 1);
	return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

export interface MouseState {
	x: number;
	y: number;
	active: boolean;
	clickX: number;
	clickY: number;
	clickTime: number;
	trail: Array<{ x: number; y: number; t: number }>;
}

/**
 * Sample the pulsing, mouse-reactive ambient background RGB at cell (x, y).
 * Used both to paint the canvas backdrop and to alpha-blend transparent PNG logos!
 */
export function sampleBackgroundRgb(
	x: number,
	y: number,
	w: number,
	h: number,
	time: number,
	mouse: MouseState,
	accent: Rgb,
	intensity = 1.0,
): Rgb {
	const nx = w > 1 ? x / (w - 1) : 0.5;
	const ny = h > 1 ? y / (h - 1) : 0.5;

	// Soft dual-harmonic breathing wave field
	const w1 = Math.sin(
		nx * 5.2 + time * 0.65 + Math.cos(ny * 3.4 - time * 0.42),
	);
	const w2 = Math.cos((nx * 3.1 - ny * 4.3) * 1.15 - time * 0.52);
	const pulse = 0.5 + 0.5 * Math.sin(time * 0.9);
	const field = ((w1 + w2) * 0.25 + 0.5) * (0.65 + 0.35 * pulse);

	// Subtle radial vignette from center
	const dxC = (nx - 0.5) * 1.4;
	const dyC = (ny - 0.5) * 1.4;
	const radial = Math.max(0, 1 - (dxC * dxC + dyC * dyC) * 0.72);

	let mix = (field * 0.085 + radial * 0.045) * intensity;
	let col = lerpRgb(RGB.crust, RGB.base, 0.55 + radial * 0.45);
	col = lerpRgb(col, accent, clamp(mix, 0, 0.24));

	// Interactive mouse aura + expanding click ripple
	if (mouse.active) {
		const dx = (x - mouse.x) * 0.55; // terminal cells are ~2:1 tall
		const dy = y - mouse.y;
		const dist2 = dx * dx + dy * dy;
		if (dist2 < 260) {
			const glow = Math.exp(-dist2 / 64) * 0.28 * intensity;
			col = lerpRgb(col, accent, clamp(glow, 0, 0.38));
		}
	}

	const dtClick = time - mouse.clickTime;
	if (mouse.clickTime > 0 && dtClick >= 0 && dtClick < 1.35) {
		const dx = (x - mouse.clickX) * 0.55;
		const dy = y - mouse.clickY;
		const dist = Math.sqrt(dx * dx + dy * dy);
		const radius = dtClick * 26;
		const ring =
			Math.exp(-Math.pow(dist - radius, 2) / 3.2) *
			(1 - dtClick / 1.35);
		if (ring > 0.02) {
			col = lerpRgb(
				col,
				RGB.sky,
				clamp(ring * 0.42, 0, 0.45),
			);
		}
	}

	return col;
}

/** Render the full-screen pulsing, mouse-reactive ambient background. */
export function drawAmbientBackground(
	buf: OptimizedBuffer,
	w: number,
	h: number,
	time: number,
	mouse: MouseState,
	accent: Rgb,
	intensity = 1.0,
	showGridDots = true,
): void {
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const bgRgb = sampleBackgroundRgb(
				x,
				y,
				w,
				h,
				time,
				mouse,
				accent,
				intensity,
			);
			const bg = rgbToRgba(bgRgb);
			if (showGridDots && x % 8 === 4 && y % 4 === 2) {
				let dotStrength = 0.22;
				if (mouse.active) {
					const dx = (x - mouse.x) * 0.55;
					const dy = y - mouse.y;
					const d2 = dx * dx + dy * dy;
					if (d2 < 180) {
						dotStrength +=
							Math.exp(-d2 / 55) *
							0.65;
					}
				}
				const dotFg = mixRgba(
					bgRgb,
					accent,
					clamp(dotStrength, 0, 0.85),
				);
				buf.setCell(x, y, "·", dotFg, bg, 0);
			} else {
				buf.setCell(x, y, " ", C.text, bg, 0);
			}
		}
	}

	// Subtle fading mouse trail sparkles
	if (mouse.active && mouse.trail.length > 0) {
		for (const pt of mouse.trail) {
			const age = time - pt.t;
			if (age < 0 || age > 0.45) continue;
			const px = Math.round(pt.x);
			const py = Math.round(pt.y);
			if (px < 0 || px >= w || py < 0 || py >= h) continue;
			const alpha = (1 - age / 0.45) * 0.65;
			const bgRgb = sampleBackgroundRgb(
				px,
				py,
				w,
				h,
				time,
				mouse,
				accent,
				intensity,
			);
			const fg = mixRgba(bgRgb, RGB.lavender, alpha);
			const ch = age < 0.12 ? "✦" : age < 0.26 ? "•" : "·";
			buf.setCell(px, py, ch, fg, rgbToRgba(bgRgb), 0);
		}
	}
}

export function truncate(str: string, maxLen: number): string {
	if (maxLen <= 0) return "";
	if (str.length <= maxLen) return str;
	if (maxLen === 1) return "…";
	return str.slice(0, maxLen - 1) + "…";
}

export function drawTextSafe(
	buf: OptimizedBuffer,
	text: string,
	x: number,
	y: number,
	fg: RGBA,
	bg?: RGBA,
	maxW?: number,
	attrs = 0,
): void {
	if (y < 0 || y >= buf.height) return;
	const avail =
		maxW !== undefined
			? Math.min(maxW, buf.width - x)
			: buf.width - x;
	if (avail <= 0) return;
	let start = 0;
	let drawX = x;
	if (drawX < 0) {
		start = -drawX;
		drawX = 0;
	}
	if (start >= text.length) return;
	const clipped = truncate(
		text.slice(start),
		Math.min(avail, buf.width - drawX),
	);
	if (clipped.length === 0) return;
	buf.drawText(clipped, drawX, y, fg, bg, attrs);
}

export function drawCenteredText(
	buf: OptimizedBuffer,
	text: string,
	cx: number,
	y: number,
	fg: RGBA,
	bg?: RGBA,
	maxW?: number,
	attrs = 0,
): void {
	const clipped = maxW !== undefined ? truncate(text, maxW) : text;
	const x = Math.round(cx - clipped.length / 2);
	drawTextSafe(buf, clipped, x, y, fg, bg, maxW, attrs);
}

export function drawRoundedBox(
	buf: OptimizedBuffer,
	x: number,
	y: number,
	w: number,
	h: number,
	borderFg: RGBA,
	fillBg: RGBA,
	title?: string,
	titleFg?: RGBA,
	doubleBorder = false,
): void {
	if (w < 2 || h < 2) return;
	const x0 = Math.max(0, x);
	const y0 = Math.max(0, y);
	const x1 = Math.min(buf.width - 1, x + w - 1);
	const y1 = Math.min(buf.height - 1, y + h - 1);
	if (x1 <= x0 || y1 <= y0) return;

	buf.fillRect(x0, y0, x1 - x0 + 1, y1 - y0 + 1, fillBg);

	const tl = doubleBorder ? "╔" : "╭";
	const tr = doubleBorder ? "╗" : "╮";
	const bl = doubleBorder ? "╚" : "╰";
	const br = doubleBorder ? "╝" : "╯";
	const hz = doubleBorder ? "═" : "─";
	const vt = doubleBorder ? "║" : "│";

	for (let cx = x0 + 1; cx < x1; cx++) {
		buf.setCell(cx, y0, hz, borderFg, fillBg, 0);
		buf.setCell(cx, y1, hz, borderFg, fillBg, 0);
	}
	for (let cy = y0 + 1; cy < y1; cy++) {
		buf.setCell(x0, cy, vt, borderFg, fillBg, 0);
		buf.setCell(x1, cy, vt, borderFg, fillBg, 0);
	}
	buf.setCell(x0, y0, tl, borderFg, fillBg, 0);
	buf.setCell(x1, y0, tr, borderFg, fillBg, 0);
	buf.setCell(x0, y1, bl, borderFg, fillBg, 0);
	buf.setCell(x1, y1, br, borderFg, fillBg, 0);

	if (title && x1 - x0 >= 5) {
		const label = ` ${truncate(title, x1 - x0 - 4)} `;
		drawTextSafe(
			buf,
			label,
			x0 + 2,
			y0,
			titleFg ?? borderFg,
			fillBg,
			x1 - x0 - 2,
			1,
		);
	}
}

const H_BLOCKS = [" ", "▏", "▎", "▍", "▌", "▋", "▊", "▉", "█"] as const;

/** Render a crisp 1/8-block fractional horizontal bar. */
export function drawFractionalBar(
	buf: OptimizedBuffer,
	x: number,
	y: number,
	width: number,
	ratio: number,
	fg: RGBA,
	trackBg: RGBA,
	trackFg?: RGBA,
): void {
	if (width <= 0 || y < 0 || y >= buf.height) return;
	const clamped = clamp(ratio, 0, 1);
	const exact = clamped * width;
	const full = Math.floor(exact);
	const fracIdx = Math.round((exact - full) * 8);
	for (let i = 0; i < width; i++) {
		const cx = x + i;
		if (cx < 0 || cx >= buf.width) continue;
		if (i < full) {
			buf.setCell(cx, y, "█", fg, trackBg, 0);
		} else if (i === full && fracIdx > 0) {
			buf.setCell(
				cx,
				y,
				H_BLOCKS[Math.min(8, fracIdx)]!,
				fg,
				trackBg,
				0,
			);
		} else {
			buf.setCell(
				cx,
				y,
				trackFg ? "░" : " ",
				trackFg ?? C.surface1,
				trackBg,
				0,
			);
		}
	}
}

export function drawBadge(
	buf: OptimizedBuffer,
	text: string,
	x: number,
	y: number,
	fg: RGBA,
	bg: RGBA,
	attrs = 1,
): number {
	const label = ` ${text} `;
	drawTextSafe(buf, label, x, y, fg, bg, undefined, attrs);
	return label.length;
}
