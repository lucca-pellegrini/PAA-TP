// SPDX-License-Identifier: ISC

//! Interactive post-run Results Summary Explorer (`--summary`) for `build/libqs_tui.so`.
//!
//! Renders inside the existing alternate-screen session opened by `tui/src/root.zig`
//! using the exact same Catppuccin Mocha palette, double-buffered diff renderer,
//! animated aurora backdrop, Gaussian cursor halo, sparkle trail, and click ripples.
//!
//! Features 3 interactive views switchable by keyboard (`1`/`2`/`3`/`Tab`) or mouse click:
//!   1. Tabela  — Sortable & filterable full-metrics table with detailed inspector card
//!   2. Barras  — Animated gradient horizontal comparison bars with speedup badges
//!   3. Gráfico — High-resolution 2×4 Braille multi-series Log-Log / Linear scaling plot

const std = @import("std");
const root = @import("root.zig");

const Color = root.Color;
const Screen = root.Screen;
const MouseState = root.MouseState;

// ---------------------------------------------------------------------------
// Exact C ABI Mirror of `QsUiSummaryRow` in `include/ui.h`
// ---------------------------------------------------------------------------
pub const QsUiSummaryRow = extern struct {
    benchmark: [64]u8,
    dataset: [64]u8,
    variant: [64]u8,
    partition: [24]u8,
    pivot: [24]u8,
    small_sort: [24]u8,
    execution: [24]u8,
    cutoff: usize,
    threads: usize,
    n: usize,
    repetitions: usize,
    sorted_ok: bool,
    depth_exceeded: bool,
    max_depth: u64,
    comparisons: u64,
    swaps: u64,
    moves: u64,
    mean_ns: f64,
    stddev_ns: f64,
    min_ns: f64,
    max_ns: f64,
    mean_cycles: f64,
    mean_instructions: f64,
    ipc: f64,
    mean_branches: f64,
    mean_branch_misses: f64,
    branch_miss_pct: f64,
    mean_l1d_misses: f64,
    mean_llc_misses: f64,
    jit_hash: u64,
};

fn cSlice(buf: []const u8) []const u8 {
    for (buf, 0..) |b, i| {
        if (b == 0) return buf[0..i];
    }
    return buf;
}

const SERIES_COLORS = [_]Color{
    Color.blue,
    Color.green,
    Color.peach,
    Color.mauve,
    Color.teal,
    Color.yellow,
    Color.red,
    Color.sky,
    Color.lavender,
    Color.sapphire,
};

const ViewTab = enum(u8) {
    table = 0,
    bars = 1,
    plot = 2,
};

const SortMode = enum(u8) {
    original = 0,
    time_asc = 1,
    comps_asc = 2,
    swaps_asc = 3,
    moves_asc = 4,
    ipc_desc = 5,
    brmiss_asc = 6,
    size_asc = 7,

    pub fn label(self: SortMode) []const u8 {
        return switch (self) {
            .original => "Original",
            .time_asc => "Tempo ↑",
            .comps_asc => "Comp. ↑",
            .swaps_asc => "Trocas ↑",
            .moves_asc => "Mov. ↑",
            .ipc_desc => "IPC ↓",
            .brmiss_asc => "BrMiss% ↑",
            .size_asc => "Tam. n ↑",
        };
    }

    pub fn next(self: SortMode) SortMode {
        const n = (@backingInt(self) + 1) % 8;
        return @fromBackingInt(@intCast(n));
    }

    pub fn prev(self: SortMode) SortMode {
        const n = (@backingInt(self) + 7) % 8;
        return @fromBackingInt(@intCast(n));
    }
};

const MetricKind = enum(u8) {
    time_ms = 0,
    comparisons = 1,
    swaps = 2,
    moves = 3,
    ipc = 4,
    branch_miss_pct = 5,
    l1d_misses = 6,

    pub fn label(self: MetricKind) []const u8 {
        return switch (self) {
            .time_ms => "Tempo (ms)",
            .comparisons => "Comparações",
            .swaps => "Trocas",
            .moves => "Movimentações",
            .ipc => "IPC",
            .branch_miss_pct => "Branch Miss %",
            .l1d_misses => "Faltas L1d",
        };
    }

    pub fn higherIsBetter(self: MetricKind) bool {
        return self == .ipc;
    }

    pub fn valueOf(self: MetricKind, r: *const QsUiSummaryRow) f64 {
        return switch (self) {
            .time_ms => r.mean_ns / 1_000_000.0,
            .comparisons => @floatFromInt(r.comparisons),
            .swaps => @floatFromInt(r.swaps),
            .moves => @floatFromInt(r.moves),
            .ipc => r.ipc,
            .branch_miss_pct => r.branch_miss_pct,
            .l1d_misses => r.mean_l1d_misses,
        };
    }

    pub fn fmtValue(self: MetricKind, buf: []u8, r: *const QsUiSummaryRow) []const u8 {
        return switch (self) {
            .time_ms => root.fmtDurationNs(buf, r.mean_ns),
            .comparisons => root.fmtGroupedU64(buf, r.comparisons),
            .swaps => root.fmtGroupedU64(buf, r.swaps),
            .moves => root.fmtGroupedU64(buf, r.moves),
            .ipc => std.fmt.bufPrint(buf, "{d:.2}", .{r.ipc}) catch "0.00",
            .branch_miss_pct => std.fmt.bufPrint(buf, "{d:.2}%", .{r.branch_miss_pct}) catch "0%",
            .l1d_misses => root.fmtGroupedU64(buf, @intFromFloat(@max(@as(f64, 0.0), r.mean_l1d_misses))),
        };
    }

    pub fn fmtAxis(self: MetricKind, buf: []u8, val: f64) []const u8 {
        return switch (self) {
            .time_ms => root.fmtDurationNs(buf, val * 1_000_000.0),
            .ipc => std.fmt.bufPrint(buf, "{d:.2}", .{val}) catch "0",
            .branch_miss_pct => std.fmt.bufPrint(buf, "{d:.1}%", .{val}) catch "0%",
            .comparisons, .swaps, .moves, .l1d_misses => fmtCompactNum(buf, val),
        };
    }

    pub fn next(self: MetricKind) MetricKind {
        return @fromBackingInt(@intCast((@backingInt(self) + 1) % 7));
    }

    pub fn prev(self: MetricKind) MetricKind {
        return @fromBackingInt(@intCast((@backingInt(self) + 6) % 7));
    }
};

fn fmtCompactNum(buf: []u8, v: f64) []const u8 {
    if (v >= 1_000_000_000.0) return std.fmt.bufPrint(buf, "{d:.2}G", .{v / 1_000_000_000.0}) catch "—";
    if (v >= 1_000_000.0) return std.fmt.bufPrint(buf, "{d:.2}M", .{v / 1_000_000.0}) catch "—";
    if (v >= 10_000.0) return std.fmt.bufPrint(buf, "{d:.1}k", .{v / 1_000.0}) catch "—";
    if (v >= 100.0) return std.fmt.bufPrint(buf, "{d:.0}", .{v}) catch "—";
    return std.fmt.bufPrint(buf, "{d:.1}", .{v}) catch "—";
}

fn fmtCompactSize(buf: []u8, n: usize) []const u8 {
    if (n >= 1_000_000_000 and n % 1_000_000_000 == 0) return std.fmt.bufPrint(buf, "{d}G", .{n / 1_000_000_000}) catch "—";
    if (n >= 1_000_000 and n % 1_000_000 == 0) return std.fmt.bufPrint(buf, "{d}M", .{n / 1_000_000}) catch "—";
    if (n >= 1_000 and n % 1_000 == 0) return std.fmt.bufPrint(buf, "{d}k", .{n / 1_000}) catch "—";
    return root.fmtGroupedU64(buf, n);
}

// ---------------------------------------------------------------------------
// Hitbox & Interactive Explorer State
// ---------------------------------------------------------------------------
const Rect = struct {
    x: usize = 0,
    y: usize = 0,
    w: usize = 0,
    h: usize = 0,

    pub fn contains(self: Rect, px: usize, py: usize) bool {
        return self.w > 0 and self.h > 0 and px >= self.x and px < self.x + self.w and py >= self.y and py < self.y + self.h;
    }
};

const MAX_UNIQUES = 64;

const ExplorerState = struct {
    rows: []const QsUiSummaryRow,
    tab: ViewTab = .table,

    // Unique datasets, sizes, and variants discovered from `rows`
    datasets: [MAX_UNIQUES][]const u8 = undefined,
    n_datasets: usize = 0,
    sizes: [MAX_UNIQUES]usize = undefined,
    n_sizes: usize = 0,
    variants: [MAX_UNIQUES][]const u8 = undefined,
    n_variants: usize = 0,

    // View controls
    table_ds_filter: usize = 0, // 0 = Todos, 1..n_datasets = specific dataset
    sort_mode: SortMode = .original,
    table_sel: usize = 0,
    table_scroll: usize = 0,

    chart_ds_idx: usize = 0, // 0..n_datasets-1
    bar_size_idx: usize = 0, // index into current dataset's unique sizes
    bar_sel: usize = 0,
    bar_sort_ranked: bool = true,
    metric: MetricKind = .time_ms,
    plot_log_scale: bool = true,
    variant_hidden: [MAX_UNIQUES]bool = @splat(false),

    // Animation timestamps
    start_ns: u64 = 0,
    anim_origin_s: f32 = 0.0,
    quit: bool = false,

    // Filtered/sorted indices for Table view
    view_indices: []usize,
    view_count: usize = 0,

    // Dynamic hitboxes populated during render for crisp click reactivity
    tab_rects: [3]Rect = @splat(.{}),
    pill_ds_rect: Rect = .{},
    pill_aux1_rect: Rect = .{}, // Sort in table, Size in bars, Scale in plot
    pill_aux2_rect: Rect = .{}, // Metric in bars/plot
    pill_aux3_rect: Rect = .{}, // Ranking toggle in bars
    quit_rect: Rect = .{},
    table_body_rect: Rect = .{},
    bar_row_rects: [MAX_UNIQUES]Rect = @splat(.{}),
    bar_row_count: usize = 0,
    legend_rects: [MAX_UNIQUES]Rect = @splat(.{}),
    legend_var_idx: [MAX_UNIQUES]usize = @splat(0),
    legend_count: usize = 0,
    plot_area_rect: Rect = .{},

    pub fn init(alloc: std.mem.Allocator, rows: []const QsUiSummaryRow) !ExplorerState {
        const indices = try alloc.alloc(usize, rows.len);
        var st = ExplorerState{
            .rows = rows,
            .start_ns = root.getMonotonicNs(),
            .view_indices = indices,
        };
        st.discoverUniques();
        st.rebuildTableView();
        // Default bar_size_idx to the largest size available in dataset 0 (usually most informative!)
        var ds_sizes: [MAX_UNIQUES]usize = undefined;
        const n_ds_sz = st.collectDatasetSizes(st.chart_ds_idx, &ds_sizes);
        if (n_ds_sz > 0) st.bar_size_idx = n_ds_sz - 1;
        return st;
    }

    pub fn deinit(self: *ExplorerState, alloc: std.mem.Allocator) void {
        alloc.free(self.view_indices);
    }

    fn discoverUniques(self: *ExplorerState) void {
        for (self.rows) |*r| {
            const ds = cSlice(&r.dataset);
            var found_ds = false;
            for (self.datasets[0..self.n_datasets]) |d| {
                if (std.mem.eql(u8, d, ds)) {
                    found_ds = true;
                    break;
                }
            }
            if (!found_ds and self.n_datasets < MAX_UNIQUES) {
                self.datasets[self.n_datasets] = ds;
                self.n_datasets += 1;
            }

            var found_sz = false;
            for (self.sizes[0..self.n_sizes]) |s| {
                if (s == r.n) {
                    found_sz = true;
                    break;
                }
            }
            if (!found_sz and self.n_sizes < MAX_UNIQUES) {
                self.sizes[self.n_sizes] = r.n;
                self.n_sizes += 1;
            }

            const vname = cSlice(&r.variant);
            var found_v = false;
            for (self.variants[0..self.n_variants]) |v| {
                if (std.mem.eql(u8, v, vname)) {
                    found_v = true;
                    break;
                }
            }
            if (!found_v and self.n_variants < MAX_UNIQUES) {
                self.variants[self.n_variants] = vname;
                self.n_variants += 1;
            }
        }
        // Sort global sizes ascending
        if (self.n_sizes > 1) {
            std.mem.sort(usize, self.sizes[0..self.n_sizes], {}, std.sort.asc(usize));
        }
    }

    pub fn variantIndex(self: *const ExplorerState, name: []const u8) usize {
        for (self.variants[0..self.n_variants], 0..) |v, i| {
            if (std.mem.eql(u8, v, name)) return i;
        }
        return 0;
    }

    pub fn collectDatasetSizes(self: *const ExplorerState, ds_idx: usize, out: *[MAX_UNIQUES]usize) usize {
        if (ds_idx >= self.n_datasets) return 0;
        const target = self.datasets[ds_idx];
        var cnt: usize = 0;
        for (self.rows) |*r| {
            if (!std.mem.eql(u8, cSlice(&r.dataset), target)) continue;
            var dup = false;
            for (out[0..cnt]) |s| {
                if (s == r.n) {
                    dup = true;
                    break;
                }
            }
            if (!dup and cnt < MAX_UNIQUES) {
                out[cnt] = r.n;
                cnt += 1;
            }
        }
        if (cnt > 1) std.mem.sort(usize, out[0..cnt], {}, std.sort.asc(usize));
        return cnt;
    }

    pub fn triggerAnim(self: *ExplorerState, now_s: f32) void {
        self.anim_origin_s = now_s;
    }

    pub fn animEase(self: *const ExplorerState, now_s: f32) f32 {
        const dt = @max(@as(f32, 0.0), now_s - self.anim_origin_s);
        const u = @min(@as(f32, 1.0), dt / 0.36);
        // Smooth cubic ease-out: 1 - (1 - u)^3
        const inv = 1.0 - u;
        return 1.0 - inv * inv * inv;
    }

    pub fn rebuildTableView(self: *ExplorerState) void {
        var cnt: usize = 0;
        for (self.rows, 0..) |*r, idx| {
            if (self.table_ds_filter > 0 and self.table_ds_filter <= self.n_datasets) {
                if (!std.mem.eql(u8, cSlice(&r.dataset), self.datasets[self.table_ds_filter - 1])) continue;
            }
            self.view_indices[cnt] = idx;
            cnt += 1;
        }
        self.view_count = cnt;

        if (self.sort_mode != .original and cnt > 1) {
            const Ctx = struct {
                rows: []const QsUiSummaryRow,
                mode: SortMode,
                pub fn lessThan(c: @This(), a: usize, b: usize) bool {
                    const ra = &c.rows[a];
                    const rb = &c.rows[b];
                    return switch (c.mode) {
                        .original => a < b,
                        .time_asc => ra.mean_ns < rb.mean_ns,
                        .comps_asc => ra.comparisons < rb.comparisons,
                        .swaps_asc => ra.swaps < rb.swaps,
                        .moves_asc => ra.moves < rb.moves,
                        .ipc_desc => ra.ipc > rb.ipc,
                        .brmiss_asc => ra.branch_miss_pct < rb.branch_miss_pct,
                        .size_asc => if (ra.n != rb.n) ra.n < rb.n else ra.mean_ns < rb.mean_ns,
                    };
                }
            };
            std.mem.sort(usize, self.view_indices[0..cnt], Ctx{ .rows = self.rows, .mode = self.sort_mode }, Ctx.lessThan);
        }

        if (self.view_count == 0) {
            self.table_sel = 0;
            self.table_scroll = 0;
        } else if (self.table_sel >= self.view_count) {
            self.table_sel = self.view_count - 1;
        }
    }

    pub fn groupMinMaxTime(self: *const ExplorerState, row: *const QsUiSummaryRow) struct { min_ns: f64, max_ns: f64 } {
        const ds = cSlice(&row.dataset);
        var gmin: f64 = std.math.inf(f64);
        var gmax: f64 = 0.0;
        for (self.rows) |*r| {
            if (r.n == row.n and std.mem.eql(u8, cSlice(&r.dataset), ds)) {
                if (r.mean_ns < gmin) gmin = r.mean_ns;
                if (r.mean_ns > gmax) gmax = r.mean_ns;
            }
        }
        if (gmin == std.math.inf(f64)) gmin = row.mean_ns;
        if (gmax <= 0.0) gmax = row.mean_ns;
        return .{ .min_ns = gmin, .max_ns = gmax };
    }
};

// ---------------------------------------------------------------------------
// Unified Non-Blocking Keyboard + SGR Mouse Input Parser
// ---------------------------------------------------------------------------
const InputPoller = struct {
    buf: [512]u8 = undefined,
    len: usize = 0,

    pub fn poll(self: *InputPoller, st: *ExplorerState, mouse: *MouseState, now_s: f32) void {
        var pfd = [_]std.c.pollfd{.{ .fd = 0, .events = std.c.POLL.IN, .revents = 0 }};
        while (std.c.poll(&pfd, 1, 0) > 0 and (pfd[0].revents & std.c.POLL.IN) != 0) {
            if (self.len >= self.buf.len) self.len = 0;
            const n = std.c.read(0, @ptrCast(&self.buf[self.len]), self.buf.len - self.len);
            if (n <= 0) break;
            self.len += @intCast(n);
            self.parse(st, mouse, now_s);
        }
    }

    fn parse(self: *InputPoller, st: *ExplorerState, mouse: *MouseState, now_s: f32) void {
        var i: usize = 0;
        while (i < self.len) {
            const b = self.buf[i];
            if (b == 0x1b) {
                if (i + 1 >= self.len) {
                    // Bare Escape key -> quit!
                    st.quit = true;
                    i += 1;
                    continue;
                }
                if (self.buf[i + 1] == '[') {
                    if (i + 2 < self.len and self.buf[i + 2] == '<') {
                        // SGR mouse: \x1b[<btn;x;yM or m
                        var j = i + 3;
                        var nums = [_]u32{ 0, 0, 0 };
                        var field: usize = 0;
                        var valid = false;
                        var final_ch: u8 = 0;
                        while (j < self.len) : (j += 1) {
                            const ch = self.buf[j];
                            if (ch >= '0' and ch <= '9') {
                                if (field < 3) nums[field] = nums[field] *| 10 +| (ch - '0');
                            } else if (ch == ';') {
                                field += 1;
                            } else if (ch == 'M' or ch == 'm') {
                                final_ch = ch;
                                valid = (field == 2);
                                j += 1;
                                break;
                            } else {
                                break;
                            }
                        }
                        if (final_ch == 0 and j == self.len) {
                            const rem = self.len - i;
                            std.mem.copyForwards(u8, self.buf[0..rem], self.buf[i..self.len]);
                            self.len = rem;
                            return;
                        }
                        if (valid) {
                            const btn = nums[0];
                            const mx_u: usize = if (nums[1] > 0) @intCast(nums[1] - 1) else 0;
                            const my_u: usize = if (nums[2] > 0) @intCast(nums[2] - 1) else 0;
                            const mx: f32 = @floatFromInt(mx_u);
                            const my: f32 = @floatFromInt(my_u);
                            const moved = !mouse.active or @abs(mx - mouse.x) + @abs(my - mouse.y) >= 1.5;
                            mouse.x = mx;
                            mouse.y = my;
                            mouse.active = true;
                            if (moved) mouse.pushTrail(mx, my, now_s);

                            if (final_ch == 'M' and (btn & 64) != 0) {
                                // Wheel scroll up (64) / down (65)
                                const scroll_up = (btn & 1) == 0;
                                handleScroll(st, scroll_up, now_s);
                            } else if (final_ch == 'M' and (btn & 32) == 0 and (btn & 64) == 0) {
                                // Click!
                                mouse.click_x = mx;
                                mouse.click_y = my;
                                mouse.click_t = now_s;
                                handleClick(st, mx_u, my_u, now_s);
                            }
                        }
                        i = j;
                        continue;
                    }
                    // CSI keyboard sequences
                    if (i + 2 < self.len) {
                        const c2 = self.buf[i + 2];
                        switch (c2) {
                            'A' => {
                                handleMoveVertical(st, -1, now_s);
                                i += 3;
                                continue;
                            },
                            'B' => {
                                handleMoveVertical(st, 1, now_s);
                                i += 3;
                                continue;
                            },
                            'C' => {
                                handleMoveHorizontal(st, 1, now_s);
                                i += 3;
                                continue;
                            },
                            'D' => {
                                handleMoveHorizontal(st, -1, now_s);
                                i += 3;
                                continue;
                            },
                            'Z' => { // Shift+Tab
                                const cur = @backingInt(st.tab);
                                st.tab = @fromBackingInt(@intCast((cur + 2) % 3));
                                st.triggerAnim(now_s);
                                i += 3;
                                continue;
                            },
                            'H' => { // Home
                                st.table_sel = 0;
                                st.table_scroll = 0;
                                i += 3;
                                continue;
                            },
                            'F' => { // End
                                if (st.view_count > 0) st.table_sel = st.view_count - 1;
                                i += 3;
                                continue;
                            },
                            '5', '6' => { // PgUp / PgDn (\x1b[5~ / \x1b[6~)
                                if (i + 3 < self.len and self.buf[i + 3] == '~') {
                                    handleMoveVertical(st, if (c2 == '5') -8 else 8, now_s);
                                    i += 4;
                                    continue;
                                }
                            },
                            else => {},
                        }
                    }
                }
                i += 1;
                continue;
            }

            // Single-byte keys
            switch (b) {
                'q', 'Q', 3 => st.quit = true, // q / Ctrl+C
                '1' => {
                    st.tab = .table;
                    st.triggerAnim(now_s);
                },
                '2' => {
                    st.tab = .bars;
                    st.triggerAnim(now_s);
                },
                '3' => {
                    st.tab = .plot;
                    st.triggerAnim(now_s);
                },
                '\t' => {
                    st.tab = @fromBackingInt(@intCast((@backingInt(st.tab) + 1) % 3));
                    st.triggerAnim(now_s);
                },
                'j' => handleMoveVertical(st, 1, now_s),
                'k' => handleMoveVertical(st, -1, now_s),
                'h' => handleMoveHorizontal(st, -1, now_s),
                'l' => {
                    if (st.tab == .plot) {
                        st.plot_log_scale = !st.plot_log_scale;
                        st.triggerAnim(now_s);
                    } else {
                        handleMoveHorizontal(st, 1, now_s);
                    }
                },
                'd' => cycleDataset(st, 1, now_s),
                'D' => cycleDataset(st, -1, now_s),
                'n' => cycleSize(st, 1, now_s),
                'N' => cycleSize(st, -1, now_s),
                'm' => {
                    st.metric = st.metric.next();
                    st.triggerAnim(now_s);
                },
                'M' => {
                    st.metric = st.metric.prev();
                    st.triggerAnim(now_s);
                },
                's' => {
                    if (st.tab == .table) {
                        st.sort_mode = st.sort_mode.next();
                        st.rebuildTableView();
                    } else if (st.tab == .bars) {
                        st.bar_sort_ranked = !st.bar_sort_ranked;
                        st.triggerAnim(now_s);
                    }
                },
                'S' => {
                    if (st.tab == .table) {
                        st.sort_mode = st.sort_mode.prev();
                        st.rebuildTableView();
                    } else if (st.tab == .bars) {
                        st.bar_sort_ranked = !st.bar_sort_ranked;
                        st.triggerAnim(now_s);
                    }
                },
                'r', 'R' => {
                    @memset(&st.variant_hidden, false);
                    st.triggerAnim(now_s);
                },
                'g' => {
                    st.table_sel = 0;
                    st.table_scroll = 0;
                },
                'G' => {
                    if (st.view_count > 0) st.table_sel = st.view_count - 1;
                },
                else => {},
            }
            i += 1;
        }
        self.len = 0;
    }
};

fn cycleDataset(st: *ExplorerState, delta: i32, now_s: f32) void {
    if (st.tab == .table) {
        const total = st.n_datasets + 1;
        if (total == 0) return;
        const cur: i32 = @intCast(st.table_ds_filter);
        const next: usize = @intCast(@mod(cur + delta, @as(i32, @intCast(total))));
        st.table_ds_filter = next;
        st.table_sel = 0;
        st.table_scroll = 0;
        st.rebuildTableView();
    } else {
        if (st.n_datasets == 0) return;
        const cur: i32 = @intCast(st.chart_ds_idx);
        const next: usize = @intCast(@mod(cur + delta, @as(i32, @intCast(st.n_datasets))));
        st.chart_ds_idx = next;
        var szs: [MAX_UNIQUES]usize = undefined;
        const nsz = st.collectDatasetSizes(st.chart_ds_idx, &szs);
        st.bar_size_idx = if (nsz > 0) nsz - 1 else 0;
        st.bar_sel = 0;
        st.triggerAnim(now_s);
    }
}

fn cycleSize(st: *ExplorerState, delta: i32, now_s: f32) void {
    var szs: [MAX_UNIQUES]usize = undefined;
    const nsz = st.collectDatasetSizes(st.chart_ds_idx, &szs);
    if (nsz <= 1) return;
    const cur: i32 = @intCast(@min(st.bar_size_idx, nsz - 1));
    st.bar_size_idx = @intCast(@mod(cur + delta, @as(i32, @intCast(nsz))));
    st.triggerAnim(now_s);
}

fn handleMoveVertical(st: *ExplorerState, delta: i32, now_s: f32) void {
    if (st.tab == .table) {
        if (st.view_count == 0) return;
        const cur: i32 = @intCast(st.table_sel);
        const max_i: i32 = @intCast(st.view_count - 1);
        st.table_sel = @intCast(@max(@as(i32, 0), @min(max_i, cur + delta)));
    } else if (st.tab == .bars) {
        if (st.bar_row_count == 0) return;
        const cur: i32 = @intCast(st.bar_sel);
        const max_i: i32 = @intCast(st.bar_row_count - 1);
        st.bar_sel = @intCast(@max(@as(i32, 0), @min(max_i, cur + delta)));
    } else {
        cycleDataset(st, if (delta > 0) 1 else -1, now_s);
    }
}

fn handleMoveHorizontal(st: *ExplorerState, delta: i32, now_s: f32) void {
    if (st.tab == .bars) {
        cycleSize(st, delta, now_s);
    } else if (st.tab == .plot) {
        st.metric = if (delta > 0) st.metric.next() else st.metric.prev();
        st.triggerAnim(now_s);
    } else {
        st.sort_mode = if (delta > 0) st.sort_mode.next() else st.sort_mode.prev();
        st.rebuildTableView();
    }
}

fn handleScroll(st: *ExplorerState, up: bool, now_s: f32) void {
    if (st.tab == .table) {
        handleMoveVertical(st, if (up) -2 else 2, now_s);
    } else if (st.tab == .bars) {
        handleMoveVertical(st, if (up) -1 else 1, now_s);
    } else {
        cycleDataset(st, if (up) -1 else 1, now_s);
    }
}

fn handleClick(st: *ExplorerState, x: usize, y: usize, now_s: f32) void {
    if (st.quit_rect.contains(x, y)) {
        st.quit = true;
        return;
    }
    for (st.tab_rects, 0..) |r, idx| {
        if (r.contains(x, y)) {
            st.tab = @fromBackingInt(@intCast(idx));
            st.triggerAnim(now_s);
            return;
        }
    }
    if (st.pill_ds_rect.contains(x, y)) {
        cycleDataset(st, 1, now_s);
        return;
    }
    if (st.pill_aux1_rect.contains(x, y)) {
        if (st.tab == .table) {
            st.sort_mode = st.sort_mode.next();
            st.rebuildTableView();
        } else if (st.tab == .bars) {
            cycleSize(st, 1, now_s);
        } else {
            st.plot_log_scale = !st.plot_log_scale;
            st.triggerAnim(now_s);
        }
        return;
    }
    if (st.pill_aux2_rect.contains(x, y)) {
        if (st.tab == .bars or st.tab == .plot) {
            st.metric = st.metric.next();
            st.triggerAnim(now_s);
        }
        return;
    }
    if (st.pill_aux3_rect.contains(x, y)) {
        if (st.tab == .bars) {
            st.bar_sort_ranked = !st.bar_sort_ranked;
            st.triggerAnim(now_s);
        }
        return;
    }

    if (st.tab == .table and st.table_body_rect.contains(x, y)) {
        const rel = y - st.table_body_rect.y;
        const idx = st.table_scroll + rel;
        if (idx < st.view_count) {
            st.table_sel = idx;
        }
        return;
    }

    if (st.tab == .bars) {
        var i: usize = 0;
        while (i < st.bar_row_count) : (i += 1) {
            if (st.bar_row_rects[i].contains(x, y)) {
                st.bar_sel = i;
                return;
            }
        }
    }

    if (st.tab == .plot) {
        var i: usize = 0;
        while (i < st.legend_count) : (i += 1) {
            if (st.legend_rects[i].contains(x, y)) {
                const vi = st.legend_var_idx[i];
                if (vi < MAX_UNIQUES) {
                    st.variant_hidden[vi] = !st.variant_hidden[vi];
                }
                return;
            }
        }
    }
}

// ---------------------------------------------------------------------------
// High-Resolution 2×4 Braille Canvas for Multi-Series XY Scaling Plots
// ---------------------------------------------------------------------------
const MAX_PLOT_W = 140;
const MAX_PLOT_H = 44;

const BrailleCanvas = struct {
    w: usize,
    h: usize,
    bits: [MAX_PLOT_W * MAX_PLOT_H]u8 = @splat(0),
    col_idx: [MAX_PLOT_W * MAX_PLOT_H]u8 = @splat(0),
    has_color: [MAX_PLOT_W * MAX_PLOT_H]bool = @splat(false),

    pub fn init(w: usize, h: usize) BrailleCanvas {
        return .{
            .w = @min(w, @as(usize, MAX_PLOT_W)),
            .h = @min(h, @as(usize, MAX_PLOT_H)),
        };
    }

    pub fn setDot(self: *BrailleCanvas, px: isize, py: isize, color_slot: u8) void {
        if (px < 0 or py < 0) return;
        const ux: usize = @intCast(px);
        const uy: usize = @intCast(py);
        const cx = ux / 2;
        const cy = uy / 4;
        if (cx >= self.w or cy >= self.h) return;
        const sub_x = ux % 2;
        const sub_y = uy % 4;
        // Standard Unicode Braille dot bit mapping:
        // (0,0)=0x01, (0,1)=0x02, (0,2)=0x04, (0,3)=0x40
        // (1,0)=0x08, (1,1)=0x10, (1,2)=0x20, (1,3)=0x80
        const bit: u8 = if (sub_x == 0) switch (sub_y) {
            0 => 0x01,
            1 => 0x02,
            2 => 0x04,
            else => 0x40,
        } else switch (sub_y) {
            0 => 0x08,
            1 => 0x10,
            2 => 0x20,
            else => 0x80,
        };
        const idx = cy * self.w + cx;
        self.bits[idx] |= bit;
        self.col_idx[idx] = color_slot;
        self.has_color[idx] = true;
    }

    pub fn drawLine(self: *BrailleCanvas, x0_in: isize, y0_in: isize, x1: isize, y1: isize, color_slot: u8) void {
        var x0 = x0_in;
        var y0 = y0_in;
        const dx: isize = @intCast(@abs(x1 - x0));
        const sx: isize = if (x0 < x1) 1 else -1;
        const dy: isize = -@as(isize, @intCast(@abs(y1 - y0)));
        const sy: isize = if (y0 < y1) 1 else -1;
        var err = dx + dy;
        var steps: usize = 0;
        while (steps < 2000) : (steps += 1) {
            self.setDot(x0, y0, color_slot);
            if (x0 == x1 and y0 == y1) break;
            const e2 = 2 * err;
            if (e2 >= dy) {
                err += dy;
                x0 += sx;
            }
            if (e2 <= dx) {
                err += dx;
                y0 += sy;
            }
        }
    }
};

// ---------------------------------------------------------------------------
// Main Explorer Rendering
// ---------------------------------------------------------------------------
fn renderBackground(scr: *Screen, w: usize, h: usize, time_s: f32, mouse: *const MouseState) void {
    var y: usize = 0;
    while (y < h) : (y += 1) {
        var x: usize = 0;
        while (x < w) : (x += 1) {
            const bg = root.sampleBg(x, y, w, h, time_s, mouse);
            scr.setCell(x, y, ' ', Color.text, bg, false);
        }
    }

    // Drifting ambient particles deflected gently by mouse cursor
    const PARTICLE_CPS = [_]u21{ '·', '•', '◦', '∘', '✦', '✧' };
    var p: usize = 0;
    while (p < 20) : (p += 1) {
        const pf: f32 = @floatFromInt(p);
        const speed_x: f32 = 2.0 + @mod(pf * 1.17, 3.8);
        const speed_y: f32 = 0.55 + @mod(pf * 0.67, 1.4);
        var px_f = @mod(pf * 19.3 + time_s * speed_x, @as(f32, @floatFromInt(w)));
        var py_f = @mod(pf * 7.7 + time_s * speed_y + @sin(time_s * 0.9 + pf) * 2.2, @as(f32, @floatFromInt(h)));
        if (mouse.active) {
            const ddx = px_f - mouse.x;
            const ddy = (py_f - mouse.y) * 1.9;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 > 0.5 and d2 < 240.0) {
                const push = (1.0 - d2 / 240.0) * 3.0 / @sqrt(d2);
                px_f = @mod(px_f + ddx * push + @as(f32, @floatFromInt(w)), @as(f32, @floatFromInt(w)));
                py_f = @mod(py_f + ddy * push * 0.5 + @as(f32, @floatFromInt(h)), @as(f32, @floatFromInt(h)));
            }
        }
        const px: usize = @min(w - 1, @as(usize, @intFromFloat(@max(@as(f32, 0.0), px_f))));
        const py: usize = @min(h - 1, @as(usize, @intFromFloat(@max(@as(f32, 0.0), py_f))));
        if (py >= 3 and py + 1 < h) {
            const bg = root.sampleBg(px, py, w, h, time_s, mouse);
            const tw = 0.4 + 0.6 * @abs(@sin(time_s * 1.9 + pf * 1.7));
            const tint = if (p % 3 == 0) Color.sky else if (p % 3 == 1) Color.mauve else Color.teal;
            scr.setCell(px, py, PARTICLE_CPS[p % PARTICLE_CPS.len], Color.lerp(bg, tint, tw * 0.72), bg, false);
        }
    }

    // Luminous sparkle cursor trail
    if (mouse.active) {
        var ti: usize = 0;
        while (ti < root.TRAIL_LEN) : (ti += 1) {
            const pt = mouse.trail[ti];
            const age = time_s - pt.t;
            if (pt.t >= 0.0 and age >= 0.0 and age < 0.75) {
                const tx: usize = @min(w - 1, @as(usize, @intFromFloat(@max(@as(f32, 0.0), pt.x))));
                const ty: usize = @min(h - 1, @as(usize, @intFromFloat(@max(@as(f32, 0.0), pt.y))));
                if (ty >= 3 and ty + 1 < h) {
                    const fade = 1.0 - age / 0.75;
                    const bg = root.sampleBg(tx, ty, w, h, time_s, mouse);
                    const cp: u21 = if (fade > 0.65) '✦' else if (fade > 0.35) '•' else '·';
                    const col = Color.lerp(bg, Color.lerp(Color.mauve, Color.sky, fade), fade * 0.85);
                    scr.setCell(tx, ty, cp, col, bg, fade > 0.65);
                }
            }
        }
    }
}

fn drawPill(scr: *Screen, x: usize, y: usize, text: []const u8, fg: Color, bg: Color, hovered: bool, out_rect: *Rect) usize {
    const len = root.utf8Len(text);
    const total = len + 2;
    if (x + total > scr.w or y >= scr.h) {
        out_rect.* = .{};
        return 0;
    }
    const eff_bg = if (hovered) Color.lerp(bg, Color.white, 0.16) else bg;
    const used = scr.drawBadge(x, y, text, fg, eff_bg);
    out_rect.* = .{ .x = x, .y = y, .w = used, .h = 1 };
    return used;
}

fn renderExplorer(scr: *Screen, st: *ExplorerState, mouse: *const MouseState, now_ns: u64, tick: usize) void {
    const w = scr.w;
    const h = scr.h;
    if (w < 60 or h < 20) return;

    const time_s: f32 = @floatCast(@as(f64, @floatFromInt(now_ns -| st.start_ns)) / 1_000_000_000.0);
    const pulse = 0.5 + 0.5 * @sin(time_s * 3.0);

    // Reset transient hitboxes
    st.pill_ds_rect = .{};
    st.pill_aux1_rect = .{};
    st.pill_aux2_rect = .{};
    st.pill_aux3_rect = .{};
    st.table_body_rect = .{};
    st.bar_row_count = 0;
    st.legend_count = 0;
    st.plot_area_rect = .{};

    // 1) Animated aurora + particles + mouse halo/ripple/trail backdrop
    renderBackground(scr, w, h, time_s, mouse);

    // 2) Top gradient ribbon (row 0)
    var rx: usize = 0;
    while (rx < w) : (rx += 1) {
        const wave = 0.5 + 0.5 * @sin(@as(f32, @floatFromInt(rx)) * 0.07 - time_s * 2.6);
        const col = Color.lerp(Color.teal, Color.mauve, wave);
        scr.setCell(rx, 0, '▀', col, Color.crust, false);
    }

    // 3) Header bar (row 1) with clickable view tabs
    scr.fillRect(0, 1, w, 1, Color.mantle);
    const spin_cp: u21 = '◆';
    scr.setCell(2, 1, spin_cp, Color.lerp(Color.mauve, Color.sky, pulse), Color.mantle, true);
    scr.drawText(4, 1, "QUICKSORT · RESUMO", Color.white, Color.mantle, 20, true);
    scr.setCell(24, 1, '│', Color.surface2, Color.mantle, false);

    const tab_labels = [_][]const u8{ "1: Tabela", "2: Barras", "3: Gráfico" };
    var tx: usize = 26;
    for (tab_labels, 0..) |lbl, ti| {
        const active = (@backingInt(st.tab) == ti);
        const approx_w = root.utf8Len(lbl) + 2;
        const hov = mouse.inside(tx, 1, approx_w, 1);
        const bg = if (active) Color.lerp(Color.blue, Color.sky, pulse * 0.35) else Color.surface0;
        const fg = if (active) Color.crust else if (hov) Color.white else Color.subtext0;
        const used = drawPill(scr, tx, 1, lbl, fg, bg, hov and !active, &st.tab_rects[ti]);
        tx += used + 1;
    }

    // Right-side summary badges (verified count + total configs)
    var ok_cnt: usize = 0;
    var depth_cnt: usize = 0;
    for (st.rows) |*r| {
        if (r.sorted_ok) ok_cnt += 1;
        if (r.depth_exceeded) depth_cnt += 1;
    }
    var ok_buf: [32]u8 = undefined;
    const ok_str = std.fmt.bufPrint(&ok_buf, "✓ {d}/{d} ok", .{ ok_cnt, st.rows.len }) catch "✓ ok";
    var right_x = w - 2;
    const ok_w = root.utf8Len(ok_str) + 2;
    if (right_x > tx + ok_w + 2) {
        right_x -= ok_w;
        _ = scr.drawBadge(right_x, 1, ok_str, Color.crust, if (ok_cnt == st.rows.len) Color.green else Color.red);
        right_x -= 1;
    }
    if (depth_cnt > 0) {
        var dp_buf: [24]u8 = undefined;
        const dp_str = std.fmt.bufPrint(&dp_buf, "† {d} dep", .{depth_cnt}) catch "† dep";
        const dp_w = root.utf8Len(dp_str) + 2;
        if (right_x > tx + dp_w + 2) {
            right_x -= dp_w;
            _ = scr.drawBadge(right_x, 1, dp_str, Color.crust, Color.yellow);
            right_x -= 1;
        }
    }

    // Row 2: animated subtle divider
    var dx: usize = 2;
    while (dx + 2 < w) : (dx += 1) {
        const dw = 0.5 + 0.5 * @sin(@as(f32, @floatFromInt(dx)) * 0.08 + time_s * 1.9);
        scr.setCell(dx, 2, '─', Color.lerp(Color.surface1, Color.teal, dw * 0.45), Color.crust, false);
    }

    // Centered responsive container
    const cw: usize = @min(w - 2, @as(usize, 156));
    const sx: usize = (w - cw) / 2;
    const content_y: usize = 3;
    const content_h: usize = h -| 4; // rows 3 .. h-2

    switch (st.tab) {
        .table => renderTableView(scr, st, mouse, sx, content_y, cw, content_h, time_s),
        .bars => renderBarsView(scr, st, mouse, sx, content_y, cw, content_h, time_s),
        .plot => renderPlotView(scr, st, mouse, sx, content_y, cw, content_h, time_s),
    }

    // Bottom Interactive Footer (row h - 1)
    scr.fillRect(0, h - 1, w, 1, Color.crust);
    const spin_foot = root.SPINNER_CPS[(tick / 2) % root.SPINNER_CPS.len];
    scr.setCell(1, h - 1, spin_foot, Color.teal, Color.crust, true);

    const footer_hint = switch (st.tab) {
        .table => " [1-3/Tab] Vista  ·  [d] Dataset  ·  [s] Ordenar  ·  [↑↓/Scroll] Navegar  ·  [Clique] Selecionar ",
        .bars => " [1-3/Tab] Vista  ·  [d] Dataset  ·  [n/←→] Tamanho  ·  [m] Métrica  ·  [s] Ranking  ·  [↑↓] Inspecionar ",
        .plot => " [1-3/Tab] Vista  ·  [d] Dataset  ·  [m/←→] Métrica  ·  [l] Log/Linear  ·  [Clique Legenda] Ocultar  ·  [r] Reset ",
    };
    scr.drawText(3, h - 1, footer_hint, Color.subtext0, Color.crust, w -| 16, false);

    const q_lbl = "q/Esc Sair";
    const q_w = root.utf8Len(q_lbl) + 2;
    if (w > q_w + 4) {
        const qx = w - q_w - 1;
        const q_hov = mouse.inside(qx, h - 1, q_w, 1);
        _ = drawPill(scr, qx, h - 1, q_lbl, Color.crust, if (q_hov) Color.red else Color.peach, q_hov, &st.quit_rect);
    }
}

// ---------------------------------------------------------------------------
// Tab 1: Full Sortable & Filterable Table + Live Detail Inspector
// ---------------------------------------------------------------------------
fn renderTableView(scr: *Screen, st: *ExplorerState, mouse: *const MouseState, x: usize, y: usize, w: usize, h: usize, time_s: f32) void {
    if (h < 10) return;

    // Control strip (row y)
    var px = x;
    var ds_buf: [80]u8 = undefined;
    const ds_lbl = if (st.table_ds_filter == 0)
        "Dataset: Todos ▾"
    else
        (std.fmt.bufPrint(&ds_buf, "Dataset: {s} ▾", .{st.datasets[st.table_ds_filter - 1]}) catch "Dataset ▾");
    const ds_w = root.utf8Len(ds_lbl) + 2;
    px += drawPill(scr, px, y, ds_lbl, Color.crust, Color.teal, mouse.inside(px, y, ds_w, 1), &st.pill_ds_rect) + 1;

    var sort_buf: [48]u8 = undefined;
    const sort_lbl = std.fmt.bufPrint(&sort_buf, "Ordenar: {s} ▾", .{st.sort_mode.label()}) catch "Ordenar ▾";
    const sort_w = root.utf8Len(sort_lbl) + 2;
    px += drawPill(scr, px, y, sort_lbl, Color.crust, Color.mauve, mouse.inside(px, y, sort_w, 1), &st.pill_aux1_rect) + 2;

    var cnt_buf: [48]u8 = undefined;
    const cnt_str = std.fmt.bufPrint(&cnt_buf, "{d} configurações exibidas", .{st.view_count}) catch "";
    const bg_c = root.sampleBg(px, y, scr.w, scr.h, time_s, mouse);
    scr.drawText(px, y, cnt_str, Color.subtext0, bg_c, if (x + w > px) x + w - px else 0, false);

    // Split vertical space: Table box + Bottom Inspector box (6 rows)
    const insp_h: usize = if (h >= 18) 6 else 5;
    const tbl_y = y + 1;
    const tbl_h = h -| (insp_h + 2);
    if (tbl_h < 5) return;

    const pulse = 0.5 + 0.5 * @sin(time_s * 2.5);
    const tbl_hov = mouse.inside(x, tbl_y, w, tbl_h);
    const tbl_border = if (tbl_hov) Color.sky else Color.lerp(Color.blue, Color.lavender, pulse * 0.35);
    scr.drawBox(x, tbl_y, w, tbl_h, tbl_border, Color.mantle, "Tabela Exaustiva de Resultados", tbl_border, false);

    // Column header (row tbl_y + 1)
    const hdr_y = tbl_y + 1;
    scr.fillRect(x + 1, hdr_y, w - 2, 1, Color.surface0);
    const wide = (w >= 118);

    // Responsive column layout
    const col_ds: usize = if (wide) 16 else 12;
    const col_n: usize = 7;
    const col_var: usize = if (wide) 16 else 14;
    const col_ms: usize = 10;
    const col_sd: usize = if (wide) 9 else 0;
    const col_cmp: usize = 11;
    const col_swp: usize = if (wide) 10 else 0;
    const col_mov: usize = if (wide) 10 else 0;
    const col_ipc: usize = 6;
    const col_br: usize = 7;
    const col_l1: usize = if (wide) 10 else 0;

    var cx = x + 2;
    scr.drawText(cx, hdr_y, "Dataset", Color.blue, Color.surface0, col_ds, true);
    cx += col_ds + 1;
    drawRightAligned(scr, cx, hdr_y, col_n, "n", Color.blue, Color.surface0, true);
    cx += col_n + 1;
    scr.drawText(cx, hdr_y, "Variante", Color.blue, Color.surface0, col_var, true);
    cx += col_var + 1;
    drawRightAligned(scr, cx, hdr_y, col_ms, "Tempo", Color.green, Color.surface0, true);
    cx += col_ms + 1;
    if (col_sd > 0) {
        drawRightAligned(scr, cx, hdr_y, col_sd, "±σ", Color.overlay1, Color.surface0, true);
        cx += col_sd + 1;
    }
    drawRightAligned(scr, cx, hdr_y, col_cmp, "Comparações", Color.sky, Color.surface0, true);
    cx += col_cmp + 1;
    if (col_swp > 0) {
        drawRightAligned(scr, cx, hdr_y, col_swp, "Trocas", Color.lavender, Color.surface0, true);
        cx += col_swp + 1;
    }
    if (col_mov > 0) {
        drawRightAligned(scr, cx, hdr_y, col_mov, "Mov.", Color.peach, Color.surface0, true);
        cx += col_mov + 1;
    }
    drawRightAligned(scr, cx, hdr_y, col_ipc, "IPC", Color.yellow, Color.surface0, true);
    cx += col_ipc + 1;
    drawRightAligned(scr, cx, hdr_y, col_br, "BrM%", Color.peach, Color.surface0, true);
    cx += col_br + 1;
    if (col_l1 > 0 and cx + col_l1 < x + w - 4) {
        drawRightAligned(scr, cx, hdr_y, col_l1, "L1d", Color.mauve, Color.surface0, true);
        cx += col_l1 + 1;
    }
    if (cx + 2 < x + w - 1) {
        scr.drawText(cx, hdr_y, "St", Color.subtext0, Color.surface0, 3, true);
    }

    // Table body rows
    const body_y = tbl_y + 2;
    const body_h = tbl_h -| 3;
    st.table_body_rect = .{ .x = x + 1, .y = body_y, .w = w -| 2, .h = body_h };

    // Keep selection visible inside scroll window
    if (st.table_sel < st.table_scroll) {
        st.table_scroll = st.table_sel;
    } else if (body_h > 0 and st.table_sel >= st.table_scroll + body_h) {
        st.table_scroll = st.table_sel - body_h + 1;
    }

    var row_i: usize = 0;
    while (row_i < body_h and st.table_scroll + row_i < st.view_count) : (row_i += 1) {
        const vi = st.table_scroll + row_i;
        const r = &st.rows[st.view_indices[vi]];
        const ry = body_y + row_i;
        const is_sel = (vi == st.table_sel);
        const is_hov = mouse.inside(x + 1, ry, w - 2, 1);

        const g = st.groupMinMaxTime(r);
        const is_best = (r.mean_ns <= g.min_ns * 1.005);

        const row_bg = if (is_sel)
            Color.surface1
        else if (is_hov)
            Color.surface0
        else if (row_i % 2 == 1)
            Color.lerp(Color.mantle, Color.base, 0.45)
        else
            Color.mantle;
        scr.fillRect(x + 1, ry, w - 2, 1, row_bg);

        if (is_sel) {
            scr.setCell(x + 1, ry, '▸', Color.yellow, row_bg, true);
        } else if (is_best) {
            scr.setCell(x + 1, ry, '★', Color.green, row_bg, false);
        }

        const v_col = SERIES_COLORS[st.variantIndex(cSlice(&r.variant)) % SERIES_COLORS.len];
        var rx2 = x + 2;
        scr.drawText(rx2, ry, cSlice(&r.dataset), if (is_sel) Color.white else Color.subtext0, row_bg, col_ds, is_sel);
        rx2 += col_ds + 1;

        var nb: [24]u8 = undefined;
        const ns = fmtCompactSize(&nb, r.n);
        drawRightAligned(scr, rx2, ry, col_n, ns, Color.text, row_bg, false);
        rx2 += col_n + 1;

        scr.drawText(rx2, ry, cSlice(&r.variant), if (is_sel) Color.white else v_col, row_bg, col_var, is_sel or is_best);
        rx2 += col_var + 1;

        var tb: [24]u8 = undefined;
        const ts = root.fmtDurationNs(&tb, r.mean_ns);
        drawRightAligned(scr, rx2, ry, col_ms, ts, if (is_best) Color.green else Color.text, row_bg, is_best or is_sel);
        rx2 += col_ms + 1;

        if (col_sd > 0) {
            var sdb: [24]u8 = undefined;
            const sds = root.fmtDurationNs(&sdb, r.stddev_ns);
            drawRightAligned(scr, rx2, ry, col_sd, sds, Color.overlay1, row_bg, false);
            rx2 += col_sd + 1;
        }

        var cb: [24]u8 = undefined;
        drawRightAligned(scr, rx2, ry, col_cmp, root.fmtGroupedU64(&cb, r.comparisons), Color.sky, row_bg, false);
        rx2 += col_cmp + 1;

        if (col_swp > 0) {
            var swb: [24]u8 = undefined;
            drawRightAligned(scr, rx2, ry, col_swp, root.fmtGroupedU64(&swb, r.swaps), Color.lavender, row_bg, false);
            rx2 += col_swp + 1;
        }
        if (col_mov > 0) {
            var mvb: [24]u8 = undefined;
            drawRightAligned(scr, rx2, ry, col_mov, root.fmtGroupedU64(&mvb, r.moves), Color.peach, row_bg, false);
            rx2 += col_mov + 1;
        }

        var ipb: [16]u8 = undefined;
        const ips = if (r.mean_cycles > 0.0) (std.fmt.bufPrint(&ipb, "{d:.2}", .{r.ipc}) catch "—") else "—";
        const ipc_col = if (r.ipc >= 3.0) Color.green else if (r.ipc >= 1.5) Color.yellow else Color.peach;
        drawRightAligned(scr, rx2, ry, col_ipc, ips, ipc_col, row_bg, false);
        rx2 += col_ipc + 1;

        var brb: [16]u8 = undefined;
        const brs = if (r.mean_branches > 0.0) (std.fmt.bufPrint(&brb, "{d:.2}%", .{r.branch_miss_pct}) catch "—") else "—";
        drawRightAligned(scr, rx2, ry, col_br, brs, if (r.branch_miss_pct > 10.0) Color.red else Color.teal, row_bg, false);
        rx2 += col_br + 1;

        if (col_l1 > 0 and rx2 + col_l1 < x + w - 4) {
            var l1b: [24]u8 = undefined;
            const l1s = if (r.mean_l1d_misses > 0.0) root.fmtGroupedU64(&l1b, @intFromFloat(r.mean_l1d_misses)) else "—";
            drawRightAligned(scr, rx2, ry, col_l1, l1s, Color.mauve, row_bg, false);
            rx2 += col_l1 + 1;
        }

        if (rx2 + 2 <= x + w - 2) {
            const st_cp: u21 = if (!r.sorted_ok) '!' else if (r.depth_exceeded) '†' else '✓';
            const st_col = if (!r.sorted_ok) Color.red else if (r.depth_exceeded) Color.yellow else Color.green;
            scr.setCell(rx2, ry, st_cp, st_col, row_bg, true);
        }
    }

    // Crisp right-edge scrollbar when table overflows
    if (st.view_count > body_h and body_h > 2) {
        const sb_x = x + w - 1;
        const thumb_h = @max(@as(usize, 1), (body_h * body_h) / st.view_count);
        const max_scroll = st.view_count - body_h;
        const thumb_y = body_y + (st.table_scroll * (body_h - thumb_h)) / @max(@as(usize, 1), max_scroll);
        var sy_i: usize = 0;
        while (sy_i < body_h) : (sy_i += 1) {
            const cy = body_y + sy_i;
            const in_thumb = (cy >= thumb_y and cy < thumb_y + thumb_h);
            scr.setCell(sb_x, cy, if (in_thumb) '┃' else '│', if (in_thumb) Color.sky else Color.surface1, Color.mantle, in_thumb);
        }
    }

    // Bottom Detailed Inspector Box
    const insp_y = tbl_y + tbl_h + 1;
    if (st.view_count > 0 and st.table_sel < st.view_count) {
        const sel_r = &st.rows[st.view_indices[st.table_sel]];
        renderRowInspector(scr, st, mouse, x, insp_y, w, insp_h, sel_r, time_s);
    }
}

fn renderRowInspector(scr: *Screen, st: *const ExplorerState, mouse: *const MouseState, x: usize, y: usize, w: usize, h: usize, r: *const QsUiSummaryRow, time_s: f32) void {
    const hov = mouse.inside(x, y, w, h);
    const border = if (hov) Color.teal else Color.mauve;
    const bg = if (hov) Color.lerp(Color.mantle, Color.mauve, 0.06) else Color.mantle;
    var title_b: [128]u8 = undefined;
    const title = std.fmt.bufPrint(&title_b, "Inspetor · {s} / {s} (n={d})", .{
        cSlice(&r.dataset),
        cSlice(&r.variant),
        r.n,
    }) catch "Inspetor";
    scr.drawBox(x, y, w, h, border, bg, title, border, hov);

    // Row 1: Configuration & JIT hash
    var cfg_b: [160]u8 = undefined;
    const cfg_s = std.fmt.bufPrint(&cfg_b, "Config: {s} · pivô={s} · M={d} · base={s} · exec={s} ({d}t) · max_depth={d} · reps={d} · jit={x:0>16}", .{
        cSlice(&r.partition),
        cSlice(&r.pivot),
        r.cutoff,
        cSlice(&r.small_sort),
        cSlice(&r.execution),
        r.threads,
        r.max_depth,
        r.repetitions,
        r.jit_hash,
    }) catch "";
    scr.drawText(x + 2, y + 1, cfg_s, Color.lavender, bg, w -| 4, true);

    // Row 2: Timing stats & speedup relative to group
    const g = st.groupMinMaxTime(r);
    const ratio_best = if (g.min_ns > 0.0) r.mean_ns / g.min_ns else 1.0;
    const speedup_worst = if (r.mean_ns > 0.0) g.max_ns / r.mean_ns else 1.0;
    var bmin: [24]u8 = undefined;
    var bmean: [24]u8 = undefined;
    var bmax: [24]u8 = undefined;
    var bsd: [24]u8 = undefined;
    var tm_b: [180]u8 = undefined;
    const tm_s = std.fmt.bufPrint(&tm_b, "Tempo: mín {s}  ·  média {s} (±{s})  ·  máx {s}   │   vs melhor: {d:.2}×   ·   vs pior: {d:.2}× mais rápido", .{
        root.fmtDurationNs(&bmin, r.min_ns),
        root.fmtDurationNs(&bmean, r.mean_ns),
        root.fmtDurationNs(&bsd, r.stddev_ns),
        root.fmtDurationNs(&bmax, r.max_ns),
        ratio_best,
        speedup_worst,
    }) catch "";
    scr.drawText(x + 2, y + 2, tm_s, if (ratio_best <= 1.01) Color.green else Color.text, bg, w -| 4, false);

    // Row 3: Exact ops & PMU
    var bc: [24]u8 = undefined;
    var bs: [24]u8 = undefined;
    var bm: [24]u8 = undefined;
    var bcyc: [24]u8 = undefined;
    var bins: [24]u8 = undefined;
    var bl1: [24]u8 = undefined;
    var ops_b: [200]u8 = undefined;
    const ops_s = std.fmt.bufPrint(&ops_b, "Ops: cmp={s}  swp={s}  mov={s}   │   PMU: cyc={s}  inst={s}  IPC={d:.2}  BrMiss={d:.2}%  L1d={s}", .{
        root.fmtGroupedU64(&bc, r.comparisons),
        root.fmtGroupedU64(&bs, r.swaps),
        root.fmtGroupedU64(&bm, r.moves),
        root.fmtGroupedU64(&bcyc, @intFromFloat(@max(@as(f64, 0.0), r.mean_cycles))),
        root.fmtGroupedU64(&bins, @intFromFloat(@max(@as(f64, 0.0), r.mean_instructions))),
        r.ipc,
        r.branch_miss_pct,
        root.fmtGroupedU64(&bl1, @intFromFloat(@max(@as(f64, 0.0), r.mean_l1d_misses))),
    }) catch "";
    scr.drawText(x + 2, y + 3, ops_s, Color.sky, bg, w -| 4, false);

    if (h >= 6) {
        const note = if (!r.sorted_ok)
            "! ATENÇÃO: falha na verificação de ordenação!"
        else if (r.depth_exceeded)
            "† Salvaguarda de profundidade acionada (comutação segura para Heapsort) · Ordenação verificada ✓"
        else
            "✓ Ordenação e multiconjunto verificados (checksum 64-bit) · Passadas limpas isoladas da contagem";
        const pulse = 0.5 + 0.5 * @sin(time_s * 3.0);
        const col = if (!r.sorted_ok) Color.red else if (r.depth_exceeded) Color.yellow else Color.lerp(Color.green, Color.teal, pulse * 0.4);
        scr.drawText(x + 2, y + 4, note, col, bg, w -| 4, !r.sorted_ok or r.depth_exceeded);
    }
}

// ---------------------------------------------------------------------------
// Tab 2: Animated Comparative Bar Chart by Variant
// ---------------------------------------------------------------------------
fn renderBarsView(scr: *Screen, st: *ExplorerState, mouse: *const MouseState, x: usize, y: usize, w: usize, h: usize, time_s: f32) void {
    if (h < 10 or st.n_datasets == 0) return;

    const ds_idx = @min(st.chart_ds_idx, st.n_datasets - 1);
    const ds_name = st.datasets[ds_idx];
    var ds_sizes: [MAX_UNIQUES]usize = undefined;
    const n_ds_sz = st.collectDatasetSizes(ds_idx, &ds_sizes);
    if (n_ds_sz == 0) return;
    const sz_idx = @min(st.bar_size_idx, n_ds_sz - 1);
    const target_n = ds_sizes[sz_idx];

    // Top control strip with clickable pills
    var px = x;
    var ds_b: [80]u8 = undefined;
    const ds_lbl = std.fmt.bufPrint(&ds_b, "Dataset: {s} ▾", .{ds_name}) catch "Dataset ▾";
    px += drawPill(scr, px, y, ds_lbl, Color.crust, Color.teal, mouse.inside(px, y, root.utf8Len(ds_lbl) + 2, 1), &st.pill_ds_rect) + 1;

    var sz_b: [32]u8 = undefined;
    var n_tmp: [24]u8 = undefined;
    const sz_lbl = std.fmt.bufPrint(&sz_b, "n = {s} ▾", .{fmtCompactSize(&n_tmp, target_n)}) catch "n ▾";
    px += drawPill(scr, px, y, sz_lbl, Color.crust, Color.sky, mouse.inside(px, y, root.utf8Len(sz_lbl) + 2, 1), &st.pill_aux1_rect) + 1;

    var m_b: [40]u8 = undefined;
    const m_lbl = std.fmt.bufPrint(&m_b, "Métrica: {s} ▾", .{st.metric.label()}) catch "Métrica ▾";
    px += drawPill(scr, px, y, m_lbl, Color.crust, Color.mauve, mouse.inside(px, y, root.utf8Len(m_lbl) + 2, 1), &st.pill_aux2_rect) + 1;

    const rk_lbl = if (st.bar_sort_ranked) "Ordem: Ranking ★" else "Ordem: Original";
    _ = drawPill(scr, px, y, rk_lbl, Color.crust, Color.yellow, mouse.inside(px, y, root.utf8Len(rk_lbl) + 2, 1), &st.pill_aux3_rect);

    // Gather matching rows for (ds_name, target_n)
    var items: [MAX_UNIQUES]usize = undefined;
    var item_cnt: usize = 0;
    for (st.rows, 0..) |*r, idx| {
        if (r.n == target_n and std.mem.eql(u8, cSlice(&r.dataset), ds_name)) {
            if (item_cnt < MAX_UNIQUES) {
                items[item_cnt] = idx;
                item_cnt += 1;
            }
        }
    }
    if (item_cnt == 0) return;

    if (st.bar_sort_ranked and item_cnt > 1) {
        const Ctx = struct {
            rows: []const QsUiSummaryRow,
            metric: MetricKind,
            pub fn lessThan(c: @This(), a: usize, b: usize) bool {
                const va = c.metric.valueOf(&c.rows[a]);
                const vb = c.metric.valueOf(&c.rows[b]);
                return if (c.metric.higherIsBetter()) va > vb else va < vb;
            }
        };
        std.mem.sort(usize, items[0..item_cnt], Ctx{ .rows = st.rows, .metric = st.metric }, Ctx.lessThan);
    }

    if (st.bar_sel >= item_cnt) st.bar_sel = item_cnt - 1;

    // Find best and max metric value across items
    var vmax: f64 = 0.0;
    var vbest: f64 = if (st.metric.higherIsBetter()) 0.0 else std.math.inf(f64);
    for (items[0..item_cnt]) |idx| {
        const v = st.metric.valueOf(&st.rows[idx]);
        if (v > vmax) vmax = v;
        if (st.metric.higherIsBetter()) {
            if (v > vbest) vbest = v;
        } else {
            if (v < vbest) vbest = v;
        }
    }
    if (vmax <= 0.0) vmax = 1.0;

    // Main chart panel + bottom inspector
    const insp_h: usize = if (h >= 18) 6 else 5;
    const box_y = y + 1;
    const box_h = h -| (insp_h + 2);
    if (box_h < 5) return;

    var title_b: [120]u8 = undefined;
    const title = std.fmt.bufPrint(&title_b, "Comparação de Variantes · {s} (n = {d}) · {s}", .{ ds_name, target_n, st.metric.label() }) catch "Comparação";
    const pulse = 0.5 + 0.5 * @sin(time_s * 2.8);
    scr.drawBox(x, box_y, w, box_h, Color.lerp(Color.blue, Color.sky, pulse * 0.4), Color.mantle, title, Color.sky, false);

    const ease = st.animEase(time_s);
    const avail_rows = box_h -| 2;
    const stride: usize = if (avail_rows >= item_cnt * 2) 2 else 1;
    const name_w: usize = if (w >= 110) 24 else 18;
    const val_w: usize = 24;
    const bar_w: usize = if (w > name_w + val_w + 8) w - name_w - val_w - 8 else 16;

    st.bar_row_count = item_cnt;
    var i: usize = 0;
    while (i < item_cnt) : (i += 1) {
        const ry = box_y + 1 + i * stride;
        if (ry + 1 >= box_y + box_h) break;

        const r = &st.rows[items[i]];
        const v = st.metric.valueOf(r);
        const is_best = if (st.metric.higherIsBetter()) (v >= vbest * 0.995) else (v <= vbest * 1.005);
        const is_sel = (i == st.bar_sel);
        const row_h = if (stride == 2 and ry + 2 < box_y + box_h) @as(usize, 2) else @as(usize, 1);
        const is_hov = mouse.inside(x + 1, ry, w - 2, row_h);
        st.bar_row_rects[i] = .{ .x = x + 1, .y = ry, .w = w - 2, .h = row_h };

        const row_bg = if (is_sel) Color.surface0 else if (is_hov) Color.lerp(Color.mantle, Color.surface0, 0.6) else Color.mantle;
        scr.fillRect(x + 1, ry, w - 2, row_h, row_bg);

        const s_col = SERIES_COLORS[st.variantIndex(cSlice(&r.variant)) % SERIES_COLORS.len];
        const prefix: u21 = if (is_sel) '▸' else if (is_best) '★' else '·';
        scr.setCell(x + 2, ry, prefix, if (is_best) Color.green else if (is_sel) Color.yellow else s_col, row_bg, is_sel or is_best);
        scr.drawText(x + 4, ry, cSlice(&r.variant), if (is_sel or is_hov) Color.white else s_col, row_bg, name_w - 2, is_sel or is_best);

        if (row_h == 2) {
            var sub_b: [64]u8 = undefined;
            const sub_s = std.fmt.bufPrint(&sub_b, "{s}/{s}/M{d}/{s}", .{
                cSlice(&r.partition),
                cSlice(&r.pivot),
                r.cutoff,
                cSlice(&r.execution),
            }) catch "";
            scr.drawText(x + 4, ry + 1, sub_s, Color.overlay1, row_bg, name_w - 2, false);
        }

        const ratio = @max(@as(f64, 0.0), @min(@as(f64, 1.0), v / vmax)) * @as(f64, ease);
        const c_left = if (is_best) Color.green else s_col;
        const c_right = if (is_best) Color.teal else Color.lerp(s_col, Color.white, 0.25);
        scr.drawProgressBar(x + 3 + name_w, ry, bar_w, ratio, c_left, c_right, Color.surface0, time_s + @as(f32, @floatFromInt(i)) * 0.22);

        // Value + multiplier badge
        var vb: [32]u8 = undefined;
        const vs = st.metric.fmtValue(&vb, r);
        const mult: f64 = if (st.metric.higherIsBetter())
            (if (vbest > 0.0) v / vbest else 1.0)
        else
            (if (vbest > 0.0) v / vbest else 1.0);
        var rb: [48]u8 = undefined;
        const badge_s = if (is_best)
            (std.fmt.bufPrint(&rb, "{s}  ★ 1.00×", .{vs}) catch vs)
        else if (r.depth_exceeded)
            (std.fmt.bufPrint(&rb, "{s}  {d:.2}× †", .{ vs, mult }) catch vs)
        else
            (std.fmt.bufPrint(&rb, "{s}  {d:.2}×", .{ vs, mult }) catch vs);
        const badge_col = if (is_best)
            Color.green
        else if (r.depth_exceeded)
            Color.yellow
        else if (!st.metric.higherIsBetter() and mult >= 5.0)
            Color.red
        else
            Color.text;
        scr.drawText(x + 5 + name_w + bar_w, ry, badge_s, badge_col, row_bg, val_w, is_best or is_sel);
    }

    // Bottom Inspector for selected bar
    const insp_y = box_y + box_h + 1;
    renderRowInspector(scr, st, mouse, x, insp_y, w, insp_h, &st.rows[items[st.bar_sel]], time_s);
}

// ---------------------------------------------------------------------------
// Tab 3: High-Resolution Braille Multi-Series XY Scaling Plot
// ---------------------------------------------------------------------------
fn renderPlotView(scr: *Screen, st: *ExplorerState, mouse: *const MouseState, x: usize, y: usize, w: usize, h: usize, time_s: f32) void {
    if (h < 12 or st.n_datasets == 0) return;

    const ds_idx = @min(st.chart_ds_idx, st.n_datasets - 1);
    const ds_name = st.datasets[ds_idx];
    var ds_sizes: [MAX_UNIQUES]usize = undefined;
    const n_ds_sz = st.collectDatasetSizes(ds_idx, &ds_sizes);
    if (n_ds_sz == 0) return;

    // Top control strip
    var px = x;
    var ds_b: [80]u8 = undefined;
    const ds_lbl = std.fmt.bufPrint(&ds_b, "Dataset: {s} ▾", .{ds_name}) catch "Dataset ▾";
    px += drawPill(scr, px, y, ds_lbl, Color.crust, Color.teal, mouse.inside(px, y, root.utf8Len(ds_lbl) + 2, 1), &st.pill_ds_rect) + 1;

    const sc_lbl = if (st.plot_log_scale) "Escala: Log-Log ▾" else "Escala: Linear ▾";
    px += drawPill(scr, px, y, sc_lbl, Color.crust, Color.sky, mouse.inside(px, y, root.utf8Len(sc_lbl) + 2, 1), &st.pill_aux1_rect) + 1;

    var m_b: [40]u8 = undefined;
    const m_lbl = std.fmt.bufPrint(&m_b, "Eixo Y: {s} ▾", .{st.metric.label()}) catch "Métrica ▾";
    _ = drawPill(scr, px, y, m_lbl, Color.crust, Color.mauve, mouse.inside(px, y, root.utf8Len(m_lbl) + 2, 1), &st.pill_aux2_rect);

    // Split horizontal: Braille Plot Card (left ~76%) + Interactive Legend Card (right ~24%)
    const leg_w: usize = if (w >= 96) @min(@as(usize, 30), w * 24 / 100) else 22;
    const plot_box_w = w -| (leg_w + 1);
    const box_y = y + 1;
    const tooltip_h: usize = 3;
    const box_h = h -| (tooltip_h + 2);
    if (box_h < 8 or plot_box_w < 30) return;

    const pulse = 0.5 + 0.5 * @sin(time_s * 2.5);
    var pt_b: [120]u8 = undefined;
    const pt_title = std.fmt.bufPrint(&pt_b, "Escalabilidade · {s} · {s} ({s})", .{
        ds_name,
        st.metric.label(),
        if (st.plot_log_scale) "Log-Log" else "Linear",
    }) catch "Gráfico";
    scr.drawBox(x, box_y, plot_box_w, box_h, Color.lerp(Color.blue, Color.teal, pulse * 0.4), Color.mantle, pt_title, Color.teal, false);

    // Right Legend Card
    const leg_x = x + plot_box_w + 1;
    scr.drawBox(leg_x, box_y, leg_w, box_h, Color.surface2, Color.mantle, "Variantes (clique)", Color.lavender, false);

    // Collect variants present in this dataset
    var ds_vars: [MAX_UNIQUES]usize = undefined;
    var n_ds_vars: usize = 0;
    for (st.rows) |*r| {
        if (!std.mem.eql(u8, cSlice(&r.dataset), ds_name)) continue;
        const vi = st.variantIndex(cSlice(&r.variant));
        var dup = false;
        for (ds_vars[0..n_ds_vars]) |ev| {
            if (ev == vi) {
                dup = true;
                break;
            }
        }
        if (!dup and n_ds_vars < MAX_UNIQUES) {
            ds_vars[n_ds_vars] = vi;
            n_ds_vars += 1;
        }
    }

    // Draw legend & detect hovered variant
    var hovered_var: ?usize = null;
    st.legend_count = 0;
    var li: usize = 0;
    while (li < n_ds_vars and box_y + 2 + li < box_y + box_h - 1) : (li += 1) {
        const vi = ds_vars[li];
        const ly = box_y + 2 + li;
        const hidden = st.variant_hidden[vi];
        const hov = mouse.inside(leg_x + 1, ly, leg_w - 2, 1);
        if (hov and !hidden) hovered_var = vi;
        st.legend_rects[st.legend_count] = .{ .x = leg_x + 1, .y = ly, .w = leg_w - 2, .h = 1 };
        st.legend_var_idx[st.legend_count] = vi;
        st.legend_count += 1;

        const lbg = if (hov) Color.surface0 else Color.mantle;
        scr.fillRect(leg_x + 1, ly, leg_w - 2, 1, lbg);
        const col = if (hidden) Color.surface2 else SERIES_COLORS[vi % SERIES_COLORS.len];
        scr.setCell(leg_x + 2, ly, if (hidden) '○' else '●', col, lbg, !hidden);
        scr.drawText(leg_x + 4, ly, st.variants[vi], if (hidden) Color.overlay0 else if (hov) Color.white else col, lbg, leg_w -| 5, hov);
    }

    // Compute X & Y domain across visible series
    var min_x: f64 = std.math.inf(f64);
    var max_x: f64 = 0.0;
    var min_y: f64 = std.math.inf(f64);
    var max_y: f64 = 0.0;
    for (st.rows) |*r| {
        if (!std.mem.eql(u8, cSlice(&r.dataset), ds_name)) continue;
        const vi = st.variantIndex(cSlice(&r.variant));
        if (st.variant_hidden[vi]) continue;
        const xv: f64 = @floatFromInt(r.n);
        const yv: f64 = st.metric.valueOf(r);
        if (xv < min_x) min_x = xv;
        if (xv > max_x) max_x = xv;
        if (yv > 0.0 and yv < min_y) min_y = yv;
        if (yv > max_y) max_y = yv;
    }
    if (min_x == std.math.inf(f64)) min_x = 1.0;
    if (max_x <= min_x) max_x = min_x * 2.0;
    if (min_y == std.math.inf(f64)) min_y = 0.001;
    if (max_y <= min_y) max_y = min_y * 2.0;

    // Margins inside plot card (explicit `: usize` avoids Zig 0.17 `@min` bit-width narrowing!)
    const y_lbl_w: usize = 10;
    const inner_x: usize = x + 2 + y_lbl_w;
    const inner_y: usize = box_y + 2;
    const inner_w: usize = @min(@as(usize, MAX_PLOT_W), plot_box_w -| (y_lbl_w + 4));
    const inner_h: usize = @min(@as(usize, MAX_PLOT_H), box_h -| 5);
    if (inner_w < 8 or inner_h < 4) return;
    st.plot_area_rect = .{ .x = inner_x, .y = inner_y, .w = inner_w, .h = inner_h };

    // Faint grid + Y axis ticks + X axis ticks
    const mapX = struct {
        fn call(val: f64, lo: f64, hi: f64, log_mode: bool) f64 {
            if (log_mode and lo > 0.0 and hi > lo and val > 0.0) {
                return (std.math.log10(val) - std.math.log10(lo)) / (std.math.log10(hi) - std.math.log10(lo));
            }
            return if (hi > lo) (val - lo) / (hi - lo) else 0.5;
        }
    }.call;

    const mapY = struct {
        fn call(val: f64, lo: f64, hi: f64, log_mode: bool) f64 {
            if (log_mode and lo > 0.0 and hi > lo and val > 0.0) {
                return (std.math.log10(val) - std.math.log10(lo)) / (std.math.log10(hi) - std.math.log10(lo));
            }
            const eff_lo = if (log_mode) lo else 0.0;
            return if (hi > eff_lo) (val - eff_lo) / (hi - eff_lo) else 0.5;
        }
    }.call;

    // Draw Y-axis border and 4 horizontal gridlines
    var gy: usize = 0;
    while (gy < inner_h) : (gy += 1) {
        scr.setCell(inner_x - 1, inner_y + gy, '│', Color.surface2, Color.mantle, false);
    }
    scr.setCell(inner_x - 1, inner_y + inner_h, '└', Color.surface2, Color.mantle, false);
    var gx: usize = 0;
    while (gx < inner_w) : (gx += 1) {
        scr.setCell(inner_x + gx, inner_y + inner_h, '─', Color.surface2, Color.mantle, false);
    }

    const n_ticks: usize = 4;
    var tk: usize = 0;
    while (tk < n_ticks) : (tk += 1) {
        const frac: f64 = @as(f64, @floatFromInt(tk)) / @as(f64, @floatFromInt(n_ticks - 1));
        const ty = inner_y + inner_h - 1 - @as(usize, @intFromFloat(@round(frac * @as(f64, @floatFromInt(inner_h - 1)))));
        const yval: f64 = if (st.plot_log_scale and min_y > 0.0)
            std.math.pow(f64, 10.0, std.math.log10(min_y) + frac * (std.math.log10(max_y) - std.math.log10(min_y)))
        else
            frac * max_y;
        var ytb: [24]u8 = undefined;
        const yts = st.metric.fmtAxis(&ytb, yval);
        drawRightAligned(scr, x + 1, ty, y_lbl_w, yts, Color.subtext0, Color.mantle, false);
        scr.setCell(inner_x - 1, ty, '┤', Color.surface2, Color.mantle, false);
        var gx2: usize = 0;
        while (gx2 < inner_w) : (gx2 += 2) {
            scr.setCell(inner_x + gx2, ty, '·', Color.surface0, Color.mantle, false);
        }
    }

    // X-axis tick labels at actual measured sizes
    var last_lbl_end: usize = 0;
    for (ds_sizes[0..n_ds_sz]) |sz| {
        const nx = mapX(@floatFromInt(sz), min_x, max_x, st.plot_log_scale);
        const cx = inner_x + @min(inner_w - 1, @as(usize, @intFromFloat(@round(nx * @as(f64, @floatFromInt(inner_w - 1))))));
        scr.setCell(cx, inner_y + inner_h, '┬', Color.surface2, Color.mantle, false);
        var xtb: [24]u8 = undefined;
        const xts = fmtCompactSize(&xtb, sz);
        const xlen = root.utf8Len(xts);
        var lx = if (cx >= xlen / 2) cx - xlen / 2 else inner_x;
        if (x + plot_box_w > xlen + 2 and lx + xlen > x + plot_box_w - 2) {
            lx = x + plot_box_w - 2 - xlen;
        }
        if (lx >= last_lbl_end + 1 and lx + xlen <= x + plot_box_w - 1) {
            scr.drawText(lx, inner_y + inner_h + 1, xts, Color.subtext0, Color.mantle, xlen, false);
            last_lbl_end = lx + xlen;
        }
    }

    // Rasterize all visible variant series into BrailleCanvas (with smooth left-to-right reveal ease!)
    const ease = st.animEase(time_s);
    const max_px: isize = @intCast(inner_w * 2 - 1);
    const max_py: isize = @intCast(inner_h * 4 - 1);
    const reveal_px: isize = @intFromFloat(@as(f32, @floatFromInt(max_px)) * ease);

    var canvas = BrailleCanvas.init(inner_w, inner_h);
    const Point = struct { x: isize, y: isize, cx: usize, cy: usize };

    for (ds_vars[0..n_ds_vars]) |vi| {
        if (st.variant_hidden[vi]) continue;
        // If user hovers a legend entry, draw non-hovered curves first and hovered last on top!
        if (hovered_var != null and hovered_var.? == vi) continue;
        drawSeriesToCanvas(&canvas, st, ds_name, vi, ds_sizes[0..n_ds_sz], min_x, max_x, min_y, max_y, max_px, max_py, reveal_px, mapX, mapY);
    }
    if (hovered_var) |hv| {
        if (!st.variant_hidden[hv]) {
            drawSeriesToCanvas(&canvas, st, ds_name, hv, ds_sizes[0..n_ds_sz], min_x, max_x, min_y, max_y, max_px, max_py, reveal_px, mapX, mapY);
        }
    }

    // Blit Braille canvas onto screen
    var cy: usize = 0;
    while (cy < inner_h) : (cy += 1) {
        var cx: usize = 0;
        while (cx < inner_w) : (cx += 1) {
            const idx = cy * canvas.w + cx;
            const bits = canvas.bits[idx];
            if (bits != 0) {
                const slot = canvas.col_idx[idx];
                var col = SERIES_COLORS[slot % SERIES_COLORS.len];
                if (hovered_var != null and hovered_var.? != slot) {
                    col = Color.lerp(Color.mantle, col, 0.30);
                }
                const cp: u21 = 0x2800 + @as(u21, bits);
                scr.setCell(inner_x + cx, inner_y + cy, cp, col, Color.mantle, hovered_var != null and hovered_var.? == slot);
            }
        }
    }

    // Overlay bright ◆ data-point markers
    _ = Point;
    for (ds_vars[0..n_ds_vars]) |vi| {
        if (st.variant_hidden[vi]) continue;
        var col = SERIES_COLORS[vi % SERIES_COLORS.len];
        if (hovered_var != null and hovered_var.? != vi) {
            col = Color.lerp(Color.mantle, col, 0.32);
        }
        for (st.rows) |*r| {
            if (!std.mem.eql(u8, cSlice(&r.dataset), ds_name)) continue;
            if (st.variantIndex(cSlice(&r.variant)) != vi) continue;
            const nx = mapX(@floatFromInt(r.n), min_x, max_x, st.plot_log_scale);
            const ny = mapY(st.metric.valueOf(r), min_y, max_y, st.plot_log_scale);
            const px_i: isize = @intFromFloat(@round(nx * @as(f64, @floatFromInt(max_px))));
            if (px_i > reveal_px) continue;
            const gx_c: usize = @min(inner_w - 1, @as(usize, @intFromFloat(@round(nx * @as(f64, @floatFromInt(inner_w - 1))))));
            const gy_c: usize = inner_h - 1 - @min(inner_h - 1, @as(usize, @intFromFloat(@round(ny * @as(f64, @floatFromInt(inner_h - 1))))));
            scr.setCell(inner_x + gx_c, inner_y + gy_c, '◆', col, Color.mantle, true);
        }
    }

    // Interactive Crosshair on Mouse Hover -> snap to nearest measured size n!
    var focus_n: usize = ds_sizes[n_ds_sz - 1];
    if (mouse.active and st.plot_area_rect.contains(@intFromFloat(@max(@as(f32, 0.0), mouse.x)), @intFromFloat(@max(@as(f32, 0.0), mouse.y)))) {
        const mx_rel: f64 = @as(f64, @floatFromInt(@as(usize, @intFromFloat(mouse.x)) - inner_x)) / @as(f64, @floatFromInt(@max(@as(usize, 1), inner_w - 1)));
        var best_dist: f64 = std.math.inf(f64);
        for (ds_sizes[0..n_ds_sz]) |sz| {
            const sx_n = mapX(@floatFromInt(sz), min_x, max_x, st.plot_log_scale);
            const d = @abs(sx_n - mx_rel);
            if (d < best_dist) {
                best_dist = d;
                focus_n = sz;
            }
        }
        const snap_x = inner_x + @min(inner_w - 1, @as(usize, @intFromFloat(@round(mapX(@floatFromInt(focus_n), min_x, max_x, st.plot_log_scale) * @as(f64, @floatFromInt(inner_w - 1))))));
        var chy: usize = 0;
        while (chy < inner_h) : (chy += 1) {
            const cell = scr.back[(inner_y + chy) * scr.w + snap_x];
            if (cell.cp == ' ' or cell.cp == '·') {
                scr.setCell(snap_x, inner_y + chy, '┆', Color.overlay0, Color.mantle, false);
            }
        }
    }

    // Bottom Live Tooltip Readout Box (shows every visible variant's exact value at `focus_n`!)
    const tip_y = box_y + box_h + 1;
    var tip_title_b: [80]u8 = undefined;
    var fn_b: [24]u8 = undefined;
    const tip_title = std.fmt.bufPrint(&tip_title_b, "Leitura em n = {s} ({s}) — passe o mouse sobre o gráfico", .{
        fmtCompactSize(&fn_b, focus_n),
        st.metric.label(),
    }) catch "Leitura";
    scr.drawBox(x, tip_y, w, tooltip_h, Color.surface2, Color.mantle, tip_title, Color.sky, false);

    var tx = x + 2;
    for (ds_vars[0..n_ds_vars]) |vi| {
        if (st.variant_hidden[vi]) continue;
        for (st.rows) |*r| {
            if (r.n == focus_n and std.mem.eql(u8, cSlice(&r.dataset), ds_name) and st.variantIndex(cSlice(&r.variant)) == vi) {
                var vb: [24]u8 = undefined;
                var seg_b: [64]u8 = undefined;
                const seg = std.fmt.bufPrint(&seg_b, "● {s}: {s}   ", .{ cSlice(&r.variant), st.metric.fmtValue(&vb, r) }) catch "";
                const slen = root.utf8Len(seg);
                if (tx + slen < x + w - 1) {
                    scr.drawText(tx, tip_y + 1, seg, SERIES_COLORS[vi % SERIES_COLORS.len], Color.mantle, slen, hovered_var != null and hovered_var.? == vi);
                    tx += slen;
                }
                break;
            }
        }
    }
}

fn drawSeriesToCanvas(
    canvas: *BrailleCanvas,
    st: *const ExplorerState,
    ds_name: []const u8,
    vi: usize,
    ds_sizes: []const usize,
    min_x: f64,
    max_x: f64,
    min_y: f64,
    max_y: f64,
    max_px: isize,
    max_py: isize,
    reveal_px: isize,
    mapX: fn (f64, f64, f64, bool) f64,
    mapY: fn (f64, f64, f64, bool) f64,
) void {
    var has_prev = false;
    var prev_x: isize = 0;
    var prev_y: isize = 0;

    for (ds_sizes) |sz| {
        for (st.rows) |*r| {
            if (r.n == sz and std.mem.eql(u8, cSlice(&r.dataset), ds_name) and st.variantIndex(cSlice(&r.variant)) == vi) {
                const nx = mapX(@floatFromInt(r.n), min_x, max_x, st.plot_log_scale);
                const ny = mapY(st.metric.valueOf(r), min_y, max_y, st.plot_log_scale);
                const px: isize = @intFromFloat(@round(nx * @as(f64, @floatFromInt(max_px))));
                const py: isize = max_py - @as(isize, @intFromFloat(@round(ny * @as(f64, @floatFromInt(max_py)))));
                if (has_prev) {
                    if (prev_x <= reveal_px) {
                        const clamped_x = @min(px, reveal_px);
                        const frac: f64 = if (px > prev_x)
                            @as(f64, @floatFromInt(clamped_x - prev_x)) / @as(f64, @floatFromInt(px - prev_x))
                        else
                            1.0;
                        const clamped_y: isize = prev_y + @as(isize, @intFromFloat(@round(@as(f64, @floatFromInt(py - prev_y)) * frac)));
                        canvas.drawLine(prev_x, prev_y, clamped_x, clamped_y, @intCast(vi % SERIES_COLORS.len));
                    }
                } else if (px <= reveal_px) {
                    canvas.setDot(px, py, @intCast(vi % SERIES_COLORS.len));
                }
                prev_x = px;
                prev_y = py;
                has_prev = true;
                break;
            }
        }
    }
}

fn drawRightAligned(scr: *Screen, x: usize, y: usize, width: usize, text: []const u8, fg: Color, bg: Color, bold: bool) void {
    const len = root.utf8Len(text);
    if (len >= width) {
        scr.drawText(x, y, text, fg, bg, width, bold);
    } else {
        scr.drawText(x + (width - len), y, text, fg, bg, len, bold);
    }
}

// ---------------------------------------------------------------------------
// Public Entry Point Called by `qs_tui_summary`
// ---------------------------------------------------------------------------
pub fn runInteractive(alloc: std.mem.Allocator, rows: []const QsUiSummaryRow, mouse_enabled: bool) void {
    var scr = Screen.init(alloc) catch return;
    defer scr.deinit(alloc);

    var st = ExplorerState.init(alloc, rows) catch return;
    defer st.deinit(alloc);

    var mouse = MouseState{};
    var poller = InputPoller{};
    var tick: usize = 0;

    // Force a crisp full redraw when transitioning from progress dashboard to Summary Explorer
    scr.force_full = true;
    _ = mouse_enabled;

    while (!st.quit) {
        const now_ns = root.getMonotonicNs();
        const now_s: f32 = @floatCast(@as(f64, @floatFromInt(now_ns -| st.start_ns)) / 1_000_000_000.0);

        poller.poll(&st, &mouse, now_s);
        if (st.quit) break;

        const sz = root.getTermSize();
        scr.resize(sz.w, sz.h);
        renderExplorer(&scr, &st, &mouse, now_ns, tick);
        scr.flushDiff();

        tick +%= 1;
        root.sleepMs(33); // ~30 FPS silky smooth animations & instant input response
    }
}
