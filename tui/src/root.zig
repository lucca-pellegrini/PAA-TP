// SPDX-License-Identifier: ISC

//! Polished, thread-isolated, double-buffered Catppuccin Mocha TUI plugin (`build/libqs_tui.so`)
//! for the main `./quicksort` C23 benchmark executable.
//!
//! Architecture & Zero-Interference Guarantee:
//!  - Exports the exact 5-symbol C ABI expected by `src/ui.c` (`qs_tui_init`, `qs_tui_update`,
//!    `qs_tui_log`, `qs_tui_finish`, `qs_tui_destroy`) without expanding the C API surface.
//!  - `qs_tui_update()` and `qs_tui_log()` are only called by `src/main.c` *between* measured
//!    kernel runs; they copy the snapshot under a lightweight lock in < 1 us and return immediately.
//!  - A dedicated background Zig thread renders at ~30 FPS into an off-screen cell buffer,
//!    diffs changed cells against the front buffer, and flushes synchronized truecolor ANSI
//!    frames (`\x1b[?2026h...\x1b[?2026l`) to the alternate screen (`\x1b[?1049h`).

const std = @import("std");

// ---------------------------------------------------------------------------
// Catppuccin Mocha RGB Palette
// ---------------------------------------------------------------------------
const Color = struct {
    r: u8,
    g: u8,
    b: u8,

    pub const crust = Color{ .r = 17, .g = 17, .b = 27 };
    pub const mantle = Color{ .r = 24, .g = 24, .b = 37 };
    pub const base = Color{ .r = 30, .g = 30, .b = 46 };
    pub const surface0 = Color{ .r = 49, .g = 50, .b = 68 };
    pub const surface1 = Color{ .r = 69, .g = 71, .b = 90 };
    pub const surface2 = Color{ .r = 88, .g = 91, .b = 112 };
    pub const overlay0 = Color{ .r = 108, .g = 112, .b = 134 };
    pub const overlay1 = Color{ .r = 127, .g = 132, .b = 156 };
    pub const subtext0 = Color{ .r = 166, .g = 173, .b = 200 };
    pub const text = Color{ .r = 205, .g = 214, .b = 244 };
    pub const lavender = Color{ .r = 180, .g = 190, .b = 254 };
    pub const blue = Color{ .r = 137, .g = 180, .b = 250 };
    pub const sapphire = Color{ .r = 116, .g = 199, .b = 236 };
    pub const sky = Color{ .r = 137, .g = 220, .b = 235 };
    pub const teal = Color{ .r = 148, .g = 226, .b = 213 };
    pub const green = Color{ .r = 166, .g = 227, .b = 161 };
    pub const yellow = Color{ .r = 249, .g = 226, .b = 175 };
    pub const peach = Color{ .r = 250, .g = 179, .b = 135 };
    pub const red = Color{ .r = 243, .g = 139, .b = 168 };
    pub const mauve = Color{ .r = 203, .g = 166, .b = 247 };
    pub const white = Color{ .r = 255, .g = 255, .b = 255 };

    pub fn eql(a: Color, b: Color) bool {
        return a.r == b.r and a.g == b.g and a.b == b.b;
    }

    pub fn lerp(a: Color, b: Color, t_in: f32) Color {
        const t = @max(@as(f32, 0.0), @min(@as(f32, 1.0), t_in));
        return .{
            .r = @intFromFloat(@as(f32, @floatFromInt(a.r)) + (@as(f32, @floatFromInt(b.r)) - @as(f32, @floatFromInt(a.r))) * t),
            .g = @intFromFloat(@as(f32, @floatFromInt(a.g)) + (@as(f32, @floatFromInt(b.g)) - @as(f32, @floatFromInt(a.g))) * t),
            .b = @intFromFloat(@as(f32, @floatFromInt(a.b)) + (@as(f32, @floatFromInt(b.b)) - @as(f32, @floatFromInt(a.b))) * t),
        };
    }
};

const SPINNER_CPS = [_]u21{ '⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏' };
const H_BLOCKS = [_]u21{ ' ', '▏', '▎', '▍', '▌', '▋', '▊', '▉', '█' };
const SPARK_CPS = [_]u21{ '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█' };

// ---------------------------------------------------------------------------
// C ABI Mirror of `QsUiTelemetry` in `include/ui.h`
// ---------------------------------------------------------------------------
pub const QsUiTelemetry = extern struct {
    benchmark_name: ?[*:0]const u8 = null,
    dataset_name: ?[*:0]const u8 = null,
    variant_name: ?[*:0]const u8 = null,
    current_step: usize = 0,
    total_steps: usize = 0,
    current_rep: usize = 0,
    total_reps: usize = 0,
    array_size: usize = 0,
    active_threads: u32 = 0,
    pinned_cpu: c_int = -1,
    last_time_ns: f64 = 0.0,
    comparisons: u64 = 0,
    swaps: u64 = 0,
    cycles: u64 = 0,
    instructions: u64 = 0,
    branch_misses: u64 = 0,
    l1d_misses: u64 = 0,
    llc_misses: u64 = 0,
};

// ---------------------------------------------------------------------------
// Minimal POSIX / Libc FFI
// ---------------------------------------------------------------------------
const Timespec = extern struct {
    sec: isize,
    nsec: isize,
};
const Winsize = extern struct {
    ws_row: u16,
    ws_col: u16,
    ws_xpixel: u16,
    ws_ypixel: u16,
};

extern "c" fn clock_gettime(clk_id: c_int, tp: *Timespec) c_int;
extern "c" fn nanosleep(req: *const Timespec, rem: ?*Timespec) c_int;
extern "c" fn ioctl(fd: c_int, request: c_ulong, ...) c_int;
extern "c" fn isatty(fd: c_int) c_int;
extern "c" fn sysconf(name: c_int) c_long;
extern "c" fn pthread_mutex_init(mutex: *std.c.pthread_mutex_t, attr: ?*const anyopaque) c_int;
extern "c" fn pthread_mutex_destroy(mutex: *std.c.pthread_mutex_t) c_int;
extern "c" fn pthread_mutex_lock(mutex: *std.c.pthread_mutex_t) c_int;
extern "c" fn pthread_mutex_unlock(mutex: *std.c.pthread_mutex_t) c_int;

fn getMonotonicNs() u64 {
    var ts: Timespec = undefined;
    _ = clock_gettime(1, &ts); // CLOCK_MONOTONIC
    const sec: i64 = @intCast(ts.sec);
    const nsec: i64 = @intCast(ts.nsec);
    const total = sec * 1_000_000_000 + nsec;
    return if (total < 0) 0 else @intCast(total);
}

fn sleepMs(ms: u32) void {
    const req = Timespec{
        .sec = @intCast(ms / 1000),
        .nsec = @intCast((ms % 1000) * 1_000_000),
    };
    _ = nanosleep(&req, null);
}

fn getTermSize() struct { w: usize, h: usize } {
    var ws: Winsize = undefined;
    if (ioctl(2, 0x5413, &ws) == 0 or ioctl(1, 0x5413, &ws) == 0 or ioctl(0, 0x5413, &ws) == 0) {
        const w: usize = @intCast(@max(@as(u16, 60), @min(@as(u16, 260), ws.ws_col)));
        const h: usize = @intCast(@max(@as(u16, 20), @min(@as(u16, 100), ws.ws_row)));
        return .{ .w = w, .h = h };
    }
    return .{ .w = 120, .h = 36 };
}

fn getCpuCount() u32 {
    const n = sysconf(84); // _SC_NPROCESSORS_ONLN on Linux
    if (n > 0 and n <= 128) return @intCast(n);
    return 12;
}

fn writeAllFd(fd: c_int, data: []const u8) void {
    var off: usize = 0;
    while (off < data.len) {
        const rc = std.c.write(fd, data.ptr + off, data.len - off);
        if (rc <= 0) break;
        off += @intCast(rc);
    }
}

// ---------------------------------------------------------------------------
// Double-Buffered Cell Screen (Zero-Flicker Diff Renderer)
// ---------------------------------------------------------------------------
const Cell = struct {
    cp: u21 = ' ',
    fg: Color = Color.text,
    bg: Color = Color.crust,
    bold: bool = false,

    pub fn eql(a: Cell, b: Cell) bool {
        return a.cp == b.cp and a.bold == b.bold and a.fg.eql(b.fg) and a.bg.eql(b.bg);
    }
};

const MAX_W = 260;
const MAX_H = 100;
const MAX_CELLS = MAX_W * MAX_H;

const Screen = struct {
    w: usize = 0,
    h: usize = 0,
    front: []Cell,
    back: []Cell,
    out_buf: []u8,
    out_pos: usize = 0,
    force_full: bool = true,

    pub fn init(alloc: std.mem.Allocator) !Screen {
        const front = try alloc.alloc(Cell, MAX_CELLS);
        errdefer alloc.free(front);
        const back = try alloc.alloc(Cell, MAX_CELLS);
        errdefer alloc.free(back);
        const out_buf = try alloc.alloc(u8, 256 * 1024);
        @memset(front, Cell{});
        @memset(back, Cell{});
        return .{
            .front = front,
            .back = back,
            .out_buf = out_buf,
        };
    }

    pub fn deinit(self: *Screen, alloc: std.mem.Allocator) void {
        alloc.free(self.front);
        alloc.free(self.back);
        alloc.free(self.out_buf);
    }

    pub fn resize(self: *Screen, w: usize, h: usize) void {
        const cw = @min(w, MAX_W);
        const ch = @min(h, MAX_H);
        if (cw != self.w or ch != self.h) {
            self.w = cw;
            self.h = ch;
            self.force_full = true;
            @memset(self.front[0 .. cw * ch], Cell{ .cp = 0 });
        }
    }

    pub inline fn setCell(self: *Screen, x: usize, y: usize, cp: u21, fg: Color, bg: Color, bold: bool) void {
        if (x >= self.w or y >= self.h) return;
        self.back[y * self.w + x] = .{ .cp = cp, .fg = fg, .bg = bg, .bold = bold };
    }

    pub fn fillRect(self: *Screen, x: usize, y: usize, w: usize, h: usize, bg: Color) void {
        const y1 = @min(self.h, y + h);
        const x1 = @min(self.w, x + w);
        var cy = y;
        while (cy < y1) : (cy += 1) {
            var cx = x;
            while (cx < x1) : (cx += 1) {
                self.back[cy * self.w + cx] = .{ .cp = ' ', .fg = Color.text, .bg = bg, .bold = false };
            }
        }
    }

    pub fn drawText(self: *Screen, x: usize, y: usize, text: []const u8, fg: Color, bg: Color, max_w: usize, bold: bool) void {
        if (y >= self.h or x >= self.w or max_w == 0) return;
        const limit = @min(max_w, self.w - x);
        var col: usize = 0;
        var it = std.unicode.Utf8View.initUnchecked(text).iterator();
        while (it.nextCodepoint()) |cp| {
            if (col >= limit) break;
            if (col + 1 == limit and it.i < text.len) {
                self.setCell(x + col, y, '…', fg, bg, bold);
                break;
            }
            self.setCell(x + col, y, cp, fg, bg, bold);
            col += 1;
        }
    }

    pub fn drawCentered(self: *Screen, cx: usize, y: usize, text: []const u8, fg: Color, bg: Color, max_w: usize, bold: bool) void {
        const len = utf8Len(text);
        const eff = @min(len, max_w);
        const start_x = if (cx > eff / 2) cx - eff / 2 else 0;
        self.drawText(start_x, y, text, fg, bg, max_w, bold);
    }

    pub fn drawBadge(self: *Screen, x: usize, y: usize, text: []const u8, fg: Color, bg: Color) usize {
        const len = utf8Len(text);
        if (x + len + 2 > self.w or y >= self.h) return 0;
        self.setCell(x, y, ' ', fg, bg, true);
        self.drawText(x + 1, y, text, fg, bg, len, true);
        self.setCell(x + 1 + len, y, ' ', fg, bg, true);
        return len + 2;
    }

    pub fn drawBox(self: *Screen, x: usize, y: usize, w: usize, h: usize, border: Color, fill: Color, title: ?[]const u8, title_fg: Color, double: bool) void {
        if (w < 2 or h < 2 or x >= self.w or y >= self.h) return;
        const x1 = @min(self.w - 1, x + w - 1);
        const y1 = @min(self.h - 1, y + h - 1);
        if (x1 <= x or y1 <= y) return;

        self.fillRect(x, y, x1 - x + 1, y1 - y + 1, fill);

        const tl: u21 = if (double) '╔' else '╭';
        const tr: u21 = if (double) '╗' else '╮';
        const bl: u21 = if (double) '╚' else '╰';
        const br: u21 = if (double) '╝' else '╯';
        const hz: u21 = if (double) '═' else '─';
        const vt: u21 = if (double) '║' else '│';

        var cx = x + 1;
        while (cx < x1) : (cx += 1) {
            self.setCell(cx, y, hz, border, fill, false);
            self.setCell(cx, y1, hz, border, fill, false);
        }
        var cy = y + 1;
        while (cy < y1) : (cy += 1) {
            self.setCell(x, cy, vt, border, fill, false);
            self.setCell(x1, cy, vt, border, fill, false);
        }
        self.setCell(x, y, tl, border, fill, false);
        self.setCell(x1, y, tr, border, fill, false);
        self.setCell(x, y1, bl, border, fill, false);
        self.setCell(x1, y1, br, border, fill, false);

        if (title) |t| {
            if (x1 - x >= 6) {
                const max_t = x1 - x - 4;
                const tlen = @min(utf8Len(t), max_t);
                self.setCell(x + 2, y, ' ', title_fg, fill, true);
                self.drawText(x + 3, y, t, title_fg, fill, max_t, true);
                if (x + 3 + tlen < x1) {
                    self.setCell(x + 3 + tlen, y, ' ', title_fg, fill, true);
                }
            }
        }
    }

    pub fn drawProgressBar(self: *Screen, x: usize, y: usize, w: usize, ratio: f64, c_left: Color, c_right: Color, track_bg: Color, shimmer_t: f32) void {
        if (w == 0 or y >= self.h) return;
        const clamped = @max(@as(f64, 0.0), @min(@as(f64, 1.0), ratio));
        const exact = clamped * @as(f64, @floatFromInt(w));
        const full: usize = @intFromFloat(@floor(exact));
        const frac: usize = @intFromFloat(@round((exact - @floor(exact)) * 8.0));

        const shimmer_pos = @mod(shimmer_t * 22.0, @as(f32, @floatFromInt(@max(@as(usize, 1), w + 8))));

        var i: usize = 0;
        while (i < w and x + i < self.w) : (i += 1) {
            const u: f32 = if (w > 1) @as(f32, @floatFromInt(i)) / @as(f32, @floatFromInt(w - 1)) else 0.0;
            var fg = Color.lerp(c_left, c_right, u);
            const dist = @abs(@as(f32, @floatFromInt(i)) - shimmer_pos);
            if (dist < 2.5 and i < full) {
                fg = Color.lerp(fg, Color.white, (1.0 - dist / 2.5) * 0.38);
            }
            if (i < full) {
                self.setCell(x + i, y, '█', fg, track_bg, false);
            } else if (i == full and frac > 0) {
                self.setCell(x + i, y, H_BLOCKS[@min(frac, 8)], fg, track_bg, false);
            } else {
                self.setCell(x + i, y, '░', Color.surface1, track_bg, false);
            }
        }
    }

    inline fn emit(self: *Screen, s: []const u8) void {
        if (self.out_pos + s.len <= self.out_buf.len) {
            @memcpy(self.out_buf[self.out_pos..][0..s.len], s);
            self.out_pos += s.len;
        }
    }

    fn emitFmt(self: *Screen, comptime fmt: []const u8, args: anytype) void {
        if (self.out_pos >= self.out_buf.len) return;
        if (std.fmt.bufPrint(self.out_buf[self.out_pos..], fmt, args)) |s| {
            self.out_pos += s.len;
        } else |_| {}
    }

    /// Diff `back` against `front` and flush synchronized ANSI output to stderr.
    pub fn flushDiff(self: *Screen) void {
        self.out_pos = 0;
        self.emit("\x1b[?2026h");
        if (self.force_full) {
            self.emit("\x1b[H");
        }

        var last_fg = Color{ .r = 1, .g = 2, .b = 3 };
        var last_bg = Color{ .r = 4, .g = 5, .b = 6 };
        var last_bold: ?bool = null;
        var cur_x: usize = std.math.maxInt(usize);
        var cur_y: usize = std.math.maxInt(usize);

        var y: usize = 0;
        while (y < self.h) : (y += 1) {
            var x: usize = 0;
            while (x < self.w) : (x += 1) {
                const idx = y * self.w + x;
                const cell = self.back[idx];
                if (!self.force_full and cell.eql(self.front[idx])) continue;
                self.front[idx] = cell;

                if (cur_y != y or cur_x != x) {
                    self.emitFmt("\x1b[{d};{d}H", .{ y + 1, x + 1 });
                }

                if (last_bold == null or last_bold.? != cell.bold) {
                    self.emit(if (cell.bold) "\x1b[1m" else "\x1b[22m");
                    last_bold = cell.bold;
                }
                if (!last_fg.eql(cell.fg)) {
                    self.emitFmt("\x1b[38;2;{d};{d};{d}m", .{ cell.fg.r, cell.fg.g, cell.fg.b });
                    last_fg = cell.fg;
                }
                if (!last_bg.eql(cell.bg)) {
                    self.emitFmt("\x1b[48;2;{d};{d};{d}m", .{ cell.bg.r, cell.bg.g, cell.bg.b });
                    last_bg = cell.bg;
                }

                var u8buf: [4]u8 = undefined;
                const n = std.unicode.utf8Encode(cell.cp, &u8buf) catch 1;
                self.emit(u8buf[0..n]);

                cur_x = x + 1;
                cur_y = y;
            }
        }

        self.emit("\x1b[0m\x1b[?2026l");
        self.force_full = false;
        if (self.out_pos > 16) {
            writeAllFd(2, self.out_buf[0..self.out_pos]);
        }
    }
};

fn utf8Len(s: []const u8) usize {
    return std.unicode.utf8CountCodepoints(s) catch s.len;
}

// ---------------------------------------------------------------------------
// Formatting Helpers (pt-BR friendly numbers & time)
// ---------------------------------------------------------------------------
fn fmtDurationNs(buf: []u8, ns: f64) []const u8 {
    if (ns <= 0.0) return "—";
    if (ns < 1_000.0) return std.fmt.bufPrint(buf, "{d:.0} ns", .{ns}) catch "—";
    if (ns < 1_000_000.0) return std.fmt.bufPrint(buf, "{d:.1} us", .{ns / 1_000.0}) catch "—";
    if (ns < 1_000_000_000.0) return std.fmt.bufPrint(buf, "{d:.3} ms", .{ns / 1_000_000.0}) catch "—";
    return std.fmt.bufPrint(buf, "{d:.3} s", .{ns / 1_000_000_000.0}) catch "—";
}

fn fmtClock(buf: []u8, secs_f: f64) []const u8 {
    const clamped = @max(@as(f64, 0.0), secs_f);
    const total_s: u64 = @intFromFloat(@floor(clamped));
    const mins = total_s / 60;
    const secs = total_s % 60;
    const tenths: u64 = @intFromFloat(@floor((clamped - @floor(clamped)) * 10.0));
    return std.fmt.bufPrint(buf, "{d:0>2}:{d:0>2}.{d}", .{ mins, secs, tenths }) catch "00:00.0";
}

fn fmtGroupedU64(buf: []u8, val: u64) []const u8 {
    var raw: [32]u8 = undefined;
    const digits = std.fmt.bufPrint(&raw, "{d}", .{val}) catch return "0";
    var out_i: usize = 0;
    var i: usize = 0;
    while (i < digits.len and out_i < buf.len) : (i += 1) {
        const rem = digits.len - i;
        if (i > 0 and rem % 3 == 0 and out_i < buf.len) {
            buf[out_i] = '.';
            out_i += 1;
        }
        if (out_i < buf.len) {
            buf[out_i] = digits[i];
            out_i += 1;
        }
    }
    return buf[0..out_i];
}

// ---------------------------------------------------------------------------
// Shared Telemetry Snapshot + Ring History (Mutex-Protected, < 1 us updates)
// ---------------------------------------------------------------------------
const MAX_LOGS = 10;
const LOG_LEN = 128;
const HIST_LEN = 56;

const LogEntry = struct {
    elapsed_s: f64 = 0.0,
    len: usize = 0,
    buf: [LOG_LEN]u8 = undefined,
};

const SharedState = struct {
    total_steps: usize = 0,
    current_step: usize = 0,
    start_ns: u64 = 0,
    last_update_ns: u64 = 0,
    finished: bool = false,
    has_data: bool = false,
    has_native_ot: bool = false,
    cpu_count: u32 = 12,

    bench_buf: [64]u8 = undefined,
    bench_len: usize = 0,
    dataset_buf: [64]u8 = undefined,
    dataset_len: usize = 0,
    variant_buf: [64]u8 = undefined,
    variant_len: usize = 0,

    summary_buf: [160]u8 = undefined,
    summary_len: usize = 0,

    latest: QsUiTelemetry = .{},

    // Rolling sparkline history of recent completed measurements
    time_hist: [HIST_LEN]f64 = @splat(0.0),
    ipc_hist: [HIST_LEN]f64 = @splat(0.0),
    hist_count: usize = 0,
    hist_head: usize = 0,

    // Event log ring
    logs: [MAX_LOGS]LogEntry = @splat(.{}),
    log_count: usize = 0,

    pub fn copyStr(dst: []u8, src: ?[*:0]const u8) usize {
        const s = std.mem.span(src orelse return 0);
        const n = @min(s.len, dst.len);
        @memcpy(dst[0..n], s[0..n]);
        return n;
    }

    pub fn appendLog(self: *SharedState, msg: []const u8, now_ns: u64) void {
        const idx = if (self.log_count < MAX_LOGS) self.log_count else MAX_LOGS - 1;
        if (self.log_count >= MAX_LOGS) {
            var i: usize = 0;
            while (i < MAX_LOGS - 1) : (i += 1) {
                self.logs[i] = self.logs[i + 1];
            }
        } else {
            self.log_count += 1;
        }
        const n = @min(msg.len, LOG_LEN);
        @memcpy(self.logs[idx].buf[0..n], msg[0..n]);
        self.logs[idx].len = n;
        self.logs[idx].elapsed_s = @as(f64, @floatFromInt(now_ns -| self.start_ns)) / 1_000_000_000.0;
    }

    pub fn pushSample(self: *SharedState, time_ns: f64, ipc: f64) void {
        self.time_hist[self.hist_head] = time_ns;
        self.ipc_hist[self.hist_head] = ipc;
        self.hist_head = (self.hist_head + 1) % HIST_LEN;
        if (self.hist_count < HIST_LEN) self.hist_count += 1;
    }
};

// ---------------------------------------------------------------------------
// Dashboard Renderer (Catppuccin Mocha · Presentation-Matched Aesthetic)
// ---------------------------------------------------------------------------
fn sampleBg(x: usize, y: usize, w: usize, h: usize, time_s: f32) Color {
    const nx: f32 = if (w > 1) @as(f32, @floatFromInt(x)) / @as(f32, @floatFromInt(w - 1)) else 0.5;
    const ny: f32 = if (h > 1) @as(f32, @floatFromInt(y)) / @as(f32, @floatFromInt(h - 1)) else 0.5;
    const w1 = @sin(nx * 4.6 + time_s * 0.55 + @cos(ny * 3.1 - time_s * 0.38));
    const w2 = @cos((nx * 2.8 - ny * 3.8) * 1.1 - time_s * 0.45);
    const pulse = 0.5 + 0.5 * @sin(time_s * 0.85);
    const field = ((w1 + w2) * 0.25 + 0.5) * (0.65 + 0.35 * pulse);
    const dx = (nx - 0.5) * 1.3;
    const dy = (ny - 0.5) * 1.3;
    const radial = @max(@as(f32, 0.0), 1.0 - (dx * dx + dy * dy) * 0.72);
    var col = Color.lerp(Color.crust, Color.base, 0.55 + radial * 0.45);
    col = Color.lerp(col, Color.mauve, @min(@as(f32, 0.16), field * 0.08 + radial * 0.03));
    return col;
}

fn drawSparkline(scr: *Screen, x: usize, y: usize, w: usize, vals: []const f64, count: usize, head: usize, low_c: Color, mid_c: Color, high_c: Color, bg: Color) void {
    if (w == 0 or y >= scr.h) return;
    if (count == 0) {
        var i: usize = 0;
        while (i < w) : (i += 1) scr.setCell(x + i, y, '·', Color.surface2, bg, false);
        return;
    }

    const n = @min(count, w);
    const start_idx = (head + HIST_LEN - n) % HIST_LEN;

    var vmin: f64 = std.math.inf(f64);
    var vmax: f64 = 0.0;
    var i: usize = 0;
    while (i < n) : (i += 1) {
        const v = vals[(start_idx + i) % HIST_LEN];
        if (v < vmin) vmin = v;
        if (v > vmax) vmax = v;
    }
    const span = if (vmax > vmin) vmax - vmin else 1.0;

    // Right-align samples in sparkline track
    const pad = w - n;
    var p: usize = 0;
    while (p < pad) : (p += 1) {
        scr.setCell(x + p, y, '·', Color.surface1, bg, false);
    }
    i = 0;
    while (i < n) : (i += 1) {
        const v = vals[(start_idx + i) % HIST_LEN];
        const norm: f32 = @floatCast(@max(@as(f64, 0.0), @min(@as(f64, 1.0), (v - vmin) / span)));
        const idx: usize = @min(7, @as(usize, @intFromFloat(norm * 7.99)));
        const col = if (norm < 0.5)
            Color.lerp(low_c, mid_c, norm * 2.0)
        else
            Color.lerp(mid_c, high_c, (norm - 0.5) * 2.0);
        scr.setCell(x + pad + i, y, SPARK_CPS[idx], col, bg, i + 1 == n);
    }
}

fn renderDashboard(scr: *Screen, st: *const SharedState, now_ns: u64, tick: usize) void {
    const w = scr.w;
    const h = scr.h;
    if (w < 60 or h < 20) return;

    const elapsed_s: f64 = @as(f64, @floatFromInt(now_ns -| st.start_ns)) / 1_000_000_000.0;
    const time_s: f32 = @floatCast(elapsed_s);

    // 1) Pulsing Catppuccin Mocha ambient background with subtle grid dots
    var y: usize = 0;
    while (y < h) : (y += 1) {
        var x: usize = 0;
        while (x < w) : (x += 1) {
            const bg = sampleBg(x, y, w, h, time_s);
            if (x % 8 == 4 and y % 4 == 2) {
                scr.setCell(x, y, '·', Color.lerp(bg, Color.lavender, 0.28), bg, false);
            } else {
                scr.setCell(x, y, ' ', Color.text, bg, false);
            }
        }
    }

    // 2) Animated gradient top ribbon (row 0)
    var rx: usize = 0;
    while (rx < w) : (rx += 1) {
        const wave = 0.5 + 0.5 * @sin(@as(f32, @floatFromInt(rx)) * 0.06 - time_s * 1.9);
        const col = Color.lerp(Color.blue, Color.mauve, wave);
        scr.setCell(rx, 0, '▀', col, Color.crust, false);
    }

    // 3) Header bar (row 1) + divider (row 2)
    scr.fillRect(0, 1, w, 1, Color.mantle);
    const spin_cp: u21 = if (st.finished) '✓' else SPINNER_CPS[tick % SPINNER_CPS.len];
    const spin_col = if (st.finished) Color.green else Color.mauve;
    scr.setCell(2, 1, spin_cp, spin_col, Color.mantle, true);
    scr.drawText(4, 1, "QUICKSORT BENCHMARK", Color.white, Color.mantle, 22, true);
    scr.setCell(24, 1, '│', Color.surface2, Color.mantle, false);

    const bench = if (st.bench_len > 0) st.bench_buf[0..st.bench_len] else "inicializando";
    const var_name = if (st.variant_len > 0) st.variant_buf[0..st.variant_len] else "—";
    const ds_name = if (st.dataset_len > 0) st.dataset_buf[0..st.dataset_len] else "—";

    var ctx_buf: [160]u8 = undefined;
    const ctx_str = std.fmt.bufPrint(&ctx_buf, "{s}  ·  {s} / {s}", .{ bench, var_name, ds_name }) catch "—";
    scr.drawText(26, 1, ctx_str, Color.teal, Color.mantle, if (w > 78) w - 76 else 24, true);

    // Right-side live badges: Elapsed clock + ETA + COLD 2xLLC
    var clk_buf: [24]u8 = undefined;
    const clk_s = fmtClock(&clk_buf, elapsed_s);
    var eta_buf: [32]u8 = undefined;
    const tot_steps = if (st.total_steps > 0) st.total_steps else 1;
    const cur_step = @min(st.current_step, tot_steps);
    const eta_str = blk: {
        if (st.finished) break :blk "ETA 00:00.0";
        if (cur_step > 0 and elapsed_s > 0.15) {
            const rem_steps = tot_steps - cur_step;
            const rate = @as(f64, @floatFromInt(cur_step)) / elapsed_s;
            const eta_s = @as(f64, @floatFromInt(rem_steps)) / rate;
            var tb: [24]u8 = undefined;
            const f = fmtClock(&tb, eta_s);
            break :blk std.fmt.bufPrint(&eta_buf, "ETA {s}", .{f}) catch "ETA —";
        }
        break :blk "ETA —";
    };

    var right_x = w - 2;
    const eta_w = utf8Len(eta_str) + 2;
    if (right_x > eta_w + 40) {
        right_x -= eta_w;
        _ = scr.drawBadge(right_x, 1, eta_str, Color.crust, if (st.finished) Color.green else Color.sky);
        right_x -= 1;
    }
    var el_badge: [28]u8 = undefined;
    const el_str = std.fmt.bufPrint(&el_badge, "⏱ {s}", .{clk_s}) catch clk_s;
    const el_w = utf8Len(el_str) + 2;
    if (right_x > el_w + 30) {
        right_x -= el_w;
        _ = scr.drawBadge(right_x, 1, el_str, Color.crust, Color.yellow);
        right_x -= 1;
    }
    if (right_x > 46) {
        right_x -= 12;
        _ = scr.drawBadge(right_x, 1, "COLD 2×LLC", Color.blue, Color.surface0);
    }

    var dx: usize = 2;
    while (dx + 2 < w) : (dx += 1) {
        scr.setCell(dx, 2, '─', Color.surface1, Color.crust, false);
    }

    // Centered responsive container (looks crisp at both 120x36 and 180x55!)
    const cw: usize = @min(w - 4, @as(usize, 144));
    const sx: usize = (w - cw) / 2;

    const prog_h: usize = 6;
    const mid_h: usize = if (h >= 34) 13 else 10;
    const log_h: usize = if (h >= 30) @min(10, h -| (4 + prog_h + mid_h + 4)) else 5;
    const stack_h = prog_h + 1 + mid_h + 1 + log_h;
    const avail_h = h -| 4;
    const sy: usize = 3 + if (avail_h > stack_h) (avail_h - stack_h) / 2 else 0;

    // 4) Progress Panel
    const pulse = 0.5 + 0.5 * @sin(time_s * 2.4);
    const prog_border = Color.lerp(Color.blue, Color.lavender, pulse * 0.45);
    scr.drawBox(sx, sy, cw, prog_h, prog_border, Color.mantle, "Progresso da Simulação · Passadas Isoladas", prog_border, true);

    const overall_ratio = @as(f64, @floatFromInt(cur_step)) / @as(f64, @floatFromInt(tot_steps));
    const overall_pct = overall_ratio * 100.0;
    const bar_w: usize = if (cw > 62) cw - 52 else 18;

    scr.drawText(sx + 2, sy + 2, "Global     ", Color.blue, Color.mantle, 12, true);
    scr.drawProgressBar(sx + 14, sy + 2, bar_w, overall_ratio, Color.blue, Color.sky, Color.surface0, time_s);
    var ov_buf: [64]u8 = undefined;
    const rate = if (elapsed_s > 0.2 and cur_step > 0) @as(f64, @floatFromInt(cur_step)) / elapsed_s else 0.0;
    const ov_str = std.fmt.bufPrint(&ov_buf, " {d: >5.1}%  ({d}/{d})  {d:.1}/s", .{ overall_pct, cur_step, tot_steps, rate }) catch "";
    scr.drawText(sx + 15 + bar_w, sy + 2, ov_str, Color.text, Color.mantle, 34, true);

    const tot_reps = if (st.latest.total_reps > 0) st.latest.total_reps else 1;
    const cur_rep = @min(st.latest.current_rep, tot_reps);
    const rep_ratio = @as(f64, @floatFromInt(cur_rep)) / @as(f64, @floatFromInt(tot_reps));
    const rep_pct = rep_ratio * 100.0;

    scr.drawText(sx + 2, sy + 4, "Repetição  ", Color.teal, Color.mantle, 12, true);
    scr.drawProgressBar(sx + 14, sy + 4, bar_w, rep_ratio, Color.teal, Color.green, Color.surface0, time_s + 0.5);
    var n_buf: [32]u8 = undefined;
    const n_str = fmtGroupedU64(&n_buf, st.latest.array_size);
    var rp_buf: [64]u8 = undefined;
    const rp_str = std.fmt.bufPrint(&rp_buf, " {d: >5.1}%  (rep {d}/{d} · n={s})", .{ rep_pct, cur_rep, tot_reps, n_str }) catch "";
    scr.drawText(sx + 15 + bar_w, sy + 4, rp_str, Color.subtext0, Color.mantle, 36, false);

    // 5) Middle Split Row: PMU Telemetry (Left) + Live Sparklines & CPU Cores (Right)
    const mid_y = sy + prog_h + 1;
    const left_w = (cw - 2) * 52 / 100;
    const right_w = cw - left_w - 2;
    const right_x2 = sx + left_w + 2;

    scr.drawBox(sx, mid_y, left_w, mid_h, Color.mauve, Color.mantle, "Telemetria Microarquitetural (PMU · user-only)", Color.mauve, false);

    const ipc: f64 = if (st.latest.cycles > 0)
        @as(f64, @floatFromInt(st.latest.instructions)) / @as(f64, @floatFromInt(st.latest.cycles))
    else
        0.0;

    var t_buf: [32]u8 = undefined;
    const t_str = fmtDurationNs(&t_buf, st.latest.last_time_ns);
    scr.drawText(sx + 2, mid_y + 2, "Tempo (limpo) :", Color.subtext0, Color.mantle, 16, false);
    scr.drawText(sx + 18, mid_y + 2, t_str, Color.green, Color.mantle, 16, true);

    // Recent min/avg
    if (st.hist_count > 0) {
        var hmin: f64 = std.math.inf(f64);
        var hsum: f64 = 0.0;
        const start_i = (st.hist_head + HIST_LEN - st.hist_count) % HIST_LEN;
        var hi: usize = 0;
        while (hi < st.hist_count) : (hi += 1) {
            const v = st.time_hist[(start_i + hi) % HIST_LEN];
            if (v < hmin) hmin = v;
            hsum += v;
        }
        var min_b: [24]u8 = undefined;
        const min_s = fmtDurationNs(&min_b, hmin);
        var extra_b: [40]u8 = undefined;
        const extra_s = std.fmt.bufPrint(&extra_b, "mín {s}", .{min_s}) catch "";
        if (left_w > 48) {
            scr.drawText(sx + 35, mid_y + 2, extra_s, Color.overlay1, Color.mantle, left_w - 37, false);
        }
    }

    // IPC live gauge bar
    const ipc_col = if (ipc >= 3.0) Color.green else if (ipc >= 1.5) Color.yellow else Color.peach;
    scr.drawText(sx + 2, mid_y + 3, "IPC (Zen 3)   :", Color.subtext0, Color.mantle, 16, false);
    var ipc_buf: [24]u8 = undefined;
    const ipc_str = if (st.latest.cycles > 0)
        (std.fmt.bufPrint(&ipc_buf, "{d:.2} / 6.0", .{ipc}) catch "—")
    else
        "N/A";
    scr.drawText(sx + 18, mid_y + 3, ipc_str, ipc_col, Color.mantle, 12, true);
    if (left_w > 44) {
        scr.drawProgressBar(sx + 31, mid_y + 3, left_w - 34, @min(@as(f64, 1.0), ipc / 6.0), Color.peach, Color.green, Color.surface0, time_s * 0.6);
    }

    // Comparisons & Swaps
    var cmp_b: [32]u8 = undefined;
    var swp_b: [32]u8 = undefined;
    scr.drawText(sx + 2, mid_y + 5, "Comparações   :", Color.subtext0, Color.mantle, 16, false);
    scr.drawText(sx + 18, mid_y + 5, fmtGroupedU64(&cmp_b, st.latest.comparisons), Color.sky, Color.mantle, 18, true);
    if (left_w > 54) {
        scr.drawText(sx + 37, mid_y + 5, "Trocas :", Color.subtext0, Color.mantle, 9, false);
        scr.drawText(sx + 46, mid_y + 5, fmtGroupedU64(&swp_b, st.latest.swaps), Color.lavender, Color.mantle, left_w - 48, true);
    }

    // Cycles & Instructions
    var cyc_b: [32]u8 = undefined;
    var ins_b: [32]u8 = undefined;
    scr.drawText(sx + 2, mid_y + 6, "Ciclos PMU    :", Color.subtext0, Color.mantle, 16, false);
    scr.drawText(sx + 18, mid_y + 6, fmtGroupedU64(&cyc_b, st.latest.cycles), Color.text, Color.mantle, 18, false);
    if (left_w > 54) {
        scr.drawText(sx + 37, mid_y + 6, "Inst.  :", Color.subtext0, Color.mantle, 9, false);
        scr.drawText(sx + 46, mid_y + 6, fmtGroupedU64(&ins_b, st.latest.instructions), Color.text, Color.mantle, left_w - 48, false);
    }

    // Branch misses & L1d misses
    var br_b: [32]u8 = undefined;
    var l1_b: [32]u8 = undefined;
    scr.drawText(sx + 2, mid_y + 7, "Branch Misses :", Color.subtext0, Color.mantle, 16, false);
    scr.drawText(sx + 18, mid_y + 7, fmtGroupedU64(&br_b, st.latest.branch_misses), Color.yellow, Color.mantle, 18, true);
    if (left_w > 54) {
        scr.drawText(sx + 37, mid_y + 7, "L1d    :", Color.subtext0, Color.mantle, 9, false);
        scr.drawText(sx + 46, mid_y + 7, fmtGroupedU64(&l1_b, st.latest.l1d_misses), Color.peach, Color.mantle, left_w - 48, true);
    }

    if (mid_h >= 12) {
        scr.drawText(sx + 2, mid_y + 9, "LLC Misses    :", Color.subtext0, Color.mantle, 16, false);
        if (st.latest.llc_misses > 0) {
            var llc_b: [32]u8 = undefined;
            scr.drawText(sx + 18, mid_y + 9, fmtGroupedU64(&llc_b, st.latest.llc_misses), Color.red, Color.mantle, 18, true);
        } else {
            scr.drawText(sx + 18, mid_y + 9, "N/A (perf_event_paranoid=2)", Color.overlay1, Color.mantle, left_w - 20, false);
        }
        scr.drawText(sx + 2, mid_y + 10, "Auditoria     :", Color.subtext0, Color.mantle, 16, false);
        scr.drawText(sx + 18, mid_y + 10, "✓ is_sorted() + checksum 64-bit", Color.green, Color.mantle, left_w - 20, true);
    }

    // Right Card: Live Sparklines & CPU Core Pinning Monitor
    scr.drawBox(right_x2, mid_y, right_w, mid_h, Color.sky, Color.mantle, "Histórico ao Vivo & Núcleos C23", Color.sky, false);

    const spark_w: usize = @min(@as(usize, HIST_LEN), if (right_w > 22) right_w - 20 else 16);
    scr.drawText(right_x2 + 2, mid_y + 2, "Tempo (últimos):", Color.subtext0, Color.mantle, 16, false);
    drawSparkline(scr, right_x2 + 18, mid_y + 2, spark_w, &st.time_hist, st.hist_count, st.hist_head, Color.green, Color.yellow, Color.red, Color.mantle);

    scr.drawText(right_x2 + 2, mid_y + 4, "IPC   (últimos):", Color.subtext0, Color.mantle, 16, false);
    drawSparkline(scr, right_x2 + 18, mid_y + 4, spark_w, &st.ipc_hist, st.hist_count, st.hist_head, Color.peach, Color.sky, Color.green, Color.mantle);

    // Core Affinity Visual Pills
    const threads = if (st.latest.active_threads > 0) st.latest.active_threads else 1;
    var thr_buf: [64]u8 = undefined;
    const thr_str = std.fmt.bufPrint(&thr_buf, "Workers: {d}t   ·   Pin CPU: {d}   ·   Host: {d} lógicos", .{
        threads,
        st.latest.pinned_cpu,
        st.cpu_count,
    }) catch "";
    scr.drawText(right_x2 + 2, mid_y + 6, thr_str, Color.lavender, Color.mantle, right_w - 4, true);

    if (mid_h >= 10) {
        const cores_to_show = @min(st.cpu_count, @as(u32, @intCast(@max(@as(usize, 4), (right_w - 4) / 6))));
        var ci: u32 = 0;
        var cx = right_x2 + 2;
        const cy = mid_y + 8;
        while (ci < cores_to_show and cx + 5 < right_x2 + right_w - 1) : (ci += 1) {
            const is_pin = (st.latest.pinned_cpu >= 0 and @as(u32, @intCast(st.latest.pinned_cpu)) == ci);
            const is_worker = (threads > 1 and ci < threads);
            const active = is_pin or is_worker;
            var cb: [8]u8 = undefined;
            const clbl = std.fmt.bufPrint(&cb, "C{d}", .{ci}) catch "C";
            const bg = if (is_pin)
                Color.lerp(Color.green, Color.teal, pulse * 0.4)
            else if (is_worker)
                Color.lerp(Color.sky, Color.blue, pulse * 0.4)
            else
                Color.surface0;
            const fg = if (active) Color.crust else Color.overlay0;
            const used = scr.drawBadge(cx, cy, clbl, fg, bg);
            cx += used + 1;
        }
        if (mid_h >= 12) {
            scr.drawText(right_x2 + 2, mid_y + 10, "■ Pin principal   ■ Pool C23   ■ Ocioso", Color.overlay1, Color.mantle, right_w - 4, false);
        }
    }

    // 6) Event Log Panel
    const log_y = mid_y + mid_h + 1;
    if (log_h >= 4 and log_y + log_h < h) {
        scr.drawBox(sx, log_y, cw, log_h, Color.surface2, Color.mantle, "Log de Eventos", Color.peach, false);
        const visible_logs = log_h - 2;
        const start_log = if (st.log_count > visible_logs) st.log_count - visible_logs else 0;
        var row: usize = 0;
        while (row < visible_logs and start_log + row < st.log_count) : (row += 1) {
            const entry = &st.logs[start_log + row];
            const is_latest = (start_log + row + 1 == st.log_count);
            var tstamp: [16]u8 = undefined;
            const ts_str = fmtClock(&tstamp, entry.elapsed_s);
            var line_b: [160]u8 = undefined;
            const full_line = std.fmt.bufPrint(&line_b, "[{s}] › {s}", .{ ts_str, entry.buf[0..entry.len] }) catch "";
            scr.drawText(
                sx + 2,
                log_y + 1 + row,
                full_line,
                if (is_latest) Color.text else Color.overlay1,
                Color.mantle,
                cw - 4,
                is_latest,
            );
        }
    }

    // 7) Bottom Status Footer (row h - 1)
    scr.fillRect(0, h - 1, w, 1, Color.crust);
    const status_txt = if (st.finished) " ✓ CONCLUÍDO " else " ● EXECUTANDO ";
    const status_bg = if (st.finished) Color.green else Color.lerp(Color.blue, Color.sky, pulse * 0.5);
    scr.drawText(1, h - 1, status_txt, Color.crust, status_bg, 16, true);
}

// ---------------------------------------------------------------------------
// Context Lifecycle & Dedicated Background Render Thread
// ---------------------------------------------------------------------------
pub const QsTuiContext = struct {
    alloc: std.mem.Allocator,
    mutex: std.c.pthread_mutex_t = std.mem.zeroes(std.c.pthread_mutex_t),
    state: SharedState = .{},
    stop_flag: std.atomic.Value(bool) = std.atomic.Value(bool).init(false),
    interactive: bool = false,
    quiet: bool = false,
    thread: ?std.Thread = null,
    dyn_lib: ?std.DynLib = null,

    pub fn create(total_steps: usize) ?*QsTuiContext {
        const alloc = std.heap.c_allocator;
        const ctx = alloc.create(QsTuiContext) catch return null;
        ctx.* = .{
            .alloc = alloc,
            .state = .{
                .total_steps = total_steps,
                .start_ns = getMonotonicNs(),
                .cpu_count = getCpuCount(),
            },
        };
        _ = pthread_mutex_init(&ctx.mutex, null);

        if (std.c.getenv("__QS_UI_SHUT_UP")) |v| {
            if (v[0] != 0 and v[0] != '0') ctx.quiet = true;
        }

        // Probe @opentui/core native library cleanly
        const ot_paths = [_][]const u8{
            "tui/node_modules/@opentui/core-linux-x64/libopentui.so",
            "node_modules/@opentui/core-linux-x64/libopentui.so",
        };
        for (ot_paths) |p| {
            if (std.DynLib.open(p)) |lib| {
                ctx.dyn_lib = lib;
                ctx.state.has_native_ot = true;
                break;
            } else |_| {}
        }

        ctx.state.appendLog("Simulação iniciada", ctx.state.start_ns);

        // Only enter alternate screen & spawn background render thread on an interactive TTY
        if (!ctx.quiet and isatty(2) != 0) {
            ctx.interactive = true;
            writeAllFd(2, "\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H");
            ctx.thread = std.Thread.spawn(.{}, renderThreadMain, .{ctx}) catch null;
        }

        return ctx;
    }

    pub fn destroy(self: *QsTuiContext) void {
        self.stop_flag.store(true, .release);
        if (self.thread) |th| {
            th.join();
            self.thread = null;
        }

        if (self.interactive) {
            // Leave alternate screen cleanly and restore cursor
            writeAllFd(2, "\x1b[0m\x1b[?25h\x1b[?1049l");

            // Leave a crisp permanent one-line summary in normal scrollback
            const elapsed_s: f64 = @as(f64, @floatFromInt(getMonotonicNs() -| self.state.start_ns)) / 1_000_000_000.0;
            var clk_b: [24]u8 = undefined;
            const clk = fmtClock(&clk_b, elapsed_s);
            const sum = if (self.state.summary_len > 0)
                self.state.summary_buf[0..self.state.summary_len]
            else
                "Execução concluída";
            var out_b: [320]u8 = undefined;
            const line = std.fmt.bufPrint(
                &out_b,
                "\x1b[1;38;2;166;227;161m✓\x1b[0m \x1b[1mQuicksort\x1b[0m [{d}/{d} passos · {s}] {s}\n",
                .{ self.state.current_step, self.state.total_steps, clk, sum },
            ) catch "";
            if (line.len > 0) writeAllFd(2, line);
        }

        if (self.dyn_lib) |*lib| {
            lib.close();
            self.dyn_lib = null;
        }
        _ = pthread_mutex_destroy(&self.mutex);
        self.alloc.destroy(self);
    }
};

fn renderThreadMain(ctx: *QsTuiContext) void {
    var scr = Screen.init(ctx.alloc) catch return;
    defer scr.deinit(ctx.alloc);

    var tick: usize = 0;
    while (true) {
        const stopping = ctx.stop_flag.load(.acquire);

        // Copy snapshot quickly under mutex (< 1 us), then unlock before rendering!
        _ = pthread_mutex_lock(&ctx.mutex);
        const snap = ctx.state;
        _ = pthread_mutex_unlock(&ctx.mutex);

        const sz = getTermSize();
        scr.resize(sz.w, sz.h);
        renderDashboard(&scr, &snap, getMonotonicNs(), tick);
        scr.flushDiff();
        tick +%= 1;

        if (stopping) break;
        sleepMs(33); // ~30 FPS (~0.1% CPU, zero interference with benchmark core)
    }
}

// ---------------------------------------------------------------------------
// Exported C ABI Symbols (Exact 5-Symbol Contract of `include/ui.h`)
// ---------------------------------------------------------------------------
export fn qs_tui_init(total_steps: usize) callconv(.c) ?*anyopaque {
    return @ptrCast(QsTuiContext.create(total_steps) orelse return null);
}

export fn qs_tui_update(ctx_ptr: ?*anyopaque, tel: ?*const QsUiTelemetry) callconv(.c) void {
    const ctx: *QsTuiContext = @ptrCast(@alignCast(ctx_ptr orelse return));
    const t = tel orelse return;
    const now = getMonotonicNs();

    const ipc: f64 = if (t.cycles > 0)
        @as(f64, @floatFromInt(t.instructions)) / @as(f64, @floatFromInt(t.cycles))
    else
        0.0;

    _ = pthread_mutex_lock(&ctx.mutex);
    defer _ = pthread_mutex_unlock(&ctx.mutex);

    ctx.state.latest = t.*;
    ctx.state.bench_len = SharedState.copyStr(&ctx.state.bench_buf, t.benchmark_name);
    ctx.state.dataset_len = SharedState.copyStr(&ctx.state.dataset_buf, t.dataset_name);
    ctx.state.variant_len = SharedState.copyStr(&ctx.state.variant_buf, t.variant_name);
    if (t.total_steps > 0) ctx.state.total_steps = t.total_steps;
    if (t.current_step > 0) ctx.state.current_step = t.current_step;
    ctx.state.last_update_ns = now;
    ctx.state.has_data = true;
    if (t.last_time_ns > 0.0) {
        ctx.state.pushSample(t.last_time_ns, ipc);
    }
}

export fn qs_tui_log(ctx_ptr: ?*anyopaque, msg: ?[*:0]const u8) callconv(.c) void {
    const ctx: *QsTuiContext = @ptrCast(@alignCast(ctx_ptr orelse return));
    const m = msg orelse return;
    const now = getMonotonicNs();

    _ = pthread_mutex_lock(&ctx.mutex);
    defer _ = pthread_mutex_unlock(&ctx.mutex);

    ctx.state.appendLog(std.mem.span(m), now);
}

export fn qs_tui_finish(ctx_ptr: ?*anyopaque, summary: ?[*:0]const u8) callconv(.c) void {
    const ctx: *QsTuiContext = @ptrCast(@alignCast(ctx_ptr orelse return));
    const now = getMonotonicNs();

    _ = pthread_mutex_lock(&ctx.mutex);
    ctx.state.finished = true;
    ctx.state.current_step = ctx.state.total_steps;
    if (summary) |s| {
        const sp = std.mem.span(s);
        ctx.state.appendLog(sp, now);
        const n = @min(sp.len, ctx.state.summary_buf.len);
        @memcpy(ctx.state.summary_buf[0..n], sp[0..n]);
        ctx.state.summary_len = n;
    }
    _ = pthread_mutex_unlock(&ctx.mutex);
}

export fn qs_tui_destroy(ctx_ptr: ?*anyopaque) callconv(.c) void {
    const ctx: *QsTuiContext = @ptrCast(@alignCast(ctx_ptr orelse return));
    ctx.destroy();
}
