# machine-stats

A status-bar item for Herdr with this computer's load, memory and disk use,
after a small chip glyph, each as a short label, a small bar and the number,
in the same style as the usage-limits bars:

```
load ▬▬ 2.9   mem ▬▬ 12%   disk ▬▬ 41%
```

![The status row: claude-resume, then machine-stats](preview.png)

Tested on macOS 26 with Herdr 0.1.21. Linux is written and its parsing tested
against sample `/proc` and `df` output, not run on a Linux desktop. Windows
shows nothing.

## What you see

- **load**: the 1-minute load average. The bar is load per CPU (full at one
  waiting task per core).
- **mem**: on macOS, memory pressure, as Activity Monitor's Memory Pressure
  graph: the share of memory the system can't easily free
  (`100 − kern.memorystatus_level`), colored by the system's own pressure
  state (normal, warning, critical), not by a percentage. A Mac with "81%"
  used is often at a calm 12% pressure: unused memory is wasted memory, and
  macOS fills it with cache. If the pressure sysctls can't be read, memory
  used as Activity Monitor counts "Memory Used" (app memory + wired +
  compressed, over the installed RAM). On Linux, used memory
  (`MemTotal − MemAvailable`).
- **disk**: how full the disk is: on macOS the data volume
  (`/System/Volumes/Data`; `/` is the read-only system snapshot and shows
  only a few %), elsewhere `/`. Used is counted as size − free, so it matches
  Finder (on APFS a volume's own "used" leaves out the other volumes sharing
  its space).
- Numbers and bars are muted while all is well, yellow (the theme's `ansi3`)
  from a warning level and red (`ansi1`) from a high one:

  | | warning | high |
  |---|---|---|
  | load | ≥ 1 per CPU | ≥ 2 per CPU |
  | mem (macOS pressure) | state "warning" | state "critical" |
  | mem (used: Linux, macOS fallback) | ≥ 85% | – |
  | disk | ≥ 90% | – |

- The chip glyph takes the worst color of the three, so trouble shows at a
  glance even with the numbers out of view.
- Hover it for the detail: load over 1 / 5 / 15 minutes and the CPU count;
  memory pressure and its state, memory used of total in GB and swap used
  (macOS); disk used of total and free in GB with the mount point.
- Click it to open Activity Monitor (macOS; elsewhere it does nothing).

It refreshes every 5 seconds with one `sh -c` (sysctl, vm_stat and df on
macOS; `/proc` and df on Linux), and skips the refresh while the Herdr
window isn't on screen (minimized, hidden, covered, another Space); it
catches up as soon as the window shows again.

Memory is in binary GB (a 48 GB Mac shows 48 GB), disk in decimal GB as
Finder and the drive's label count them.

## Install

Your Herdr home is `~/.config/herdr-app` unless `HERDR_APP_HOME` says
otherwise (`herdr-app --help` shows it).

1. Copy `mods/machine-stats/` (`main.js`, `ui.js`, `core.js`, `cpu.svg`, `mod.json`)
   into `<herdr home>/mods/`.
2. Check it:

   ```sh
   herdr-app check ~/.config/herdr-app/mods/machine-stats
   ```

3. Add a block to a status row of your own layout (a `layout.clone`, never
   a shipped one). It is left-aligned and about 336 px wide at Herdr's
   default zoom:

   ```json
   {
     "id": "machine-stats",
     "type": "block",
     "size": { "px": 336 },
     "content": { "mod": "machine-stats", "props": { "border": false } }
   }
   ```

   In a 28 px row (`"resizable": false`), for example after claude-resume's
   block with `{ "align": "left" }` and before usage-limits. Leave
   `"border": false` out for a hairline along the top, as Herdr's own status
   bar has.

## Revert

Remove the block from the layout and delete `mods/machine-stats/`.

## License

Apache License 2.0, see [LICENSE](../LICENSE).
