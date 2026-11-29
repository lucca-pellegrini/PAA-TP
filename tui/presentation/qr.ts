// SPDX-License-Identifier: ISC

/**
 * Pure-TypeScript ISO/IEC 18004 QR Code Model 2 encoder (Byte mode, ECC Level M)
 * with Unicode half-block terminal renderer (`▀`, `▄`, `█`, ` `).
 * Zero external dependencies — guarantees instant scannability on any terminal.
 */

import { type OptimizedBuffer } from "@opentui/core";
import { C } from "./palette.ts";

export interface QrMatrix {
	version: number;
	size: number;
	mask: number;
	modules: boolean[][];
}

// Capacity and Reed-Solomon tables for QR Versions 1..6 at ECC Level M
interface VersionSpec {
	version: number;
	totalCodewords: number;
	eccPerBlock: number;
	numBlocks: number;
	alignmentCenters: number[];
}

const VERSION_SPECS_M: readonly VersionSpec[] = [
	{
		version: 1,
		totalCodewords: 26,
		eccPerBlock: 10,
		numBlocks: 1,
		alignmentCenters: [],
	},
	{
		version: 2,
		totalCodewords: 44,
		eccPerBlock: 16,
		numBlocks: 1,
		alignmentCenters: [6, 18],
	},
	{
		version: 3,
		totalCodewords: 70,
		eccPerBlock: 26,
		numBlocks: 1,
		alignmentCenters: [6, 22],
	},
	{
		version: 4,
		totalCodewords: 100,
		eccPerBlock: 18,
		numBlocks: 2,
		alignmentCenters: [6, 26],
	},
	{
		version: 5,
		totalCodewords: 134,
		eccPerBlock: 24,
		numBlocks: 2,
		alignmentCenters: [6, 30],
	},
	{
		version: 6,
		totalCodewords: 172,
		eccPerBlock: 16,
		numBlocks: 4,
		alignmentCenters: [6, 34],
	},
];

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
	let v = 1;
	for (let i = 0; i < 255; i++) {
		GF_EXP[i] = v;
		GF_LOG[v] = i;
		v <<= 1;
		if (v & 0x100) v ^= 0x11d;
	}
	for (let i = 255; i < 512; i++) {
		GF_EXP[i] = GF_EXP[i - 255]!;
	}
}

function gfMul(a: number, b: number): number {
	if (a === 0 || b === 0) return 0;
	return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGeneratorPoly(degree: number): Uint8Array {
	let poly = new Uint8Array([1]);
	for (let i = 0; i < degree; i++) {
		const root = GF_EXP[i]!;
		const next = new Uint8Array(poly.length + 1);
		for (let j = 0; j < poly.length; j++) {
			next[j] = next[j]! ^ poly[j]!;
			next[j + 1] = next[j + 1]! ^ gfMul(poly[j]!, root);
		}
		poly = next;
	}
	return poly;
}

function rsRemainder(data: Uint8Array, eccLen: number): Uint8Array {
	const gen = rsGeneratorPoly(eccLen);
	const rem = new Uint8Array(eccLen);
	for (let i = 0; i < data.length; i++) {
		const factor = data[i]! ^ rem[0]!;
		rem.copyWithin(0, 1);
		rem[eccLen - 1] = 0;
		for (let j = 0; j < eccLen; j++) {
			rem[j] = rem[j]! ^ gfMul(gen[j + 1]!, factor);
		}
	}
	return rem;
}

function appendBits(out: number[], val: number, len: number): void {
	for (let i = len - 1; i >= 0; i--) {
		out.push((val >>> i) & 1);
	}
}

function computeFormatBits(eccBits: number, mask: number): number {
	// ECC M = 0b00
	const data = (eccBits << 3) | mask;
	let rem = data;
	for (let i = 0; i < 10; i++) {
		rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
	}
	return ((data << 10) | rem) ^ 0x5412;
}

function maskBit(mask: number, x: number, y: number): boolean {
	switch (mask) {
		case 0:
			return (x + y) % 2 === 0;
		case 1:
			return y % 2 === 0;
		case 2:
			return x % 3 === 0;
		case 3:
			return (x + y) % 3 === 0;
		case 4:
			return (
				(Math.floor(y / 2) + Math.floor(x / 3)) % 2 ===
				0
			);
		case 5:
			return ((x * y) % 2) + ((x * y) % 3) === 0;
		case 6:
			return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
		case 7:
			return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
		default:
			return false;
	}
}

function drawFormatBits(
	modules: boolean[][],
	isFunc: boolean[][],
	mask: number,
): void {
	const size = modules.length;
	const bits = computeFormatBits(0b00, mask); // ECC Level M = 00

	for (let i = 0; i <= 5; i++) {
		setFunc(modules, isFunc, 8, i, ((bits >>> i) & 1) !== 0);
	}
	setFunc(modules, isFunc, 8, 7, ((bits >>> 6) & 1) !== 0);
	setFunc(modules, isFunc, 8, 8, ((bits >>> 7) & 1) !== 0);
	setFunc(modules, isFunc, 7, 8, ((bits >>> 8) & 1) !== 0);
	for (let i = 9; i < 15; i++) {
		setFunc(modules, isFunc, 14 - i, 8, ((bits >>> i) & 1) !== 0);
	}

	for (let i = 0; i < 8; i++) {
		setFunc(
			modules,
			isFunc,
			size - 1 - i,
			8,
			((bits >>> i) & 1) !== 0,
		);
	}
	for (let i = 8; i < 15; i++) {
		setFunc(
			modules,
			isFunc,
			8,
			size - 15 + i,
			((bits >>> i) & 1) !== 0,
		);
	}
	setFunc(modules, isFunc, 8, size - 8, true); // dark module
}

function setFunc(
	modules: boolean[][],
	isFunc: boolean[][],
	x: number,
	y: number,
	dark: boolean,
): void {
	if (y < 0 || y >= modules.length || x < 0 || x >= modules.length)
		return;
	modules[y]![x] = dark;
	isFunc[y]![x] = true;
}

function drawFinderPattern(
	modules: boolean[][],
	isFunc: boolean[][],
	cx: number,
	cy: number,
): void {
	const size = modules.length;
	for (let dy = -4; dy <= 4; dy++) {
		for (let dx = -4; dx <= 4; dx++) {
			const x = cx + dx;
			const y = cy + dy;
			if (x < 0 || x >= size || y < 0 || y >= size) continue;
			const dist = Math.max(Math.abs(dx), Math.abs(dy));
			const dark = dist !== 2 && dist !== 4;
			setFunc(modules, isFunc, x, y, dark);
		}
	}
}

function drawAlignmentPattern(
	modules: boolean[][],
	isFunc: boolean[][],
	cx: number,
	cy: number,
): void {
	for (let dy = -2; dy <= 2; dy++) {
		for (let dx = -2; dx <= 2; dx++) {
			const dist = Math.max(Math.abs(dx), Math.abs(dy));
			setFunc(modules, isFunc, cx + dx, cy + dy, dist !== 1);
		}
	}
}

function penaltyScore(modules: boolean[][]): number {
	const size = modules.length;
	let score = 0;

	// Rule 1: Adjacent modules in row/col in same color
	for (let y = 0; y < size; y++) {
		let runColor = modules[y]![0]!;
		let runLen = 1;
		for (let x = 1; x < size; x++) {
			if (modules[y]![x] === runColor) {
				runLen++;
			} else {
				if (runLen >= 5) score += 3 + (runLen - 5);
				runColor = modules[y]![x]!;
				runLen = 1;
			}
		}
		if (runLen >= 5) score += 3 + (runLen - 5);
	}
	for (let x = 0; x < size; x++) {
		let runColor = modules[0]![x]!;
		let runLen = 1;
		for (let y = 1; y < size; y++) {
			if (modules[y]![x] === runColor) {
				runLen++;
			} else {
				if (runLen >= 5) score += 3 + (runLen - 5);
				runColor = modules[y]![x]!;
				runLen = 1;
			}
		}
		if (runLen >= 5) score += 3 + (runLen - 5);
	}

	// Rule 2: 2x2 blocks of same color
	for (let y = 0; y < size - 1; y++) {
		for (let x = 0; x < size - 1; x++) {
			const c = modules[y]![x]!;
			if (
				c === modules[y]![x + 1] &&
				c === modules[y + 1]![x] &&
				c === modules[y + 1]![x + 1]
			) {
				score += 3;
			}
		}
	}

	// Rule 4: Dark balance
	let darkCount = 0;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			if (modules[y]![x]) darkCount++;
		}
	}
	const k = Math.floor(
		Math.abs(darkCount * 20 - size * size * 10) / (size * size),
	);
	score += k * 10;

	return score;
}

/** Encode a UTF-8 string into a standard scannable QR Code Model 2 (ECC Level M). */
export function encodeQrCode(text: string): QrMatrix {
	const bytes = new TextEncoder().encode(text);

	// Select smallest version that fits Byte mode + 4-bit mode + 8-bit length + terminator
	let spec: VersionSpec | undefined;
	for (const candidate of VERSION_SPECS_M) {
		const dataCodewords =
			candidate.totalCodewords -
			candidate.eccPerBlock * candidate.numBlocks;
		const neededBits = 4 + 8 + bytes.length * 8;
		if (neededBits <= dataCodewords * 8) {
			spec = candidate;
			break;
		}
	}
	if (!spec) {
		throw new Error(
			`QR payload too long (${bytes.length} bytes) for versions 1..6`,
		);
	}

	const dataCodewords =
		spec.totalCodewords - spec.eccPerBlock * spec.numBlocks;
	const bits: number[] = [];
	appendBits(bits, 0b0100, 4); // Byte mode
	appendBits(bits, bytes.length, 8);
	for (const b of bytes) {
		appendBits(bits, b, 8);
	}

	// Terminator (up to 4 zero bits)
	const capBits = dataCodewords * 8;
	const term = Math.min(4, capBits - bits.length);
	appendBits(bits, 0, term);
	while (bits.length % 8 !== 0) bits.push(0);

	const dataBytes = new Uint8Array(dataCodewords);
	let byteIdx = 0;
	for (let i = 0; i < bits.length; i += 8) {
		let val = 0;
		for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j]!;
		dataBytes[byteIdx++] = val;
	}
	// Pad alternating 0xEC, 0x11
	let padToggle = 0;
	while (byteIdx < dataCodewords) {
		dataBytes[byteIdx++] = padToggle === 0 ? 0xec : 0x11;
		padToggle ^= 1;
	}

	// Split into blocks & interleave with Reed-Solomon ECC
	const shortBlockLen = Math.floor(dataCodewords / spec.numBlocks);
	const longBlocks = dataCodewords % spec.numBlocks;
	const shortBlocks = spec.numBlocks - longBlocks;

	const blocks: Uint8Array[] = [];
	const eccBlocks: Uint8Array[] = [];
	let offset = 0;
	for (let b = 0; b < spec.numBlocks; b++) {
		const len = shortBlockLen + (b >= shortBlocks ? 1 : 0);
		const slice = dataBytes.subarray(offset, offset + len);
		offset += len;
		blocks.push(slice);
		eccBlocks.push(rsRemainder(slice, spec.eccPerBlock));
	}

	const finalBytes: number[] = [];
	const maxDataLen = shortBlockLen + (longBlocks > 0 ? 1 : 0);
	for (let i = 0; i < maxDataLen; i++) {
		for (let b = 0; b < spec.numBlocks; b++) {
			if (i < blocks[b]!.length)
				finalBytes.push(blocks[b]![i]!);
		}
	}
	for (let i = 0; i < spec.eccPerBlock; i++) {
		for (let b = 0; b < spec.numBlocks; b++) {
			finalBytes.push(eccBlocks[b]![i]!);
		}
	}

	const size = spec.version * 4 + 17;
	const baseModules: boolean[][] = Array.from({ length: size }, () =>
		Array(size).fill(false),
	);
	const isFunc: boolean[][] = Array.from({ length: size }, () =>
		Array(size).fill(false),
	);

	// Timing patterns
	for (let i = 0; i < size; i++) {
		setFunc(baseModules, isFunc, 6, i, i % 2 === 0);
		setFunc(baseModules, isFunc, i, 6, i % 2 === 0);
	}
	// Finder patterns
	drawFinderPattern(baseModules, isFunc, 3, 3);
	drawFinderPattern(baseModules, isFunc, size - 4, 3);
	drawFinderPattern(baseModules, isFunc, 3, size - 4);
	// Alignment patterns
	const centers = spec.alignmentCenters;
	for (let i = 0; i < centers.length; i++) {
		for (let j = 0; j < centers.length; j++) {
			if (
				(i === 0 && j === 0) ||
				(i === 0 && j === centers.length - 1) ||
				(i === centers.length - 1 && j === 0)
			) {
				continue;
			}
			drawAlignmentPattern(
				baseModules,
				isFunc,
				centers[i]!,
				centers[j]!,
			);
		}
	}
	// Reserve format info cells
	drawFormatBits(baseModules, isFunc, 0);

	// Place data codewords in standard zigzag order
	let bitIdx = 0;
	const totalBits = finalBytes.length * 8;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		const upward = ((right + 1) & 2) === 0;
		for (let vert = 0; vert < size; vert++) {
			const y = upward ? size - 1 - vert : vert;
			for (let j = 0; j < 2; j++) {
				const x = right - j;
				if (isFunc[y]![x]) continue;
				let dark = false;
				if (bitIdx < totalBits) {
					const byte = finalBytes[bitIdx >>> 3]!;
					dark =
						((byte >>>
							(7 - (bitIdx & 7))) &
							1) !==
						0;
				}
				baseModules[y]![x] = dark;
				bitIdx++;
			}
		}
	}

	// Evaluate all 8 masks and choose lowest penalty
	let bestMask = 0;
	let bestScore = Infinity;
	let bestModules = baseModules;

	for (let m = 0; m < 8; m++) {
		const cand = baseModules.map((row) => row.slice());
		const funcCopy = isFunc.map((row) => row.slice());
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				if (!isFunc[y]![x] && maskBit(m, x, y)) {
					cand[y]![x] = !cand[y]![x];
				}
			}
		}
		drawFormatBits(cand, funcCopy, m);
		const sc = penaltyScore(cand);
		if (sc < bestScore) {
			bestScore = sc;
			bestMask = m;
			bestModules = cand;
		}
	}

	return {
		version: spec.version,
		size,
		mask: bestMask,
		modules: bestModules,
	};
}

/**
 * Render a QR code into the OpenTUI buffer using Unicode half-blocks (`▀`, `▄`, `█`, ` `)
 * with a clean white quiet zone for high-contrast camera scanning.
 */
export function drawQrCode(
	buf: OptimizedBuffer,
	qr: QrMatrix,
	x0: number,
	y0: number,
	quietZone = 2,
): { width: number; height: number } {
	const total = qr.size + quietZone * 2;
	const cellH = Math.ceil(total / 2);

	const isDark = (mx: number, my: number): boolean => {
		const qx = mx - quietZone;
		const qy = my - quietZone;
		if (qx < 0 || qy < 0 || qx >= qr.size || qy >= qr.size)
			return false;
		return qr.modules[qy]![qx]!;
	};

	const light = C.white;
	const dark = C.crust;

	for (let cy = 0; cy < cellH; cy++) {
		const pyTop = cy * 2;
		const pyBot = cy * 2 + 1;
		const ty = y0 + cy;
		if (ty < 0 || ty >= buf.height) continue;

		for (let cx = 0; cx < total; cx++) {
			const tx = x0 + cx;
			if (tx < 0 || tx >= buf.width) continue;

			const topDark = isDark(cx, pyTop);
			const botDark =
				pyBot < total ? isDark(cx, pyBot) : false;

			if (topDark && botDark) {
				buf.setCell(tx, ty, "█", dark, dark, 0);
			} else if (!topDark && !botDark) {
				buf.setCell(tx, ty, " ", dark, light, 0);
			} else if (topDark && !botDark) {
				buf.setCell(tx, ty, "▀", dark, light, 0);
			} else {
				buf.setCell(tx, ty, "▄", dark, light, 0);
			}
		}
	}

	return { width: total, height: cellH };
}
