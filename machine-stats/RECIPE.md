# This computer's load, memory and disk in the status bar

Build a mod that shows this computer's load, memory and disk use as a
compact item in a Herdr status row, styled like the usage-limits bars, with
the detail in a tooltip and Activity Monitor on click.

![The status row (Herdr 0.1.21, my-main layout)](preview.png)

**Reading (one process per refresh):**

- `cx.timer.every(5000)` plus one read at `init`; never under `checking()`.
  Skip a tick while another read runs or `window()?.visible` is false;
  `render` starts a read when the window is visible and the last one ended
  over 7.5 s ago (so it catches up as soon as the window shows again).
  `window()` is null during `herdr-app check`.
- One `exec("sh", ["-c", script], { timeout: 4000 })`, local only (no `on`):
  the script starts with `export LC_ALL=C` (under a decimal-comma locale
  sysctl prints `1,30` and `13263,50M`) and prints sections, each after a
  line `@@<name>`:
  - macOS: `sysctl vm.loadavg hw.ncpu hw.memsize kern.memorystatus_level
    kern.memorystatus_vm_pressure_level vm.swapusage 2>/dev/null` (named
    lines, `-n` off; an unknown oid only drops its own line),
    `vm_stat`, `df -kP /System/Volumes/Data 2>/dev/null || df -kP /`.
    `/` on APFS is the sealed system snapshot (~5%); the data is on
    `/System/Volumes/Data`. There is no `vm.page_pagesize` oid: take the page
    size from vm_stat's header ("page size of 16384 bytes").
  - Linux: `/proc/loadavg`, `getconf _NPROCESSORS_ONLN || nproc`,
    `/proc/meminfo`, `df -kP /`.
  - Windows (or no window): no script, nothing shown.
- Exec rejected or nothing parsed: show the empty strip until the next good
  read. `cx.notify()` only when what is shown changed (every redraw of a mod
  redraws the window).

**Values (pure `core.js`, testable with node):**

- Load: the three averages and the CPU count. Level per CPU (`load1 / cpus`):
  warn ≥ 1, high ≥ 2. Bar fill `min(load1 / cpus, 1)`. Text one decimal
  (`2.9`), none from 10 (`12`).
- Memory, macOS: pressure. `kern.memorystatus_level` is the % the kernel
  counts as free: number and fill = `100 − level` (88 → 12%). The level
  comes from `kern.memorystatus_vm_pressure_level`, not a threshold:
  1 normal (ok), 2 warning (warn), 4 critical (high). Either sysctl missing,
  out of range or another state: fall back to memory used, as Activity
  Monitor's "Memory Used": (Anonymous pages − Pages purgeable) + Pages wired
  down + Pages occupied by compressor, times the page size, over
  `hw.memsize`, warn ≥ 85%. Swap used from `vm.swapusage` (`used =
  7660.75M`; K/M/G/T are binary). Linux: `MemTotal − MemAvailable` over
  `MemTotal`, warn ≥ 85%.
- Disk: the last `df -kP` line (Available may be negative on an over-full
  GNU filesystem: accept `-` and clamp free at 0); mount = everything after the capacity
  column (may hold spaces), filesystem name may hold spaces too. Used =
  size − available (on APFS the volume's own "used" leaves out the other
  volumes of its container, so used + free would not add up; this matches
  Finder). Warn ≥ 90%.
- Any value unreadable: that metric shows "—" (dim, empty bar); all three
  unreadable: nothing.
- Tooltip lines: `Load 1.96 / 2.04 / 2.04 (1 / 5 / 15 min) on 15 CPUs`,
  `Memory pressure 12% (normal)` (macOS),
  `Memory 39 GB used of 48 GB (81%), swap 7.5 GB used` (swap: macOS),
  `Disk 405 GB used of 995 GB, 589 GB free (41%) on /System/Volumes/Data`,
  then on macOS `Click for Activity Monitor`. Memory in binary GB (a 48 GB
  Mac reads 48), disk in decimal GB (Finder's, the drive's label), TB from
  1000 GB; one decimal under 10.

**What you see:**

- `mod.json`: `{"place": "none", "title": "Machine stats"}`. A block of
  px 336 in the 28 px `status-row` (`"resizable": false`), after
  claude-resume (`{ "align": "left" }`) and before usage-limits (weight 1,
  min 130), props `{ "border": false }` like usage-limits'.
- Strip: `h_flex` `size_full().px(6)`, left-aligned, `bg(t.chrome)`,
  `text_size(11.8)`, `text_color(t.muted)`, `overflow_hidden`;
  `border_t(1)` `border_color(t.border)` unless props `border` is false.
- Item: 20 px tall, 8 px padding, 5 px rounded, the tooltip; on macOS also
  `cursor_pointer`, `hover` `bg(t.hover)` and the click. Inside, as
  claude-resume's status item: a 13 px glyph, 6 px gap, then the metrics
  10 px apart.
- Glyph: `svg("mods/machine-stats/cpu.svg")`, an original chip (16×16
  viewBox, `stroke="currentColor"`, 1.3 stroke, round caps: a 9 px body with
  1.5 rounding, a 3.5 px die, two pins per side) that `svg()` tints with
  `text_color`. Its color is the worst metric level's (high > warn > ok;
  unreadable counts as ok): muted, yellow or red.
- Each metric as usage-limits' bar.js segment: `h_flex().gap(5)`: the label
  (`load`, `mem`, `disk`; 10.5 px, `dim`), the bar, the number (no wrap).
- Bar: usage-limits' `usageBar` without the tick, copied (a mod can't
  import another's files): `div().relative().w(30).h(4).rounded(2)
  .bg(t.border)` with an absolute fill `w(round(30 × fill))` in the level
  color.
- Level colors (number and fill): ok `muted`; warn `ansi3`; high `ansi1`
  (usage-limits' warn and hot colors; `blocked` if missing); unreadable
  `dim`.
- Click (macOS): `exec("open", ["-a", "Activity Monitor"])`.
- Width: at 100% zoom the item ends about 321 px into the block with
  two-digit percentages; 336 leaves room for `100%`. The numbers change
  width as they change; nothing is padded to a fixed width.

**Watch out:**

- `herdr-app check` renders only the empty strip (no window, no exec).
  Check the item in the app: `herdr-app shot` shows the status row.
- Timers keep running while the window is hidden; the visible check is what
  keeps it from spawning a process every 5 s for nothing.
- Windows: not supported (no script); Linux: parsing tested with sample
  output only.

**Done when:**

- `herdr-app check` passes; `herdr-app status` shows no errors.
- The bar shows `load ▬ N.N   mem ▬ N%   disk ▬ N%` with values matching
  `sysctl vm.loadavg`, `100 − kern.memorystatus_level` (macOS) and Finder's
  free space.
- Lowering the thresholds in `LIMITS` turns the numbers and bars yellow /
  red (put them back).
- core.js run with node on this machine's real script output (and with the
  pressure sysctls set to normal / warning / critical, and removed: used
  memory again), plus sample
  Linux output, a df line with spaces in the mount point, and empty or
  garbage input (null, no crash).
