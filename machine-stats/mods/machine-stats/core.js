// machine-stats: what to run and how to read it. Pure: no herdr, no gpui, so node can
// test it (`node --test` or a quick import) against real command output.

// One `sh -c` per refresh. Sections start with a line `@@<name>`.
// macOS: `/` is the sealed system snapshot (a few %); the data lives on /System/Volumes/Data.
export const SCRIPT = {
  // LC_ALL=C: sysctl prints "1,30" and "13263,50M" under a decimal-comma locale.
  macos: [
    "export LC_ALL=C",
    "echo @@sysctl; sysctl vm.loadavg hw.ncpu hw.memsize kern.memorystatus_level kern.memorystatus_vm_pressure_level vm.swapusage 2>/dev/null",
    "echo @@vm_stat; vm_stat",
    "echo @@df; df -kP /System/Volumes/Data 2>/dev/null || df -kP /",
  ].join("; "),
  linux: [
    "export LC_ALL=C",
    "echo @@loadavg; cat /proc/loadavg",
    "echo @@ncpu; getconf _NPROCESSORS_ONLN 2>/dev/null || nproc",
    "echo @@meminfo; cat /proc/meminfo",
    "echo @@df; df -kP /",
  ].join("; "),
};

// Warn (and high) thresholds. Load is per CPU: 1 means every core busy. mem's applies to
// used memory (Linux, or macOS without the pressure sysctls); macOS pressure has its own
// levels (PRESSURE).
export const LIMITS = { load: [1, 2], mem: [85, Infinity], disk: [90, Infinity] };

// kern.memorystatus_vm_pressure_level: the kernel's own state, the one Activity Monitor's
// Memory Pressure graph colors green / yellow / red.
export const PRESSURE = { 1: { word: "normal", level: "ok" }, 2: { word: "warning", level: "warn" }, 4: { word: "critical", level: "high" } };

export const level = (value, [warn, high]) => (value >= high ? "high" : value >= warn ? "warn" : "ok");

export function sections(text) {
  const out = {};
  let name = "head";
  for (const line of String(text ?? "").split("\n")) {
    const m = /^@@(\w+)\s*$/.exec(line);
    if (m) {
      name = m[1];
      out[name] = [];
    } else (out[name] ??= []).push(line);
  }
  return out;
}

const num = (s) => {
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

// `df -kP <path>`: the last line is "<fs> <1024-blocks> <used> <available> <capacity> <mount>".
// Used is counted as total - available: on APFS the volume's own "used" leaves out the other
// volumes in its container, so used + free wouldn't add up to the size; this way it matches
// Finder (and on Linux counts root's reserved blocks as used).
export function parseDf(lines) {
  const rows = (lines ?? []).map((l) => l.trim()).filter(Boolean);
  const last = rows[rows.length - 1];
  if (!last || /^Filesystem/.test(last)) return null;
  const m = /^\S+(?:\s+\S+)*?\s+(\d+)\s+(\d+)\s+(-?\d+)\s+\d+%\s+(\/.*)$/.exec(last);
  if (!m) return null;
  const total = Number(m[1]) * 1024, free = Math.max(0, Number(m[3])) * 1024; // GNU df: negative Available when over-full
  if (!total) return null;
  return { total, free, used: total - free, mount: m[4], pct: ((total - free) / total) * 100 };
}

// macOS memory as Activity Monitor counts "Memory Used": app memory (anonymous pages
// minus purgeable) + wired + compressed, over hw.memsize. Page size from vm_stat's header.
export function parseVmStat(lines, memsize) {
  const pages = {};
  let page = null;
  for (const line of lines ?? []) {
    const head = /page size of (\d+) bytes/.exec(line);
    if (head) page = Number(head[1]);
    const m = /^"?([^":]+)"?:\s+(\d+)\.?\s*$/.exec(line.trim());
    if (m) pages[m[1].trim()] = Number(m[2]);
  }
  const need = ["Anonymous pages", "Pages purgeable", "Pages wired down", "Pages occupied by compressor"];
  if (!page || !memsize || need.some((k) => pages[k] == null)) return null;
  const app = Math.max(0, pages["Anonymous pages"] - pages["Pages purgeable"]);
  const used = (app + pages["Pages wired down"] + pages["Pages occupied by compressor"]) * page;
  return { used, total: memsize, pct: Math.min(100, (used / memsize) * 100) };
}

// Linux: MemTotal - MemAvailable (what `free` calls used, near enough).
export function parseMeminfo(lines) {
  const kb = {};
  for (const line of lines ?? []) {
    const m = /^(\w+):\s+(\d+)\s*kB/.exec(line);
    if (m) kb[m[1]] = Number(m[2]) * 1024;
  }
  if (!kb.MemTotal || kb.MemAvailable == null) return null;
  const used = kb.MemTotal - kb.MemAvailable;
  return { used, total: kb.MemTotal, pct: (used / kb.MemTotal) * 100 };
}

// macOS memory pressure: kern.memorystatus_level is the % of memory the kernel counts as
// free (88 means 12% pressure); the state comes from kern.memorystatus_vm_pressure_level.
// Both needed, else null (the bar falls back to used memory).
export function parsePressure(kv) {
  const free = num(kv["kern.memorystatus_level"]), state = PRESSURE[num(kv["kern.memorystatus_vm_pressure_level"])];
  if (free === null || free < 0 || free > 100 || !state) return null;
  return { pct: 100 - free, word: state.word, level: state.level };
}

// vm.swapusage: "total = 9216.00M  used = 7660.75M  free = 1555.25M  (encrypted)" -> bytes used.
export function parseSwap(text) {
  const m = /used\s*=\s*([\d.]+)([KMGT])?/.exec(text ?? "");
  if (!m) return null;
  return Number(m[1]) * 1024 ** ({ K: 1, M: 2, G: 3, T: 4 }[m[2]] ?? 0);
}

function parseMac(s) {
  const kv = {};
  for (const line of s.sysctl ?? []) {
    const m = /^([\w.]+):\s*(.*)$/.exec(line.trim());
    if (m) kv[m[1]] = m[2];
  }
  const avg = (kv["vm.loadavg"] ?? "").replace(/[{}]/g, " ").trim().split(/\s+/).map(num);
  return {
    load: avg.length >= 3 && avg.every((n) => n !== null) ? avg.slice(0, 3) : null,
    cpus: num(kv["hw.ncpu"]),
    mem: parseVmStat(s.vm_stat, num(kv["hw.memsize"])),
    pressure: parsePressure(kv),
    swap: parseSwap(kv["vm.swapusage"]),
    disk: parseDf(s.df),
  };
}

function parseLinux(s) {
  const avg = (s.loadavg?.[0] ?? "").trim().split(/\s+/).slice(0, 3).map(num);
  return {
    load: avg.length === 3 && avg.every((n) => n !== null) ? avg : null,
    cpus: num((s.ncpu?.[0] ?? "").trim()),
    mem: parseMeminfo(s.meminfo),
    disk: parseDf(s.df),
  };
}

// Script output -> { load: [1, 5, 15] | null, cpus, mem: {used, total, pct} | null,
// pressure: {pct, word, level} | null and swap: bytes | null (macOS),
// disk: {used, total, free, mount, pct} | null }, or null when nothing could be read.
export function parse(platform, stdout) {
  const s = sections(stdout);
  const r = platform === "macos" ? parseMac(s) : platform === "linux" ? parseLinux(s) : null;
  if (!r || (!r.load && !r.mem && !r.pressure && !r.disk)) return null;
  if (!(r.cpus > 0)) r.cpus = null;
  return r;
}

const GiB = 1024 ** 3, GB = 1e9;
// Memory in binary GB (a "48 GB" Mac shows 48), disk in decimal GB as Finder and the
// drive's label count; TB from 1000 GB.
export const memGB = (b) => `${(b / GiB).toFixed(b / GiB < 10 ? 1 : 0)} GB`;
export function diskGB(b) {
  if (b >= 1000 * GB) return `${(b / (1000 * GB)).toFixed(2)} TB`;
  return `${(b / GB).toFixed(b / GB < 10 ? 1 : 0)} GB`;
}
const loadText = (n) => n.toFixed(2);
const loadShort = (n) => n.toFixed(n >= 10 ? 0 : 1);
const pctText = (p) => `${Math.round(p)}%`;
const fillOf = (pct) => Math.min(Math.max(pct / 100, 0), 1);

// Stats -> what the item shows: three metrics { key, label, text, fill (0..1), level }
// and the tooltip. Missing values show "—" (dim, empty bar). mem is memory pressure where
// the system reports it (macOS), else used memory.
export function view(r) {
  if (!r) return null;
  const metrics = [];
  const ratio = r.load && r.cpus ? r.load[0] / r.cpus : null;
  metrics.push(r.load
    ? { key: "load", label: "load", text: loadShort(r.load[0]), fill: ratio === null ? 0 : Math.min(ratio, 1), level: ratio === null ? "ok" : level(ratio, LIMITS.load) }
    : { key: "load", label: "load", text: "—", fill: 0, level: "none" });
  const p = r.pressure;
  for (const [key, v] of [["mem", r.mem], ["disk", r.disk]]) {
    if (key === "mem" && p) metrics.push({ key, label: key, text: pctText(p.pct), fill: fillOf(p.pct), level: p.level });
    else metrics.push(v
      ? { key, label: key, text: pctText(v.pct), fill: fillOf(v.pct), level: level(v.pct, LIMITS[key]) }
      : { key, label: key, text: "—", fill: 0, level: "none" });
  }
  const tip = [];
  if (r.load) {
    const cpus = r.cpus ? ` on ${r.cpus} CPUs` : "";
    tip.push(`Load ${r.load.map(loadText).join(" / ")} (1 / 5 / 15 min)${cpus}`);
  }
  if (p) tip.push(`Memory pressure ${pctText(p.pct)} (${p.word})`);
  const swap = r.swap != null ? `swap ${memGB(r.swap)} used` : null;
  if (r.mem) tip.push(`Memory ${memGB(r.mem.used)} used of ${memGB(r.mem.total)} (${pctText(r.mem.pct)})${swap ? `, ${swap}` : ""}`);
  else if (swap) tip.push(`Memory: ${swap}`);
  if (r.disk) tip.push(`Disk ${diskGB(r.disk.used)} used of ${diskGB(r.disk.total)}, ${diskGB(r.disk.free)} free (${pctText(r.disk.pct)}) on ${r.disk.mount}`);
  return { metrics, tip: tip.join("\n") };
}
