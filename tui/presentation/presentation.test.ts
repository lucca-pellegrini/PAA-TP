// SPDX-License-Identifier: ISC

import { createTestRenderer } from "@opentui/core/testing";
import { describe, expect, test } from "bun:test";
import { PresentationController } from "./controller.ts";
import { GITHUB_URL, LIVE_DEMOS } from "./data.ts";
import { buildOpenTuiSprite, loadPresentationLogos } from "./logos.ts";
import { encodeQrCode } from "./qr.ts";
import { SLIDES } from "./slides.ts";

describe("Presentation QR encoder", () => {
	test("encodes GitHub repository URL into a valid Model 2 QR matrix with finder patterns", () => {
		const qr = encodeQrCode(GITHUB_URL);
		expect(qr.version).toBeGreaterThanOrEqual(2);
		expect(qr.version).toBeLessThanOrEqual(6);
		expect(qr.size).toBe(qr.version * 4 + 17);
		expect(qr.mask).toBeGreaterThanOrEqual(0);
		expect(qr.mask).toBeLessThanOrEqual(7);

		// Verify 3 standard 7x7 finder corners have dark borders & dark 3x3 center
		for (const [ox, oy] of [
			[0, 0],
			[qr.size - 7, 0],
			[0, qr.size - 7],
		] as const) {
			expect(qr.modules[oy]![ox]).toBe(true);
			expect(qr.modules[oy + 3]![ox + 3]).toBe(true);
			expect(qr.modules[oy + 1]![ox + 1]).toBe(false);
		}
	});
});

describe("Presentation logos & assets", () => {
	test("OpenTUI SVG pixel rasterizer matches exact viewBox 25x6 ink coordinates", () => {
		const sprite = buildOpenTuiSprite();
		expect(sprite.width).toBe(25);
		expect(sprite.height).toBe(6);

		const alphaAt = (svgX: number, svgY: number) =>
			sprite.pixels[
				(svgY * sprite.width + (svgX - 1)) * 4 + 3
			]!;
		const rgbAt = (svgX: number, svgY: number) => {
			const i = (svgY * sprite.width + (svgX - 1)) * 4;
			return [
				sprite.pixels[i]!,
				sprite.pixels[i + 1]!,
				sprite.pixels[i + 2]!,
			];
		};

		// 'O' top-left (1,1) is cyan; interior (2,2) is transparent
		expect(alphaAt(1, 1)).toBe(255);
		expect(alphaAt(2, 2)).toBe(0);
		// 't' top stem (17,0) is magenta; crossbar (18,1) is yellow
		expect(alphaAt(17, 0)).toBe(255);
		expect(alphaAt(18, 1)).toBe(255);
		expect(rgbAt(18, 1)[0]).toBeGreaterThan(220); // yellow R
		expect(rgbAt(18, 1)[1]).toBeGreaterThan(200); // yellow G
		// 'I' bar (25,1..4) is magenta
		expect(alphaAt(25, 1)).toBe(255);
		expect(alphaAt(25, 4)).toBe(255);
	});

	test("loads official PUC Minas PNG via OpenTUI NativeImage", async () => {
		const logos = await loadPresentationLogos(true);
		expect(logos.pucMinas.source).toBe("image");
		expect(logos.pucMinas.width).toBeGreaterThanOrEqual(10);
		expect(logos.pucMinas.height).toBeGreaterThanOrEqual(12);
		expect(logos.openTui.width).toBe(25);
		expect(logos.antigravity.width).toBe(18);
	});
});

describe("Presentation slides & navigation", () => {
	test("renders all 14 slides and all 25 sub-steps cleanly at 160x50 and 120x36", async () => {
		const logos = await loadPresentationLogos(true);
		for (const [width, height] of [
			[160, 50],
			[120, 36],
		] as const) {
			const { renderer, renderOnce, captureCharFrame } =
				await createTestRenderer({
					width,
					height,
				});
			const launched: string[] = [];
			const ctrl = new PresentationController(renderer, {
				logos,
				onLaunchDemo: (d) => {
					launched.push(d.id);
				},
			});

			try {
				let totalBeats = 0;
				for (let si = 0; si < SLIDES.length; si++) {
					const slide = SLIDES[si]!;
					for (
						let st = 0;
						st < slide.steps;
						st++
					) {
						ctrl.goToSlide(si, st);
						for (let f = 0; f < 10; f++)
							ctrl.tick(60); // advance 0.6s past transition beam
						await renderOnce();
						const frame =
							captureCharFrame();
						expect(
							frame.length,
						).toBeGreaterThan(100);
						if (si === 0) {
							expect(
								frame,
							).toContain(
								"Lucca M. A. Pellegrini",
							);
							expect(
								frame,
							).toContain(
								"Ariel Inácio Jordão",
							);
							expect(
								frame,
							).toContain(
								"Prof. João Pedro Santos Pereira",
							);
							expect(
								frame,
							).toContain(
								"PUC MINAS",
							);
							expect(
								frame,
							).toContain(
								"Google Antigravity",
							);
						} else if (
							si ===
							SLIDES.length - 1
						) {
							expect(
								frame,
							).toContain(
								"github.com/lucca-pellegrini/PAA-TP",
							);
							expect(
								frame,
							).toContain(
								"Google Cloud",
							);
						}
						totalBeats++;
					}
				}
				expect(totalBeats).toBeGreaterThanOrEqual(25);

				// Mouse reactivity & overlays
				ctrl.goToSlide(7, 0); // Full architecture graph
				ctrl.handleMouseMove({
					x: 85,
					y: 20,
				} as never);
				ctrl.handleMouseDown({
					x: 85,
					y: 20,
				} as never);
				ctrl.tick(100);
				await renderOnce();
				expect(ctrl.mouse.active).toBe(true);

				// Test help & overview overlays
				await ctrl.handleKey({
					name: "g",
					sequence: "g",
					shift: false,
				} as never);
				expect(ctrl.showOverview).toBe(true);
				await renderOnce();
				await ctrl.handleKey({
					name: "escape",
					sequence: "\x1b",
					shift: false,
				} as never);
				expect(ctrl.showOverview).toBe(false);

				await ctrl.handleKey({
					name: "/",
					sequence: "?",
					shift: true,
				} as never);
				expect(ctrl.showHelp).toBe(true);
				await renderOnce();
				await ctrl.handleKey({
					name: "space",
					sequence: " ",
					shift: false,
				} as never);
				expect(ctrl.showHelp).toBe(false);

				// Test Slide 9 demo launcher callback & auto-advance
				const demoSlideIdx = SLIDES.findIndex(
					(s) => s.isDemoLauncher,
				);
				expect(demoSlideIdx).toBeGreaterThan(0);
				ctrl.goToSlide(demoSlideIdx, 0);
				expect(ctrl.selectedDemoIdx).toBe(0);
				await ctrl.handleKey({
					name: "return",
					sequence: "\r",
					shift: false,
				} as never);
				expect(launched).toEqual([LIVE_DEMOS[0]!.id]);
				expect(
					ctrl.completedDemos.has(
						LIVE_DEMOS[0]!.id,
					),
				).toBe(true);
				expect(ctrl.selectedDemoIdx).toBe(1);
			} finally {
				ctrl.dispose();
				renderer.destroy();
			}
		}
	});
});
