// SPDX-License-Identifier: ISC

/**
 * Animated Architecture Graph Engine:
 *  - Crisp card nodes laid out in normalized coordinates (responsive from 120x36 to 200x60+)
 *  - Orthogonal routed edges with directional arrows and slow animated data/control pulses
 *  - Progressive stage reveal (Stage 0 TP Spec -> Stage 1 PMU/2-Pass -> Stage 2 DSL -> Stage 3 Full)
 *  - Focus / Dim path highlighting + mouse hover inspection
 *  - Smooth animated zoom-in overlay displaying syntax-highlighted C23 / .qs snippets
 */

import { type OptimizedBuffer } from "@opentui/core";
import {
	C,
	RGB,
	clamp,
	drawCenteredText,
	drawRoundedBox,
	drawTextSafe,
	easeOutCubic,
	lerpRgb,
	rgbToRgba,
	truncate,
	type MouseState,
	type Rgb,
} from "./palette.ts";

export interface GraphNode {
	id: string;
	icon: string;
	title: string;
	subtitle: string;
	lines: string[];
	accent: Rgb;
	nx: number;
	ny: number;
	nw: number;
	nh: number;
	minStage: number;
	kind: "data" | "control" | "hw" | "build";
	hoverHint: string;
}

export interface GraphEdge {
	id: string;
	from: string;
	to: string;
	fromSide: "left" | "right" | "top" | "bottom";
	toSide: "left" | "right" | "top" | "bottom";
	label?: string;
	accent: Rgb;
	kind: "data" | "control";
	minStage: number;
	/** Offset fraction (-0.3..0.3) along side to prevent overlapping parallel edges. */
	portOffset?: number;
	/** Optional normalized corridor Y (0..1) to route cleanly through open row gutters. */
	corridorY?: number;
}

export interface GraphZoomSpec {
	nodeId: string;
	title: string;
	badge: string;
	lang: "c" | "qs" | "asm";
	lines: readonly string[];
	accent: Rgb;
}

export interface GraphRenderOptions {
	stage: number;
	/** If non-empty, only these node IDs stay bright; all others dim smoothly. */
	focusNodes?: readonly string[];
	focusEdges?: readonly string[];
	zoom?: GraphZoomSpec;
	/** 0..1 animation progress for entering the current beat/stage. */
	beatT: number;
	/** 0..1 animation progress for newly revealed nodes in this stage. */
	revealStage?: number;
	time: number;
	mouse: MouseState;
}

/** Stage 0: Simple baseline architecture directly matching TP Quicksort.pdf. */
export const TP_INITIAL_NODES: readonly GraphNode[] = [
	{
		id: "tp_gen",
		icon: "⊞",
		title: "Gerador de Vetores",
		subtitle: "5 perfis do enunciado",
		lines: [
			"aleatório · ordenado",
			"invertido · repetido",
			"pior caso (fixo)",
		],
		accent: RGB.blue,
		nx: 0.03,
		ny: 0.28,
		nw: 0.2,
		nh: 0.38,
		minStage: 0,
		kind: "data",
		hoverHint: "Massas de teste de 1k a 50k elementos com cópias idênticas",
	},
	{
		id: "tp_sort",
		icon: "⧓",
		title: "3 Variantes Quicksort",
		subtitle: "Implementações obrigatórias",
		lines: [
			"a) Tradicional (recursivo)",
			"b) Híbrido (Insertion < M)",
			"c) Híbrido + Mediana de 3",
		],
		accent: RGB.mauve,
		nx: 0.29,
		ny: 0.28,
		nw: 0.22,
		nh: 0.38,
		minStage: 0,
		kind: "control",
		hoverHint: "Mesma política de pivô entre (a) e (b); mediana de três em (c)",
	},
	{
		id: "tp_measure",
		icon: "⚡",
		title: "Timer + Contadores",
		subtitle: "⚠ Acoplados no mesmo laço?",
		lines: [
			"tempo médio (≥ 5 reps)",
			"comparações entre chaves",
			"trocas / movimentações",
		],
		accent: RGB.peach,
		nx: 0.57,
		ny: 0.14,
		nw: 0.2,
		nh: 0.34,
		minStage: 0,
		kind: "hw",
		hoverHint: "Atenção: contar operações durante a medição de tempo distorce o relógio!",
	},
	{
		id: "tp_check",
		icon: "✓",
		title: "Validador",
		subtitle: "Auditoria pós-ordenação",
		lines: [
			"verifica ordem crescente",
			"registra falhas / estouro",
		],
		accent: RGB.green,
		nx: 0.57,
		ny: 0.56,
		nw: 0.2,
		nh: 0.3,
		minStage: 0,
		kind: "control",
		hoverHint: "Verificação automática obrigatória da saída ordenada",
	},
	{
		id: "tp_out",
		icon: "▤",
		title: "Artigo SBC (LaTeX)",
		subtitle: "Entrega & Defesa",
		lines: [
			"tabelas tempo/ops",
			"gráficos & análise",
			"5–8 páginas (SBC)",
		],
		accent: RGB.teal,
		nx: 0.82,
		ny: 0.28,
		nw: 0.16,
		nh: 0.38,
		minStage: 0,
		kind: "data",
		hoverHint: "Artigo científico reprodutível no modelo da SBC",
	},
];

export const TP_INITIAL_EDGES: readonly GraphEdge[] = [
	{
		id: "e_tp_1",
		from: "tp_gen",
		to: "tp_sort",
		fromSide: "right",
		toSide: "left",
		label: "cópias",
		accent: RGB.blue,
		kind: "data",
		minStage: 0,
	},
	{
		id: "e_tp_2",
		from: "tp_sort",
		to: "tp_measure",
		fromSide: "right",
		toSide: "left",
		label: "métricas",
		accent: RGB.peach,
		kind: "control",
		minStage: 0,
		portOffset: -0.15,
	},
	{
		id: "e_tp_3",
		from: "tp_sort",
		to: "tp_check",
		fromSide: "right",
		toSide: "left",
		label: "saída",
		accent: RGB.green,
		kind: "data",
		minStage: 0,
		portOffset: 0.15,
	},
	{
		id: "e_tp_4",
		from: "tp_measure",
		to: "tp_out",
		fromSide: "right",
		toSide: "left",
		accent: RGB.teal,
		kind: "data",
		minStage: 0,
		portOffset: -0.15,
	},
	{
		id: "e_tp_5",
		from: "tp_check",
		to: "tp_out",
		fromSide: "right",
		toSide: "left",
		accent: RGB.green,
		kind: "control",
		minStage: 0,
		portOffset: 0.15,
	},
];

/** Stages 1..3: Progressive real C23 system architecture (main program + DSL + build system). */
export const FULL_ARCH_NODES: readonly GraphNode[] = [
	// Column 0: Declarative Input & Build System
	{
		id: "qs_files",
		icon: "◫",
		title: "Planos *.qs",
		subtitle: "simulations/*.qs (18 suítes)",
		lines: [
			"host · dataset · variant",
			"benchmark declarativo",
			"calibration · tp · ext · jit",
		],
		accent: RGB.yellow,
		nx: 0.01,
		ny: 0.04,
		nw: 0.21,
		nh: 0.25,
		minStage: 2,
		kind: "data",
		hoverHint: "Reprodutibilidade sem recompilar C: cada campanha vive em um arquivo .qs",
	},
	{
		id: "parser",
		icon: "⑂",
		title: "Flex + Bison",
		subtitle: "parser.l · parser.y · .c",
		lines: [
			"reentrante (api.pure full)",
			"AST + álgebra vetorial",
			"erros estilo GCC (col/lin)",
		],
		accent: RGB.peach,
		nx: 0.01,
		ny: 0.37,
		nw: 0.21,
		nh: 0.26,
		minStage: 2,
		kind: "control",
		hoverHint: "Analisador léxico/sintático puro que compila .qs em QsSimulationPlan",
	},
	{
		id: "build",
		icon: "⚒",
		title: "Makefile & Eng.",
		subtitle: "Clang 23 · C23 · Zig · kcov",
		lines: [
			"-std=c23 -O3 -flto=full",
			"make pgo (LLVM PGO)",
			"make test (Zig) · make cov",
		],
		accent: RGB.overlay1,
		nx: 0.01,
		ny: 0.71,
		nw: 0.21,
		nh: 0.25,
		minStage: 3,
		kind: "build",
		hoverHint: "Pipeline de engenharia: zero asm inline, 22 testes Zig, PGO e cobertura kcov",
	},

	// Column 1: Vector Engine & Hardware Telemetry
	{
		id: "vec",
		icon: "⊞",
		title: "vec.c (Álgebra)",
		subtitle: "xoshiro256** + Operadores",
		lines: [
			"++ concat · ** intercalar",
			"^ blend · ~ inv · |> part",
			"organ_pipe · McIlroy killer",
		],
		accent: RGB.blue,
		nx: 0.26,
		ny: 0.04,
		nw: 0.22,
		nh: 0.25,
		minStage: 1,
		kind: "data",
		hoverHint: "Gera vetores determinísticos e entrega cópias idênticas a cada variante",
	},
	{
		id: "sysinfo",
		icon: "◈",
		title: "sysinfo.c",
		subtitle: "/proc/cpuinfo & /sys/cpu",
		lines: [
			"Ryzen 5 5600X (6c / 12t)",
			"L1d 32K · L2 512K · L3 32M",
			"exporta host_info.{tex,csv}",
		],
		accent: RGB.sky,
		nx: 0.26,
		ny: 0.37,
		nw: 0.22,
		nh: 0.26,
		minStage: 1,
		kind: "hw",
		hoverHint: "Detecta topologia real de caches para dimensionar o buffer de expurgo 2×LLC",
	},
	{
		id: "metrics",
		icon: "⚡",
		title: "metrics.c (PMU)",
		subtitle: "perf_event_open + 2×LLC",
		lines: [
			"CLOCK_MONOTONIC (ns)",
			"cycles · inst · br-miss · L1d",
			"expurgo frio: 64 MiB",
		],
		accent: RGB.red,
		nx: 0.26,
		ny: 0.71,
		nw: 0.22,
		nh: 0.25,
		minStage: 1,
		kind: "hw",
		hoverHint: "Isola ruído do SO (exclude_kernel=1) e força cache frio antes de cada repetição",
	},

	// Column 2: Runner, Dual-Pass Kernel & Dynamic JIT
	{
		id: "runner",
		icon: "◎",
		title: "main.c (2-Pass)",
		subtitle: "Orquestrador de Ensaios",
		lines: [
			"1ª passada: qs_run_clean",
			"2ª passada: qs_run_counted",
			"warmup + N reps + IC 95%",
		],
		accent: RGB.mauve,
		nx: 0.52,
		ny: 0.04,
		nw: 0.23,
		nh: 0.25,
		minStage: 1,
		kind: "control",
		hoverHint: "Elimina o efeito observador separando tempo/PMU da contagem exata de ops",
	},
	{
		id: "kernel",
		icon: "⧓",
		title: "quicksort_kernel.c",
		subtitle: "Núcleo Dual-Pass C23",
		lines: [
			"Hoare · Lomuto · 3-Way · PDQ",
			"Med3 · Ninther · Cutoff M",
			"Tail-Call · Iter · Paralelo",
		],
		accent: RGB.lavender,
		nx: 0.52,
		ny: 0.37,
		nw: 0.23,
		nh: 0.26,
		minStage: 1,
		kind: "control",
		hoverHint: "Compilado estaticamente (fast-path + PGO) E dinamicamente via JIT (.so)",
	},
	{
		id: "jit",
		icon: "❖",
		title: "jit.c (JIT .so/.s)",
		subtitle: "FNV-1a → clang → dlopen",
		lines: [
			"cflags (-O1/-O2/-O3) + pragmas",
			"cache build/jit/<hash>.so",
			"emite .s Intel (-fverbose-asm)",
		],
		accent: RGB.pink,
		nx: 0.52,
		ny: 0.71,
		nw: 0.23,
		nh: 0.25,
		minStage: 3,
		kind: "control",
		hoverHint: "Compila variantes sob demanda e carrega qs_run_clean/counted via dlsym",
	},

	// Column 3: Parallelism, Verification & Report Pipeline
	{
		id: "pool",
		icon: "⫘",
		title: "threadpool.c",
		subtitle: "C23 <threads.h> + Affinity",
		lines: [
			"thrd_t · mtx_t · cnd_t",
			"sched_setaffinity (pinagem)",
			"paralelismo 4t / 6t núcleos",
		],
		accent: RGB.sapphire,
		nx: 0.79,
		ny: 0.04,
		nw: 0.2,
		nh: 0.25,
		minStage: 3,
		kind: "hw",
		hoverHint: "Fixa cada worker a um núcleo físico exclusivo evitando migração entre caches",
	},
	{
		id: "verify",
		icon: "✓",
		title: "Auditoria 64-bit",
		subtitle: "Integridade Pós-Execução",
		lines: [
			"vec_is_sorted() linear",
			"checksum multiconjunto 64b",
			"473/473 configs = 100% OK",
		],
		accent: RGB.green,
		nx: 0.79,
		ny: 0.37,
		nw: 0.2,
		nh: 0.26,
		minStage: 1,
		kind: "control",
		hoverHint: "Garante ordenação estrita e preservação exata dos elementos em toda execução",
	},
	{
		id: "report",
		icon: "▤",
		title: "Dados & Artigo SBC",
		subtitle: "CSV → macros.awk → LaTeX",
		lines: [
			"report/data/*.csv + .s",
			"values.tex (100% auto)",
			"PGFPlots + LuaLaTeX SBC",
		],
		accent: RGB.teal,
		nx: 0.79,
		ny: 0.71,
		nw: 0.2,
		nh: 0.25,
		minStage: 1,
		kind: "data",
		hoverHint: "Zero transcrição manual: CSVs alimentam diretamente gráficos e números do PDF",
	},
];

export const FULL_ARCH_EDGES: readonly GraphEdge[] = [
	// DSL pipeline (Stage 2)
	{
		id: "e_qs_parser",
		from: "qs_files",
		to: "parser",
		fromSide: "bottom",
		toSide: "top",
		label: "DSL",
		accent: RGB.yellow,
		kind: "data",
		minStage: 2,
	},
	{
		id: "e_parser_vec",
		from: "parser",
		to: "vec",
		fromSide: "right",
		toSide: "left",
		label: "AST",
		accent: RGB.peach,
		kind: "data",
		minStage: 2,
		portOffset: -0.2,
	},
	{
		id: "e_parser_runner",
		from: "parser",
		to: "runner",
		fromSide: "top",
		toSide: "bottom",
		label: "plan",
		accent: RGB.mauve,
		kind: "control",
		minStage: 2,
		portOffset: 0.22,
		corridorY: 0.33,
	},

	// Data & HW -> Runner (Stage 1)
	{
		id: "e_vec_runner",
		from: "vec",
		to: "runner",
		fromSide: "right",
		toSide: "left",
		label: "vec",
		accent: RGB.blue,
		kind: "data",
		minStage: 1,
	},
	{
		id: "e_sys_metrics",
		from: "sysinfo",
		to: "metrics",
		fromSide: "bottom",
		toSide: "top",
		label: "LLC",
		accent: RGB.sky,
		kind: "data",
		minStage: 1,
	},
	{
		id: "e_metrics_kernel",
		from: "metrics",
		to: "kernel",
		fromSide: "right",
		toSide: "left",
		label: "PMU",
		accent: RGB.red,
		kind: "control",
		minStage: 1,
	},
	{
		id: "e_runner_kernel",
		from: "runner",
		to: "kernel",
		fromSide: "bottom",
		toSide: "top",
		label: "2-pass",
		accent: RGB.mauve,
		kind: "control",
		minStage: 1,
	},

	// Kernel -> Verify -> Report (Stage 1)
	{
		id: "e_kernel_verify",
		from: "kernel",
		to: "verify",
		fromSide: "right",
		toSide: "left",
		label: "arr",
		accent: RGB.green,
		kind: "data",
		minStage: 1,
	},
	{
		id: "e_verify_report",
		from: "verify",
		to: "report",
		fromSide: "bottom",
		toSide: "top",
		label: "CSV",
		accent: RGB.teal,
		kind: "data",
		minStage: 1,
	},

	// Stage 3 additions: Build, JIT, Threadpool
	{
		id: "e_build_jit",
		from: "build",
		to: "jit",
		fromSide: "top",
		toSide: "top",
		label: "clang",
		accent: RGB.pink,
		kind: "control",
		minStage: 3,
		portOffset: -0.22,
		corridorY: 0.67,
	},
	{
		id: "e_jit_kernel",
		from: "jit",
		to: "kernel",
		fromSide: "top",
		toSide: "bottom",
		label: "dlsym",
		accent: RGB.pink,
		kind: "control",
		minStage: 3,
		portOffset: 0.2,
	},
	{
		id: "e_jit_report",
		from: "jit",
		to: "report",
		fromSide: "right",
		toSide: "left",
		label: ".s",
		accent: RGB.pink,
		kind: "data",
		minStage: 3,
	},
	{
		id: "e_runner_pool",
		from: "runner",
		to: "pool",
		fromSide: "right",
		toSide: "left",
		label: "cpus",
		accent: RGB.sapphire,
		kind: "control",
		minStage: 3,
	},
	{
		id: "e_pool_kernel",
		from: "pool",
		to: "kernel",
		fromSide: "bottom",
		toSide: "right",
		label: "tasks",
		accent: RGB.sapphire,
		kind: "control",
		minStage: 3,
		portOffset: -0.25,
	},
];

interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

function nodeRect(
	node: GraphNode,
	vx: number,
	vy: number,
	vw: number,
	vh: number,
): Rect {
	const x = vx + Math.round(node.nx * vw);
	const y = vy + Math.round(node.ny * vh);
	const w = Math.max(14, Math.round(node.nw * vw));
	const h = Math.max(5, Math.round(node.nh * vh));
	return { x, y, w, h };
}

function anchorPoint(
	r: Rect,
	side: "left" | "right" | "top" | "bottom",
	offset = 0,
): { x: number; y: number } {
	const oy = Math.round(offset * r.h);
	const ox = Math.round(offset * r.w);
	switch (side) {
		case "left":
			return {
				x: r.x - 1,
				y: clamp(
					r.y + Math.floor(r.h / 2) + oy,
					r.y + 1,
					r.y + r.h - 2,
				),
			};
		case "right":
			return {
				x: r.x + r.w,
				y: clamp(
					r.y + Math.floor(r.h / 2) + oy,
					r.y + 1,
					r.y + r.h - 2,
				),
			};
		case "top":
			return {
				x: clamp(
					r.x + Math.floor(r.w / 2) + ox,
					r.x + 2,
					r.x + r.w - 3,
				),
				y: r.y - 1,
			};
		case "bottom":
			return {
				x: clamp(
					r.x + Math.floor(r.w / 2) + ox,
					r.x + 2,
					r.x + r.w - 3,
				),
				y: r.y + r.h,
			};
	}
}

/** Build an orthogonal polyline path as discrete terminal cells from `a` to `b`. */
function buildOrthogonalPath(
	a: { x: number; y: number },
	b: { x: number; y: number },
	fromSide: "left" | "right" | "top" | "bottom",
	toSide: "left" | "right" | "top" | "bottom",
	corridorAbsY?: number,
): Array<{ x: number; y: number }> {
	const waypoints: Array<{ x: number; y: number }> = [a];
	const horizontalFirst = fromSide === "left" || fromSide === "right";
	const horizontalEnd = toSide === "left" || toSide === "right";

	if (corridorAbsY !== undefined) {
		waypoints.push(
			{ x: a.x, y: corridorAbsY },
			{ x: b.x, y: corridorAbsY },
		);
	} else if (horizontalFirst && horizontalEnd) {
		const midX = Math.round((a.x + b.x) / 2);
		waypoints.push({ x: midX, y: a.y }, { x: midX, y: b.y });
	} else if (!horizontalFirst && !horizontalEnd) {
		const midY = Math.round((a.y + b.y) / 2);
		waypoints.push({ x: a.x, y: midY }, { x: b.x, y: midY });
	} else if (horizontalFirst && !horizontalEnd) {
		waypoints.push({ x: b.x, y: a.y });
	} else {
		waypoints.push({ x: a.x, y: b.y });
	}
	waypoints.push(b);

	const cells: Array<{ x: number; y: number }> = [];
	for (let i = 0; i < waypoints.length - 1; i++) {
		const p0 = waypoints[i]!;
		const p1 = waypoints[i + 1]!;
		const dx = Math.sign(p1.x - p0.x);
		const dy = Math.sign(p1.y - p0.y);
		let cx = p0.x;
		let cy = p0.y;
		if (cells.length === 0) cells.push({ x: cx, y: cy });
		let guard = 0;
		while ((cx !== p1.x || cy !== p1.y) && guard < 400) {
			if (cx !== p1.x) cx += dx;
			else if (cy !== p1.y) cy += dy;
			cells.push({ x: cx, y: cy });
			guard++;
		}
	}
	return cells;
}

function segmentGlyph(
	prev: { x: number; y: number } | undefined,
	curr: { x: number; y: number },
	next: { x: number; y: number } | undefined,
): string {
	if (!next && prev) {
		if (curr.x > prev.x) return "▸";
		if (curr.x < prev.x) return "◂";
		if (curr.y > prev.y) return "▾";
		if (curr.y < prev.y) return "▴";
	}
	if (!prev && next) {
		return curr.y === next.y ? "─" : "│";
	}
	if (!prev || !next) return "·";

	const dx1 = curr.x - prev.x;
	const dy1 = curr.y - prev.y;
	const dx2 = next.x - curr.x;
	const dy2 = next.y - curr.y;

	if (dy1 === 0 && dy2 === 0) return "─";
	if (dx1 === 0 && dx2 === 0) return "│";

	// Corners
	const left = dx1 > 0 || dx2 < 0;
	const right = dx1 < 0 || dx2 > 0;
	const up = dy1 > 0 || dy2 < 0;
	const down = dy1 < 0 || dy2 > 0;

	if (right && down) return "┌";
	if (left && down) return "┐";
	if (right && up) return "└";
	if (left && up) return "┘";
	return "┼";
}

function drawSyntaxLine(
	buf: OptimizedBuffer,
	line: string,
	x: number,
	y: number,
	maxW: number,
	lang: "c" | "qs" | "asm",
	bg: typeof C.mantle,
): void {
	const trimmed = line.trimStart();
	// Comments
	if (
		(lang === "asm" && trimmed.startsWith(";")) ||
		(lang !== "asm" && trimmed.startsWith("//"))
	) {
		drawTextSafe(buf, line, x, y, C.overlay1, bg, maxW, 0);
		return;
	}
	// Split inline comments for clean highlighting
	const commentToken = lang === "asm" ? ";" : "//";
	const cIdx = line.indexOf(commentToken);
	const codePart = cIdx >= 0 ? line.slice(0, cIdx) : line;
	const commentPart = cIdx >= 0 ? line.slice(cIdx) : "";

	let cx = x;
	const tokens = codePart.split(/(\s+|[(){}\[\];,.=<>|+\-*^~]+)/);
	const cKeywords = new Set([
		"typedef",
		"struct",
		"const",
		"restrict",
		"bool",
		"void",
		"size_t",
		"uint64_t",
		"int",
		"for",
		"if",
		"return",
		"static",
		"inline",
		"true",
		"false",
	]);
	const qsKeywords = new Set([
		"host",
		"dataset",
		"variant",
		"benchmark",
		"let",
		"true",
		"false",
		"sizes",
		"expr",
		"partition",
		"pivot",
		"cutoff",
		"pin_cpus",
		"cold_cache",
		"repetitions",
		"datasets",
		"variants",
	]);
	const asmInsts = new Set([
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
	const asmRegs = new Set([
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

	for (const tok of tokens) {
		if (!tok) continue;
		const rem = x + maxW - cx;
		if (rem <= 0) break;

		let fg = C.text;
		let attrs = 0;
		if (tok.startsWith('"')) {
			fg = C.green;
		} else if (/^\d+(\.\d+)?$/.test(tok) || /^-\d+$/.test(tok)) {
			fg = C.peach;
		} else if (lang === "c" && cKeywords.has(tok)) {
			fg = C.mauve;
			attrs = 1;
		} else if (lang === "qs" && qsKeywords.has(tok)) {
			fg = C.mauve;
			attrs = 1;
		} else if (
			lang === "qs" &&
			/^(\+\+|\*\*|\^|~|\|>)$/.test(tok)
		) {
			fg = C.yellow;
			attrs = 1;
		} else if (lang === "asm" && tok.startsWith(".LBB")) {
			fg = C.yellow;
			attrs = 1;
		} else if (lang === "asm" && asmInsts.has(tok)) {
			fg =
				tok === "cmove" || tok === "vmovups"
					? C.green
					: tok === "jne"
						? C.red
						: C.blue;
			attrs = 1;
		} else if (lang === "asm" && asmRegs.has(tok)) {
			fg = C.peach;
		} else if (/^Qs[A-Z]/.test(tok)) {
			fg = C.yellow;
		} else if (/^qs_/.test(tok)) {
			fg = C.blue;
		}

		drawTextSafe(buf, tok, cx, y, fg, bg, rem, attrs);
		cx += tok.length;
	}

	if (commentPart && cx < x + maxW) {
		drawTextSafe(
			buf,
			commentPart,
			cx,
			y,
			C.overlay1,
			bg,
			x + maxW - cx,
			0,
		);
	}
}

/**
 * Render the interactive animated architecture graph inside viewport (vx, vy, vw, vh).
 * Returns the currently hovered node hint (if any) for the footer strip.
 */
export function drawArchitectureGraph(
	buf: OptimizedBuffer,
	vx: number,
	vy: number,
	vw: number,
	vh: number,
	opts: GraphRenderOptions,
): string | null {
	const useInitial = opts.stage === 0;
	const nodes = (useInitial ? TP_INITIAL_NODES : FULL_ARCH_NODES).filter(
		(n) => n.minStage <= opts.stage,
	);
	const edges = (useInitial ? TP_INITIAL_EDGES : FULL_ARCH_EDGES).filter(
		(e) => e.minStage <= opts.stage,
	);

	const hasFocus =
		(opts.focusNodes && opts.focusNodes.length > 0) || false;
	const focusNodeSet = new Set(opts.focusNodes ?? []);
	const focusEdgeSet = new Set(opts.focusEdges ?? []);
	const dimAllForZoom = Boolean(opts.zoom);

	const rectMap = new Map<string, Rect>();
	for (const n of nodes) {
		rectMap.set(n.id, nodeRect(n, vx, vy, vw, vh));
	}

	// 1) Draw orthogonal routed edges + slow directional data/control pulses
	for (let ei = 0; ei < edges.length; ei++) {
		const edge = edges[ei]!;
		const rFrom = rectMap.get(edge.from);
		const rTo = rectMap.get(edge.to);
		if (!rFrom || !rTo) continue;

		const isFocused = !hasFocus || focusEdgeSet.has(edge.id);
		const isNew =
			opts.revealStage !== undefined &&
			edge.minStage === opts.revealStage;
		const appear = isNew ? easeOutCubic(opts.beatT) : 1;
		if (appear <= 0.05) continue;

		const a = anchorPoint(
			rFrom,
			edge.fromSide,
			edge.portOffset ?? 0,
		);
		const b = anchorPoint(rTo, edge.toSide, edge.portOffset ?? 0);
		const corridorAbsY =
			edge.corridorY !== undefined
				? vy + Math.round(edge.corridorY * vh)
				: undefined;
		const path = buildOrthogonalPath(
			a,
			b,
			edge.fromSide,
			edge.toSide,
			corridorAbsY,
		);
		if (path.length < 2) continue;

		const dimFactor = dimAllForZoom
			? 0.16
			: isFocused
				? 0.85 * appear
				: 0.18;
		const wireRgb = lerpRgb(
			RGB.base,
			edge.accent,
			dimFactor * 0.62,
		);
		const wireFg = rgbToRgba(wireRgb);

		// Draw static wire segments
		for (let i = 0; i < path.length; i++) {
			const pt = path[i]!;
			if (
				pt.x < vx ||
				pt.x >= vx + vw ||
				pt.y < vy ||
				pt.y >= vy + vh
			)
				continue;
			const glyph = segmentGlyph(
				path[i - 1],
				pt,
				path[i + 1],
			);
			const isArrow = i === path.length - 1;
			const fg = isArrow
				? rgbToRgba(
						lerpRgb(
							RGB.base,
							edge.accent,
							dimAllForZoom
								? 0.22
								: isFocused
									? 1.0
									: 0.25,
						),
					)
				: wireFg;
			buf.setCell(
				pt.x,
				pt.y,
				glyph,
				fg,
				C.base,
				isArrow && isFocused ? 1 : 0,
			);
		}

		// Draw slow animated directional pulses along edge!
		if (!dimAllForZoom && (isFocused || !hasFocus)) {
			const speed = isFocused && hasFocus ? 0.55 : 0.32; // slow, readable flow!
			const pulseCount = path.length > 18 ? 2 : 1;
			for (let p = 0; p < pulseCount; p++) {
				const phase =
					(opts.time * speed +
						ei * 0.19 +
						p / pulseCount) %
					1;
				const idx = Math.floor(
					phase * (path.length - 1),
				);
				// Draw glowing 3-cell comet tail along direction of flow
				for (let tail = 0; tail < 3; tail++) {
					const ti = idx - tail;
					if (ti < 0 || ti >= path.length - 1)
						continue;
					const pt = path[ti]!;
					if (
						pt.x < vx ||
						pt.x >= vx + vw ||
						pt.y < vy ||
						pt.y >= vy + vh
					)
						continue;
					const glow =
						tail === 0
							? 1.0
							: tail === 1
								? 0.68
								: 0.38;
					const pCol = rgbToRgba(
						lerpRgb(
							edge.accent,
							RGB.white,
							tail === 0
								? 0.55
								: 0.15,
						),
					);
					const glyph =
						tail === 0
							? "●"
							: tail === 1
								? "•"
								: segmentGlyph(
										path[
											ti -
												1
										],
										pt,
										path[
											ti +
												1
										],
									);
					buf.setCell(
						pt.x,
						pt.y,
						glyph,
						tail === 2
							? rgbToRgba(
									lerpRgb(
										wireRgb,
										edge.accent,
										glow,
									),
								)
							: pCol,
						C.base,
						tail === 0 ? 1 : 0,
					);
				}
			}
		}

		// Optional compact edge label near midpoint
		if (
			edge.label &&
			!dimAllForZoom &&
			isFocused &&
			path.length >= 4
		) {
			const mid = path[Math.floor(path.length / 2)]!;
			const lx = clamp(
				mid.x - Math.floor(edge.label.length / 2),
				vx + 1,
				vx + vw - edge.label.length - 1,
			);
			const ly = clamp(mid.y, vy, vy + vh - 1);
			drawTextSafe(
				buf,
				edge.label,
				lx,
				ly,
				rgbToRgba(
					lerpRgb(RGB.text, edge.accent, 0.45),
				),
				C.crust,
				edge.label.length,
				0,
			);
		}
	}

	// 2) Draw node cards (with mouse hover highlight and progressive reveal)
	let hoveredHint: string | null = null;
	for (const node of nodes) {
		const r = rectMap.get(node.id)!;
		const isFocused = !hasFocus || focusNodeSet.has(node.id);
		const isNew =
			opts.revealStage !== undefined &&
			node.minStage === opts.revealStage;
		const appear = isNew ? easeOutCubic(opts.beatT) : 1;
		if (appear <= 0.05) continue;

		const isHovered =
			!dimAllForZoom &&
			opts.mouse.active &&
			opts.mouse.x >= r.x &&
			opts.mouse.x < r.x + r.w &&
			opts.mouse.y >= r.y &&
			opts.mouse.y < r.y + r.h;
		if (isHovered)
			hoveredHint = `${node.title}: ${node.hoverHint}`;

		const pulse =
			0.5 + 0.5 * Math.sin(opts.time * 2.1 + r.x * 0.07);
		const activeStrength = dimAllForZoom
			? 0.18
			: isFocused
				? (isHovered ? 1.0 : 0.8 + pulse * 0.16) *
					appear
				: 0.2;

		const borderRgb = lerpRgb(
			RGB.surface0,
			isHovered ? RGB.white : node.accent,
			activeStrength,
		);
		const fillRgb = dimAllForZoom
			? RGB.crust
			: isFocused
				? lerpRgb(
						RGB.mantle,
						node.accent,
						isHovered
							? 0.16
							: 0.08 +
									(isNew
										? (1 -
												appear) *
											0.25
										: 0),
					)
				: RGB.crust;
		const titleRgb = lerpRgb(
			RGB.surface2,
			isHovered ? RGB.white : node.accent,
			activeStrength,
		);
		const subRgb = lerpRgb(
			RGB.surface1,
			RGB.subtext0,
			activeStrength,
		);
		const bodyRgb = lerpRgb(
			RGB.surface1,
			RGB.text,
			activeStrength,
		);

		const fillBg = rgbToRgba(fillRgb);
		const headerTitle = `${node.icon} ${node.title}`;
		drawRoundedBox(
			buf,
			r.x,
			r.y,
			r.w,
			r.h,
			rgbToRgba(borderRgb),
			fillBg,
			headerTitle,
			rgbToRgba(titleRgb),
			(isFocused && hasFocus) || isHovered,
		);

		// Compact category pill on top-right of card border so node role is unmistakable!
		const kindTag =
			node.kind === "hw"
				? "HW"
				: node.kind === "data"
					? "DADOS"
					: node.kind === "build"
						? "BUILD"
						: "EXEC";
		if (r.w > headerTitle.length + kindTag.length + 7) {
			const tagBg = rgbToRgba(
				lerpRgb(
					RGB.crust,
					node.accent,
					activeStrength * 0.85,
				),
			);
			const tagFg =
				dimAllForZoom || (!isFocused && hasFocus)
					? C.surface2
					: C.crust;
			drawTextSafe(
				buf,
				` ${kindTag} `,
				r.x + r.w - kindTag.length - 4,
				r.y,
				tagFg,
				tagBg,
				kindTag.length + 2,
				1,
			);
		}

		// Vertically & horizontally center subtitle + detail lines, reserving bottom row for visual activity bar
		const innerW = r.w - 4;
		const innerH = r.h - 2;
		const hasFooterVis =
			innerH >= node.lines.length + 3 && innerW >= 12;
		const availTextH = innerH - (hasFooterVis ? 2 : 0);
		const textBlockH =
			1 +
			Math.min(
				node.lines.length,
				Math.max(0, availTextH - 1),
			);
		const textTopY =
			r.y +
			1 +
			Math.max(0, Math.floor((availTextH - textBlockH) / 2));
		const cardCx = r.x + r.w / 2;

		if (r.h >= 4 && innerW > 2) {
			drawCenteredText(
				buf,
				node.subtitle,
				cardCx,
				textTopY,
				rgbToRgba(subRgb),
				fillBg,
				innerW,
				0,
			);
		}
		for (let li = 0; li < node.lines.length; li++) {
			const ly = textTopY + 1 + li;
			if (ly >= r.y + r.h - (hasFooterVis ? 2 : 1)) break;
			drawCenteredText(
				buf,
				node.lines[li]!,
				cardCx,
				ly,
				rgbToRgba(bodyRgb),
				fillBg,
				innerW,
				0,
			);
		}

		// Live role-specific visual indicator strip inside bottom of each node card
		if (hasFooterVis && !dimAllForZoom) {
			const visY = r.y + r.h - 2;
			const visW = Math.min(innerW - 2, 24);
			const visX = Math.round(cardCx - visW / 2);
			const visCol = rgbToRgba(
				lerpRgb(
					RGB.surface1,
					node.accent,
					activeStrength * 0.9,
				),
			);
			const dimCol = rgbToRgba(
				lerpRgb(
					RGB.crust,
					node.accent,
					activeStrength * 0.3,
				),
			);
			const phase =
				opts.time *
					(isFocused && hasFocus ? 4.4 : 2.1) +
				r.x * 0.13;

			if (node.kind === "data") {
				const glyphs = [
					"▁",
					"▂",
					"▃",
					"▄",
					"▅",
					"▆",
					"▇",
					"█",
				];
				for (let k = 0; k < visW; k++) {
					const v =
						0.5 +
						0.5 *
							Math.sin(
								k * 0.55 +
									phase,
							);
					const gi = Math.min(
						7,
						Math.floor(v * 8),
					);
					buf.setCell(
						visX + k,
						visY,
						glyphs[gi]!,
						k % 3 === 0 ? visCol : dimCol,
						fillBg,
						0,
					);
				}
			} else if (node.kind === "hw") {
				const head = Math.floor(phase * 2.2) % visW;
				for (let k = 0; k < visW; k++) {
					const d = Math.abs(k - head);
					const ch =
						d === 0
							? "⚡"
							: d === 1
								? "▓"
								: d === 2
									? "▒"
									: "─";
					buf.setCell(
						visX + k,
						visY,
						ch,
						d <= 1 ? visCol : dimCol,
						fillBg,
						d === 0 ? 1 : 0,
					);
				}
			} else if (node.kind === "build") {
				const head = Math.floor(phase * 1.8) % visW;
				for (let k = 0; k < visW; k++) {
					buf.setCell(
						visX + k,
						visY,
						k <= head ? "▰" : "▱",
						k <= head ? visCol : dimCol,
						fillBg,
						0,
					);
				}
			} else {
				const head = Math.floor(phase * 2.4) % visW;
				for (let k = 0; k < visW; k++) {
					const ch =
						k === head
							? "▸"
							: k ===
								  (head -
										1 +
										visW) %
										visW
								? "•"
								: "·";
					buf.setCell(
						visX + k,
						visY,
						ch,
						k === head ? visCol : dimCol,
						fillBg,
						k === head ? 1 : 0,
					);
				}
			}
		}
	}

	// 3) Animated Zoom-In Code/Interface Overlay expanding smoothly from target node!
	if (opts.zoom) {
		const z = opts.zoom;
		const srcRect = rectMap.get(z.nodeId) ?? {
			x: vx + Math.floor(vw * 0.35),
			y: vy + Math.floor(vh * 0.35),
			w: 24,
			h: 8,
		};
		const t = easeOutCubic(clamp(opts.beatT * 1.35, 0, 1));
		const targetW = Math.min(
			vw - 8,
			Math.max(76, Math.round(vw * 0.72)),
		);
		const targetH = Math.min(vh - 4, z.lines.length + 5);
		const targetX = vx + Math.floor((vw - targetW) / 2);
		const targetY = vy + Math.floor((vh - targetH) / 2);

		const curX = Math.round(srcRect.x + (targetX - srcRect.x) * t);
		const curY = Math.round(srcRect.y + (targetY - srcRect.y) * t);
		const curW = Math.max(
			18,
			Math.round(srcRect.w + (targetW - srcRect.w) * t),
		);
		const curH = Math.max(
			5,
			Math.round(srcRect.h + (targetH - srcRect.h) * t),
		);

		// Subtle connecting glow ray from source node corner to modal
		const borderFg = rgbToRgba(
			lerpRgb(
				z.accent,
				RGB.white,
				0.2 + 0.12 * Math.sin(opts.time * 3),
			),
		);
		drawRoundedBox(
			buf,
			curX,
			curY,
			curW,
			curH,
			borderFg,
			C.mantle,
			z.title,
			borderFg,
			true,
		);

		// Badge in top-right of modal header
		if (curW > z.title.length + z.badge.length + 8) {
			const bx = curX + curW - z.badge.length - 4;
			drawTextSafe(
				buf,
				` ${z.badge} `,
				bx,
				curY,
				C.crust,
				rgbToRgba(z.accent),
				z.badge.length + 2,
				1,
			);
		}

		// Render syntax-highlighted code lines once expanded past 35%
		if (t > 0.35) {
			const visibleLines = Math.min(
				z.lines.length,
				curH - 3,
			);
			for (let i = 0; i < visibleLines; i++) {
				const ly = curY + 2 + i;
				if (ly >= curY + curH - 1) break;
				const lineNum =
					String(i + 1).padStart(2, " ") + " │ ";
				drawTextSafe(
					buf,
					lineNum,
					curX + 2,
					ly,
					C.surface2,
					C.mantle,
					6,
					0,
				);
				drawSyntaxLine(
					buf,
					z.lines[i]!,
					curX + 7,
					ly,
					curW - 9,
					z.lang,
					C.mantle,
				);
			}
		}
		return `Zoom em ${z.title} — ${truncate(z.badge, 60)}`;
	}

	return hoveredHint;
}
