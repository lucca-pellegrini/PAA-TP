// SPDX-License-Identifier: ISC

/**
 * 60fps OpenTUI Presentation Canvas & Controller:
 *  - Custom Renderable writing directly to OptimizedBuffer at 60fps
 *  - Smooth slide transition wipe + continuous mouse-reactive ambient glow & click ripples
 *  - Keyboard & mouse navigation, slide overview grid ('g'), help overlay ('?'),
 *    and clean live-demo handoff callback for Slide 9.
 */

import {
	Renderable,
	type CliRenderer,
	type KeyEvent,
	type MouseEvent,
	type OptimizedBuffer,
} from "@opentui/core";
import { LIVE_DEMOS, type DemoSpec } from "./data.ts";
import type { LoadedLogos } from "./logos.ts";
import {
	C,
	RGB,
	clamp,
	drawCenteredText,
	drawRoundedBox,
	drawTextSafe,
	easeInOutCubic,
	lerpRgb,
	rgbToRgba,
	truncate,
	type MouseState,
} from "./palette.ts";
import { SLIDES, getPresentationQr, type SlideDef } from "./slides.ts";

export interface PresentationOptions {
	logos: LoadedLogos;
	initialSlide?: number;
	onLaunchDemo?: (demo: DemoSpec) => Promise<void> | void;
}

class PresentationCanvas extends Renderable {
	readonly ctrl: PresentationController;

	constructor(renderer: CliRenderer, ctrl: PresentationController) {
		super(renderer, {
			id: "paa-presentation-canvas",
			position: "absolute",
			left: 0,
			top: 0,
			width: "100%",
			height: "100%",
			buffered: false,
			live: true,
		});
		this.ctrl = ctrl;
		this.nativeIntegration = { kind: "custom", body: "host" };
	}

	protected override renderSelf(
		buffer: OptimizedBuffer,
		deltaTime: number,
	): void {
		this.ctrl.tick(deltaTime);
		this.ctrl.render(buffer);
	}
}

export class PresentationController {
	readonly renderer: CliRenderer;
	readonly canvas: PresentationCanvas;
	readonly logos: LoadedLogos;
	readonly qr = getPresentationQr();
	private readonly onLaunchDemo?: (
		demo: DemoSpec,
	) => Promise<void> | void;

	slideIdx = 0;
	stepIdx = 0;
	time = 0;
	slideTime = 0;
	beatTime = 0;

	// Smooth transition curtain state
	transitionTimer = 0;
	readonly transitionDuration = 0.32;
	transitionDir: 1 | -1 = 1;

	// Interactive states
	selectedDemoIdx = 0;
	completedDemos = new Set<string>();
	showHelp = false;
	showOverview = false;
	launchingDemo = false;

	mouse: MouseState = {
		x: 0,
		y: 0,
		active: false,
		clickX: 0,
		clickY: 0,
		clickTime: -10,
		trail: [],
	};

	private readonly keyHandler: (key: KeyEvent) => void;

	constructor(renderer: CliRenderer, opts: PresentationOptions) {
		this.renderer = renderer;
		this.logos = opts.logos;
		this.onLaunchDemo = opts.onLaunchDemo;
		this.slideIdx = clamp(
			opts.initialSlide ?? 0,
			0,
			SLIDES.length - 1,
		);

		this.canvas = new PresentationCanvas(renderer, this);
		this.canvas.onMouseMove = (ev: MouseEvent) =>
			this.handleMouseMove(ev);
		this.canvas.onMouseDown = (ev: MouseEvent) =>
			this.handleMouseDown(ev);
		renderer.root.add(this.canvas);

		this.keyHandler = (key: KeyEvent) => {
			void this.handleKey(key);
		};
		renderer.keyInput.on("keypress", this.keyHandler);
	}

	dispose(): void {
		this.renderer.keyInput.off("keypress", this.keyHandler);
	}

	get currentSlide(): SlideDef {
		return SLIDES[this.slideIdx]!;
	}

	tick(deltaMs: number): void {
		const dt = clamp(deltaMs / 1000, 0, 0.1);
		this.time += dt;
		this.slideTime += dt;
		this.beatTime += dt;
		if (this.transitionTimer > 0) {
			this.transitionTimer = Math.max(
				0,
				this.transitionTimer - dt,
			);
		}
		// Prune old mouse trail points
		if (this.mouse.trail.length > 0) {
			const cutoff = this.time - 0.45;
			while (
				this.mouse.trail.length > 0 &&
				this.mouse.trail[0]!.t < cutoff
			) {
				this.mouse.trail.shift();
			}
		}
	}

	goToSlide(idx: number, step = 0, dir?: 1 | -1): void {
		const nextIdx = clamp(idx, 0, SLIDES.length - 1);
		const slide = SLIDES[nextIdx]!;
		this.transitionDir =
			dir ?? (nextIdx >= this.slideIdx ? 1 : -1);
		this.slideIdx = nextIdx;
		this.stepIdx = clamp(step, 0, slide.steps - 1);
		this.slideTime = 0;
		this.beatTime = 0;
		this.transitionTimer = this.transitionDuration;
		this.showOverview = false;
	}

	nextBeat(): void {
		const slide = this.currentSlide;
		if (this.stepIdx + 1 < slide.steps) {
			this.stepIdx++;
			this.beatTime = 0;
		} else if (this.slideIdx + 1 < SLIDES.length) {
			this.goToSlide(this.slideIdx + 1, 0, 1);
		}
	}

	prevBeat(): void {
		if (this.stepIdx > 0) {
			this.stepIdx--;
			this.beatTime = 0;
		} else if (this.slideIdx > 0) {
			const prev = SLIDES[this.slideIdx - 1]!;
			this.goToSlide(this.slideIdx - 1, prev.steps - 1, -1);
		}
	}

	async launchSelectedDemo(): Promise<void> {
		if (this.launchingDemo || !this.onLaunchDemo) return;
		const demo = LIVE_DEMOS[this.selectedDemoIdx];
		if (!demo) return;
		this.launchingDemo = true;
		try {
			await this.onLaunchDemo(demo);
			this.completedDemos.add(demo.id);
			if (this.selectedDemoIdx + 1 < LIVE_DEMOS.length) {
				this.selectedDemoIdx++;
			}
		} finally {
			this.launchingDemo = false;
			this.beatTime = 0;
			this.transitionTimer = this.transitionDuration * 0.8;
		}
	}

	handleMouseMove(ev: MouseEvent): void {
		this.mouse.x = ev.x;
		this.mouse.y = ev.y;
		this.mouse.active = true;
		const last = this.mouse.trail[this.mouse.trail.length - 1];
		if (
			!last ||
			Math.abs(last.x - ev.x) + Math.abs(last.y - ev.y) >= 2
		) {
			this.mouse.trail.push({
				x: ev.x,
				y: ev.y,
				t: this.time,
			});
			if (this.mouse.trail.length > 14)
				this.mouse.trail.shift();
		}
	}

	handleMouseDown(ev: MouseEvent): void {
		this.mouse.x = ev.x;
		this.mouse.y = ev.y;
		this.mouse.active = true;
		this.mouse.clickX = ev.x;
		this.mouse.clickY = ev.y;
		this.mouse.clickTime = this.time;

		const h = this.canvas.height || 50;
		const w = this.canvas.width || 160;

		// Clicking bottom progress bar jumps directly to slide
		if (ev.y >= h - 1 && !this.showHelp && !this.showOverview) {
			const frac = clamp(ev.x / Math.max(1, w), 0, 0.999);
			const target = Math.floor(frac * SLIDES.length);
			this.goToSlide(target, 0);
			return;
		}

		// On Demo Launcher slide, clicking a demo card selects it
		if (
			this.currentSlide.isDemoLauncher &&
			!this.showHelp &&
			!this.showOverview
		) {
			const topY = 3;
			const cardH = Math.max(
				5,
				Math.min(
					7,
					Math.floor(
						(h - topY - 7) /
							LIVE_DEMOS.length,
					),
				),
			);
			for (let i = 0; i < LIVE_DEMOS.length; i++) {
				const y0 = topY + 2 + i * (cardH + 1);
				if (ev.y >= y0 && ev.y < y0 + cardH) {
					if (this.selectedDemoIdx === i) {
						void this.launchSelectedDemo();
					} else {
						this.selectedDemoIdx = i;
					}
					return;
				}
			}
		}
	}

	async handleKey(key: KeyEvent): Promise<void> {
		if (this.launchingDemo) return;
		const name = key.name;
		const seq = key.sequence;

		// Close overlays first
		if (name === "escape") {
			if (this.showHelp || this.showOverview) {
				this.showHelp = false;
				this.showOverview = false;
				return;
			}
			this.renderer.destroy();
			return;
		}

		if (seq === "?" || (name === "/" && key.shift)) {
			this.showHelp = !this.showHelp;
			if (this.showHelp) this.showOverview = false;
			return;
		}
		if (name === "g") {
			this.showOverview = !this.showOverview;
			if (this.showOverview) this.showHelp = false;
			return;
		}
		if (name === "q") {
			if (this.showHelp || this.showOverview) {
				this.showHelp = false;
				this.showOverview = false;
				return;
			}
			this.renderer.destroy();
			return;
		}

		if (this.showHelp) {
			this.showHelp = false;
			return;
		}

		if (this.showOverview) {
			if (name === "right" || name === "l") {
				this.slideIdx = clamp(
					this.slideIdx + 1,
					0,
					SLIDES.length - 1,
				);
			} else if (name === "left" || name === "h") {
				this.slideIdx = clamp(
					this.slideIdx - 1,
					0,
					SLIDES.length - 1,
				);
			} else if (name === "down" || name === "j") {
				this.slideIdx = clamp(
					this.slideIdx + 4,
					0,
					SLIDES.length - 1,
				);
			} else if (name === "up" || name === "k") {
				this.slideIdx = clamp(
					this.slideIdx - 4,
					0,
					SLIDES.length - 1,
				);
			} else if (
				name === "return" ||
				name === "enter" ||
				name === "space"
			) {
				this.goToSlide(this.slideIdx, 0);
			}
			return;
		}

		// Demo launcher specific controls
		if (this.currentSlide.isDemoLauncher) {
			if (name === "up" || name === "k") {
				this.selectedDemoIdx =
					(this.selectedDemoIdx +
						LIVE_DEMOS.length -
						1) %
					LIVE_DEMOS.length;
				return;
			}
			if (name === "down" || name === "j") {
				this.selectedDemoIdx =
					(this.selectedDemoIdx + 1) %
					LIVE_DEMOS.length;
				return;
			}
			if (name === "return" || name === "enter") {
				await this.launchSelectedDemo();
				return;
			}
			if (seq >= "1" && seq <= String(LIVE_DEMOS.length)) {
				this.selectedDemoIdx = Number(seq) - 1;
				await this.launchSelectedDemo();
				return;
			}
		}

		// Global presentation navigation
		if (
			name === "right" ||
			name === "l" ||
			name === "space" ||
			name === "return" ||
			name === "enter"
		) {
			this.nextBeat();
		} else if (
			name === "left" ||
			name === "h" ||
			name === "backspace"
		) {
			this.prevBeat();
		} else if (name === "pagedown" || name === "n") {
			if (this.slideIdx + 1 < SLIDES.length)
				this.goToSlide(this.slideIdx + 1, 0, 1);
		} else if (name === "pageup" || name === "p") {
			if (this.slideIdx > 0)
				this.goToSlide(this.slideIdx - 1, 0, -1);
		} else if (name === "home") {
			this.goToSlide(0, 0, -1);
		} else if (name === "end") {
			this.goToSlide(SLIDES.length - 1, 0, 1);
		} else if (name === "r") {
			this.slideTime = 0;
			this.beatTime = 0;
			this.transitionTimer = this.transitionDuration;
		} else if (seq >= "1" && seq <= "9") {
			this.goToSlide(Number(seq) - 1, 0);
		}
	}

	render(buf: OptimizedBuffer): void {
		const w = buf.width;
		const h = buf.height;
		if (w < 20 || h < 10) return;

		const slide = this.currentSlide;
		slide.render({
			buf,
			w,
			h,
			time: this.time,
			slideTime: this.slideTime,
			beatTime: this.beatTime,
			step: this.stepIdx,
			mouse: this.mouse,
			logos: this.logos,
			qr: this.qr,
			selectedDemoIdx: this.selectedDemoIdx,
			completedDemos: this.completedDemos,
		});

		// Render compact 1-line bottom navigation rail
		this.renderFooter(buf, w, h, slide);

		// Render smooth luminous transition curtain when changing slides
		if (this.transitionTimer > 0) {
			const norm =
				1 -
				this.transitionTimer / this.transitionDuration;
			const eased = easeInOutCubic(norm);
			const beamW = Math.max(4, Math.floor(w * 0.08));
			const beamX =
				this.transitionDir === 1
					? Math.round(eased * (w + beamW)) -
						beamW
					: Math.round(
							(1 - eased) *
								(w + beamW),
						) - beamW;
			const fade = Math.sin(norm * Math.PI);
			for (
				let x = Math.max(0, beamX);
				x < Math.min(w, beamX + beamW);
				x++
			) {
				const dist =
					Math.abs(x - (beamX + beamW / 2)) /
					(beamW / 2);
				const strength = (1 - dist) * fade;
				if (strength < 0.15) continue;
				const fg = rgbToRgba(
					lerpRgb(
						slide.accent,
						RGB.white,
						strength * 0.65,
					),
				);
				for (let y = 0; y < h - 1; y++) {
					if ((x + y) % 2 === 0) {
						buf.setCell(
							x,
							y,
							strength > 0.6
								? "▓"
								: "░",
							fg,
							C.crust,
							0,
						);
					}
				}
			}
		}

		if (this.showOverview) this.renderOverviewModal(buf, w, h);
		if (this.showHelp) this.renderHelpModal(buf, w, h);
	}

	private renderFooter(
		buf: OptimizedBuffer,
		w: number,
		h: number,
		slide: SlideDef,
	): void {
		const y = h - 1;
		buf.fillRect(0, y, w, 1, C.crust);

		// Left: slide index + section
		const left = ` ${String(this.slideIdx + 1).padStart(2, "0")}/${SLIDES.length} · ${slide.shortTitle}`;
		drawTextSafe(
			buf,
			left,
			0,
			y,
			rgbToRgba(slide.accent),
			C.crust,
			36,
			1,
		);

		// Step pills if multi-step
		let dotStart = left.length + 2;
		if (slide.steps > 1) {
			for (let s = 0; s < slide.steps; s++) {
				const active = s === this.stepIdx;
				drawTextSafe(
					buf,
					active ? "●" : "○",
					dotStart + s * 2,
					y,
					active ? C.yellow : C.surface2,
					C.crust,
					1,
					active ? 1 : 0,
				);
			}
		}

		// Center: clickable progress bar across all 14 slides
		const centerW = Math.min(SLIDES.length * 2 + 2, w - 74);
		if (centerW >= SLIDES.length) {
			const cx0 = Math.floor((w - SLIDES.length * 2) / 2);
			for (let i = 0; i < SLIDES.length; i++) {
				const isCurr = i === this.slideIdx;
				const passed = i < this.slideIdx;
				const fg = isCurr
					? rgbToRgba(SLIDES[i]!.accent)
					: passed
						? C.overlay1
						: C.surface1;
				buf.setCell(
					cx0 + i * 2,
					y,
					isCurr ? "◆" : passed ? "▪" : "·",
					fg,
					C.crust,
					isCurr ? 1 : 0,
				);
			}
		}

		// Right: compact controls hint
		const right =
			"[←/→] Navegar · [g] Índice · [?] Ajuda · [q] Sair ";
		drawTextSafe(
			buf,
			right,
			w - right.length,
			y,
			C.overlay0,
			C.crust,
			right.length,
		);
	}

	private renderOverviewModal(
		buf: OptimizedBuffer,
		w: number,
		h: number,
	): void {
		const mw = Math.min(w - 8, 112);
		const mh = Math.min(h - 6, 22);
		const mx = Math.floor((w - mw) / 2);
		const my = Math.floor((h - mh) / 2);
		drawRoundedBox(
			buf,
			mx,
			my,
			mw,
			mh,
			C.lavender,
			C.mantle,
			"Índice de Slides · Navegue com setas + Enter",
			C.lavender,
			true,
		);

		const cols = 4;
		const cw = Math.floor((mw - 6) / cols);
		for (let i = 0; i < SLIDES.length; i++) {
			const s = SLIDES[i]!;
			const c = i % cols;
			const r = Math.floor(i / cols);
			const x = mx + 3 + c * cw;
			const y = my + 2 + r * 4;
			if (y + 2 >= my + mh - 1) break;
			const isSel = i === this.slideIdx;
			const bc = isSel ? C.yellow : rgbToRgba(s.accent);
			const bg = isSel ? C.surface0 : C.base;
			drawRoundedBox(
				buf,
				x,
				y,
				cw - 2,
				3,
				bc,
				bg,
				undefined,
				undefined,
				isSel,
			);
			drawTextSafe(
				buf,
				`${String(i + 1).padStart(2, "0")} ${truncate(s.shortTitle, cw - 9)}`,
				x + 2,
				y + 1,
				isSel ? C.yellow : C.text,
				bg,
				cw - 5,
				isSel ? 1 : 0,
			);
		}
		drawCenteredText(
			buf,
			"[Setas] Escolher · [Enter] Ir para slide · [Esc/g] Fechar",
			mx + mw / 2,
			my + mh - 2,
			C.subtext0,
			C.mantle,
			mw - 4,
		);
	}

	private renderHelpModal(
		buf: OptimizedBuffer,
		w: number,
		h: number,
	): void {
		const mw = Math.min(w - 8, 76);
		const mh = 18;
		const mx = Math.floor((w - mw) / 2);
		const my = Math.floor((h - mh) / 2);
		drawRoundedBox(
			buf,
			mx,
			my,
			mw,
			mh,
			C.sky,
			C.mantle,
			"Atalhos da Apresentação",
			C.sky,
			true,
		);

		const rows: Array<[string, string]> = [
			["Espaço / → / l", "Avançar etapa ou próximo slide"],
			[
				"← / h / Backspace",
				"Voltar etapa ou slide anterior",
			],
			[
				"PgDn / n   ·   PgUp / p",
				"Pular diretamente de slide em slide",
			],
			[
				"1 – 9",
				"Pular para slides 1–9 (ou lançar demo no slide 9)",
			],
			["g", "Abrir / fechar grade de índice dos 14 slides"],
			["r", "Reproduzir animação do slide atual"],
			[
				"Mouse (mover / clicar)",
				"Aura reativa, ondas de clique, hover nos grafos e barra",
			],
			[
				"Enter (Slide 9)",
				"Executar demo 60fps ao vivo (retorna ao sair com q)",
			],
			[
				"?   ·   q / Esc",
				"Abrir ajuda · Fechar modal ou encerrar apresentação",
			],
		];
		for (let i = 0; i < rows.length; i++) {
			const [k, desc] = rows[i]!;
			drawTextSafe(
				buf,
				k,
				mx + 3,
				my + 2 + i,
				C.yellow,
				C.mantle,
				26,
				1,
			);
			drawTextSafe(
				buf,
				desc,
				mx + 30,
				my + 2 + i,
				C.text,
				C.mantle,
				mw - 33,
			);
		}
		drawCenteredText(
			buf,
			"Pressione qualquer tecla para fechar",
			mx + mw / 2,
			my + mh - 2,
			C.overlay1,
			C.mantle,
			mw - 4,
		);
	}
}
