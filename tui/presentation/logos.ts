// SPDX-License-Identifier: ISC

/**
 * Corner logo loaders and crisp Unicode half-block (`▀`, `▄`, `█`, ` `) renderers:
 *  - PUC Minas official coat of arms (loaded via OpenTUI NativeImage from assets/pucminas.png)
 *  - Engenharia de Computação emblem (auto-loads assets/curso.{png,webp,jpg} if present,
 *    otherwise renders a crisp custom microchip/gear crest)
 *  - OpenTUI exact SVG wordmark rasterized directly from the official viewBox="1 0 25 6" paths
 *  - Google Antigravity multicolor orbital A-mark + discreet attribution
 */

import { NativeImage, type OptimizedBuffer } from "@opentui/core";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
	C,
	RGB,
	lerpRgb,
	rgbToRgba,
	sampleBackgroundRgb,
	type MouseState,
	type Rgb,
} from "./palette.ts";

export interface RgbaSprite {
	width: number;
	height: number;
	/** Straight-alpha RGBA8 pixels (length = width * height * 4). */
	pixels: Uint8Array;
	source: "image" | "procedural";
}

export interface LoadedLogos {
	pucMinas: RgbaSprite;
	curso: RgbaSprite;
	openTui: RgbaSprite;
	antigravity: RgbaSprite;
}

/** Downsample an RGBA8 image into a crisp target (dstW x dstH) sprite using premultiplied box averaging. */
export function downsampleRgba(
	src: Uint8Array,
	srcW: number,
	srcH: number,
	dstW: number,
	dstH: number,
): RgbaSprite {
	const out = new Uint8Array(dstW * dstH * 4);
	const scaleX = srcW / dstW;
	const scaleY = srcH / dstH;

	for (let dy = 0; dy < dstH; dy++) {
		const sy0 = dy * scaleY;
		const sy1 = Math.min(srcH, (dy + 1) * scaleY);
		const iy0 = Math.floor(sy0);
		const iy1 = Math.min(srcH - 1, Math.floor(sy1));

		for (let dx = 0; dx < dstW; dx++) {
			const sx0 = dx * scaleX;
			const sx1 = Math.min(srcW, (dx + 1) * scaleX);
			const ix0 = Math.floor(sx0);
			const ix1 = Math.min(srcW - 1, Math.floor(sx1));

			let sumR = 0;
			let sumG = 0;
			let sumB = 0;
			let sumA = 0;
			let weightTotal = 0;

			for (let sy = iy0; sy <= iy1; sy++) {
				const wy =
					Math.min(sy + 1, sy1) -
					Math.max(sy, sy0);
				if (wy <= 0) continue;
				for (let sx = ix0; sx <= ix1; sx++) {
					const wx =
						Math.min(sx + 1, sx1) -
						Math.max(sx, sx0);
					if (wx <= 0) continue;
					const w = wx * wy;
					const idx = (sy * srcW + sx) * 4;
					const a = src[idx + 3]! / 255;
					sumR += src[idx]! * a * w;
					sumG += src[idx + 1]! * a * w;
					sumB += src[idx + 2]! * a * w;
					sumA += a * w;
					weightTotal += w;
				}
			}

			const oIdx = (dy * dstW + dx) * 4;
			if (weightTotal > 0 && sumA > 0.001) {
				const avgA = sumA / weightTotal;
				// Slight saturation/contrast lift helps small terminal sprites pop cleanly
				out[oIdx] = Math.min(
					255,
					Math.round(sumR / sumA),
				);
				out[oIdx + 1] = Math.min(
					255,
					Math.round(sumG / sumA),
				);
				out[oIdx + 2] = Math.min(
					255,
					Math.round(sumB / sumA),
				);
				out[oIdx + 3] = Math.min(
					255,
					Math.round(avgA * 255),
				);
			}
		}
	}

	return { width: dstW, height: dstH, pixels: out, source: "image" };
}

/** Trim fully transparent margins around an RGBA8 image before downsampling. */
function trimTransparentBounds(
	src: Uint8Array,
	w: number,
	h: number,
): { x: number; y: number; w: number; h: number } {
	let minX = w;
	let minY = h;
	let maxX = -1;
	let maxY = -1;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const a = src[(y * w + x) * 4 + 3]!;
			if (a > 16) {
				if (x < minX) minX = x;
				if (x > maxX) maxX = x;
				if (y < minY) minY = y;
				if (y > maxY) maxY = y;
			}
		}
	}
	if (maxX < minX || maxY < minY) return { x: 0, y: 0, w, h };
	return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

async function loadSpriteFromFile(
	path: string,
	maxCols: number,
	maxPixelRows: number,
): Promise<RgbaSprite | null> {
	if (!existsSync(path)) return null;
	try {
		const img = await NativeImage.load(path);
		try {
			const raw = img.raw("rgba8");
			const bounds = trimTransparentBounds(
				raw.data,
				raw.width,
				raw.height,
			);

			// Crop to non-transparent bounds
			const cropped = new Uint8Array(
				bounds.w * bounds.h * 4,
			);
			for (let y = 0; y < bounds.h; y++) {
				const srcRow =
					((bounds.y + y) * raw.width +
						bounds.x) *
					4;
				cropped.set(
					raw.data.subarray(
						srcRow,
						srcRow + bounds.w * 4,
					),
					y * bounds.w * 4,
				);
			}

			// Preserve aspect ratio cleanly (note: half-block pixels are nearly 1:1 square!)
			const scale = Math.min(
				maxCols / bounds.w,
				maxPixelRows / bounds.h,
			);
			const dstW = Math.max(4, Math.round(bounds.w * scale));
			const dstH = Math.max(4, Math.round(bounds.h * scale));
			const evenH = dstH % 2 === 0 ? dstH : dstH + 1;
			return downsampleRgba(
				cropped,
				bounds.w,
				bounds.h,
				dstW,
				evenH,
			);
		} finally {
			img.dispose();
		}
	} catch {
		return null;
	}
}

/**
 * Rasterize the exact OpenTUI wordmark SVG:
 *   viewBox="1 0 25 6"
 *   cyan:    O, p-head, e, U
 *   magenta: p-tail, n, t-stem/foot, I
 *   yellow:  t-crossbar
 */
export function buildOpenTuiSprite(): RgbaSprite {
	const w = 25;
	const h = 6;
	const pixels = new Uint8Array(w * h * 4);

	const fillRect = (
		x: number,
		y: number,
		rw: number,
		rh: number,
		c: Rgb,
	) => {
		for (let py = y; py < y + rh; py++) {
			for (let px = x; px < x + rw; px++) {
				const lx = px - 1; // viewBox min-x = 1
				if (lx < 0 || lx >= w || py < 0 || py >= h)
					continue;
				const idx = (py * w + lx) * 4;
				pixels[idx] = c.r;
				pixels[idx + 1] = c.g;
				pixels[idx + 2] = c.b;
				pixels[idx + 3] = 255;
			}
		}
	};

	// Exact rectangles from user's SVG paths (painted in exact SVG order: cyan -> magenta -> yellow)
	const cyan = RGB.sky;
	const magenta = RGB.mauve;
	const yellow = RGB.yellow;

	// data-ink="cyan"
	fillRect(1, 1, 3, 1, cyan);
	fillRect(1, 4, 3, 1, cyan);
	fillRect(1, 1, 1, 4, cyan);
	fillRect(3, 1, 1, 4, cyan);
	fillRect(5, 1, 3, 1, cyan);
	fillRect(5, 4, 3, 1, cyan);
	fillRect(5, 1, 1, 4, cyan);
	fillRect(7, 1, 1, 4, cyan);
	fillRect(9, 1, 3, 1, cyan);
	fillRect(9, 4, 3, 1, cyan);
	fillRect(9, 1, 1, 4, cyan);
	fillRect(11, 1, 1, 2, cyan);
	fillRect(21, 1, 1, 4, cyan);
	fillRect(23, 1, 1, 4, cyan);
	fillRect(21, 4, 3, 1, cyan);

	// data-ink="magenta"
	fillRect(5, 4, 1, 2, magenta);
	fillRect(13, 1, 1, 4, magenta);
	fillRect(17, 0, 1, 5, magenta);
	fillRect(25, 1, 1, 4, magenta);
	fillRect(13, 1, 2, 1, magenta);
	fillRect(15, 2, 1, 3, magenta);
	fillRect(17, 4, 3, 1, magenta);
	fillRect(19, 3, 1, 2, magenta);

	// data-ink="yellow"
	fillRect(17, 1, 3, 1, yellow);

	return { width: w, height: h, pixels, source: "procedural" };
}

/** Procedural fallback heraldry for PUC Minas if assets/pucminas.png is unavailable. */
export function buildPucFallbackSprite(): RgbaSprite {
	const w = 18;
	const h = 20;
	const pixels = new Uint8Array(w * h * 4);
	const set = (x: number, y: number, c: Rgb, a = 255) => {
		if (x < 0 || x >= w || y < 0 || y >= h) return;
		const i = (y * w + x) * 4;
		pixels[i] = c.r;
		pixels[i + 1] = c.g;
		pixels[i + 2] = c.b;
		pixels[i + 3] = a;
	};
	// Gold tiara top
	for (let x = 6; x <= 11; x++) set(x, 2, RGB.yellow);
	for (let x = 5; x <= 12; x++) set(x, 3, RGB.yellow);
	set(8, 0, RGB.yellow);
	set(9, 0, RGB.yellow);
	set(8, 1, RGB.yellow);
	set(9, 1, RGB.yellow);
	// Shield body
	for (let y = 5; y <= 16; y++) {
		const inset = y > 12 ? y - 12 : 0;
		for (let x = 3 + inset; x <= 14 - inset; x++) {
			const isBorder =
				x === 3 + inset ||
				x === 14 - inset ||
				y === 5 ||
				y === 16;
			if (isBorder) {
				set(x, y, RGB.yellow);
			} else if (y < 10) {
				set(x, y, RGB.sky);
			} else {
				set(x, y, RGB.green);
			}
		}
	}
	// Star + pelican center highlight
	set(8, 7, RGB.white);
	set(9, 7, RGB.white);
	for (let y = 11; y <= 14; y++) {
		set(8, y, RGB.white);
		set(9, y, RGB.white);
	}
	// Ribbon
	for (let x = 2; x <= 15; x++) set(x, 18, RGB.subtext1);
	return { width: w, height: h, pixels, source: "procedural" };
}

/** Crisp procedural Engenharia de Computação crest (used when assets/curso.png is not yet supplied). */
export function buildCursoFallbackSprite(): RgbaSprite {
	const w = 22;
	const h = 22;
	const pixels = new Uint8Array(w * h * 4);
	const set = (x: number, y: number, c: Rgb, a = 255) => {
		if (x < 0 || x >= w || y < 0 || y >= h) return;
		const i = (y * w + x) * 4;
		pixels[i] = c.r;
		pixels[i + 1] = c.g;
		pixels[i + 2] = c.b;
		pixels[i + 3] = a;
	};

	const cx = 10.5;
	const cy = 10.5;
	// Outer gear teeth + subtle ring
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const dx = x - cx;
			const dy = y - cy;
			const r = Math.sqrt(dx * dx + dy * dy);
			const ang = Math.atan2(dy, dx);
			const tooth = Math.cos(ang * 8) > 0.35 ? 1.0 : 0.0;
			if (r >= 7.8 && r <= 9.2 + tooth * 1.1) {
				const grad = lerpRgb(
					RGB.blue,
					RGB.teal,
					(x + y) / (w + h),
				);
				set(x, y, grad);
			}
		}
	}
	// Inner silicon die package
	for (let y = 6; y <= 15; y++) {
		for (let x = 6; x <= 15; x++) {
			const border =
				x === 6 || x === 15 || y === 6 || y === 15;
			if (border) {
				set(x, y, RGB.sky);
			} else {
				set(x, y, RGB.surface0);
			}
		}
	}
	// Golden CPU pins
	for (const p of [8, 10, 12, 13]) {
		set(p, 5, RGB.yellow);
		set(p, 16, RGB.yellow);
		set(5, p, RGB.yellow);
		set(16, p, RGB.yellow);
	}
	// Glowing core circuit traces ("EC" / logic core)
	for (let y = 8; y <= 13; y++) {
		for (let x = 8; x <= 13; x++) {
			const inner = x >= 9 && x <= 12 && y >= 9 && y <= 12;
			if (inner) {
				set(
					x,
					y,
					lerpRgb(
						RGB.teal,
						RGB.lavender,
						(x - 9) / 3,
					),
				);
			} else if ((x + y) % 2 === 0) {
				set(x, y, RGB.sapphire, 210);
			}
		}
	}
	set(10, 10, RGB.white);
	set(11, 11, RGB.white);

	return { width: w, height: h, pixels, source: "procedural" };
}

/**
 * Crisp Google Antigravity multicolor orbital A-chevron mark (20x16 pixels = 20x8 cells).
 */
export function buildAntigravitySprite(): RgbaSprite {
	const w = 18;
	const h = 14;
	const pixels = new Uint8Array(w * h * 4);
	const set = (x: number, y: number, c: Rgb, a = 255) => {
		if (x < 0 || x >= w || y < 0 || y >= h) return;
		const i = (y * w + x) * 4;
		pixels[i] = c.r;
		pixels[i + 1] = c.g;
		pixels[i + 2] = c.b;
		pixels[i + 3] = a;
	};

	// Sculpted Antigravity soaring A-arch with smooth Google four-color sweep
	const cx = 8.5;
	for (let y = 1; y < h - 1; y++) {
		const ny = (y - 1) / (h - 3); // 0 at apex, 1 at legs
		const spread = 1.2 + Math.pow(ny, 0.92) * 6.4;
		for (let x = 0; x < w; x++) {
			const dx = x - cx;
			const absDx = Math.abs(dx);
			// Outer legs of the soaring A-arch
			const legDist = Math.abs(absDx - spread);
			// Inner floating bridge/arc curving upward
			const arcY =
				7.8 -
				Math.cos((dx / 6.2) * Math.PI * 0.5) * 2.2;
			const onArc =
				absDx <= spread * 0.78 &&
				Math.abs(y - arcY) < 1.05 &&
				ny > 0.35 &&
				ny < 0.78;
			const onLeg = legDist < (ny < 0.22 ? 1.85 : 1.35);

			if (onLeg || onArc) {
				// Smooth multicolor sweep: Red -> Yellow -> Green -> Blue around the arch
				let col: Rgb;
				if (dx < -2.2 && y > 5) {
					col = lerpRgb(
						RGB.gBlue,
						RGB.gGreen,
						clamp01((y - 5) / 7),
					);
				} else if (dx <= 0) {
					col = lerpRgb(
						RGB.gRed,
						RGB.gBlue,
						clamp01((y - 1) / 7),
					);
				} else if (y < 6.5) {
					col = lerpRgb(
						RGB.gRed,
						RGB.gYellow,
						clamp01((dx + y * 0.4) / 7),
					);
				} else {
					col = lerpRgb(
						RGB.gYellow,
						RGB.gGreen,
						clamp01((y - 5.5) / 6.5),
					);
				}
				const alpha = onLeg
					? legDist < 1.0
						? 255
						: 195
					: 235;
				set(x, y, col, alpha);
			}
		}
	}

	return { width: w, height: h, pixels, source: "procedural" };
}

function clamp01(v: number): number {
	return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Load all presentation logos once at startup. */
export async function loadPresentationLogos(
	allowDiskImages = true,
): Promise<LoadedLogos> {
	const assetsDir = resolve(import.meta.dir, "assets");

	let pucMinas: RgbaSprite | null = null;
	let curso: RgbaSprite | null = null;

	if (allowDiskImages) {
		pucMinas = await loadSpriteFromFile(
			resolve(assetsDir, "pucminas.png"),
			22,
			24,
		);
		for (const ext of ["png", "webp", "jpg", "jpeg"]) {
			curso = await loadSpriteFromFile(
				resolve(assetsDir, `curso.${ext}`),
				22,
				22,
			);
			if (curso) break;
		}
	}

	return {
		pucMinas: pucMinas ?? buildPucFallbackSprite(),
		curso: curso ?? buildCursoFallbackSprite(),
		openTui: buildOpenTuiSprite(),
		antigravity: buildAntigravitySprite(),
	};
}

/**
 * Composite and render an RGBA sprite into `buf` at cell (x0, y0) using Unicode half-blocks (`▀▄█ `),
 * alpha-blending transparently over the live mouse-reactive ambient background!
 */
export function drawRgbaSprite(
	buf: OptimizedBuffer,
	sprite: RgbaSprite,
	x0: number,
	y0: number,
	w: number,
	h: number,
	time: number,
	mouse: MouseState,
	bgAccent: Rgb,
	bgIntensity = 1.0,
	opacity = 1.0,
	shimmer = 0.0,
): { cols: number; rows: number } {
	const cellRows = Math.ceil(sprite.height / 2);
	const cols = sprite.width;

	for (let cy = 0; cy < cellRows; cy++) {
		const ty = y0 + cy;
		if (ty < 0 || ty >= buf.height) continue;
		const pyTop = cy * 2;
		const pyBot = cy * 2 + 1;

		for (let cx = 0; cx < cols; cx++) {
			const tx = x0 + cx;
			if (tx < 0 || tx >= buf.width) continue;

			const bgRgb = sampleBackgroundRgb(
				tx,
				ty,
				w,
				h,
				time,
				mouse,
				bgAccent,
				bgIntensity,
			);

			const topIdx = (pyTop * sprite.width + cx) * 4;
			const topA =
				(sprite.pixels[topIdx + 3]! / 255) * opacity;

			const hasBot = pyBot < sprite.height;
			const botIdx = hasBot
				? (pyBot * sprite.width + cx) * 4
				: -1;
			const botA = hasBot
				? (sprite.pixels[botIdx + 3]! / 255) * opacity
				: 0;

			if (topA < 0.04 && botA < 0.04) continue;

			const shimmerBoost =
				shimmer > 0
					? 0.5 +
						0.5 *
							Math.sin(
								time * 2.4 +
									cx *
										0.25 -
									cy *
										0.35,
							)
					: 0;

			const blend = (idx: number, a: number): Rgb => {
				const sr = sprite.pixels[idx]!;
				const sg = sprite.pixels[idx + 1]!;
				const sb = sprite.pixels[idx + 2]!;
				let c = {
					r: Math.round(
						bgRgb.r + (sr - bgRgb.r) * a,
					),
					g: Math.round(
						bgRgb.g + (sg - bgRgb.g) * a,
					),
					b: Math.round(
						bgRgb.b + (sb - bgRgb.b) * a,
					),
				};
				if (shimmer > 0 && a > 0.25) {
					c = lerpRgb(
						c,
						RGB.white,
						shimmer * shimmerBoost * 0.22,
					);
				}
				return c;
			};

			const topRgb =
				topA >= 0.04 ? blend(topIdx, topA) : bgRgb;
			const botRgb =
				botA >= 0.04 ? blend(botIdx, botA) : bgRgb;

			if (topA >= 0.04 && botA >= 0.04) {
				buf.setCell(
					tx,
					ty,
					"▀",
					rgbToRgba(topRgb),
					rgbToRgba(botRgb),
					0,
				);
			} else if (topA >= 0.04) {
				buf.setCell(
					tx,
					ty,
					"▀",
					rgbToRgba(topRgb),
					rgbToRgba(bgRgb),
					0,
				);
			} else {
				buf.setCell(
					tx,
					ty,
					"▄",
					rgbToRgba(botRgb),
					rgbToRgba(bgRgb),
					0,
				);
			}
		}
	}

	return { cols, rows: cellRows };
}
