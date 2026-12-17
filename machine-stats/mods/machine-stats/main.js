// machine-stats: this computer's load, memory and disk use, in the status bar.
//
// Every 5 s, while the window is on screen, one `sh -c` prints sysctl / vm_stat / df
// (macOS) or /proc and df (Linux); core.js reads it, ui.js draws it. Click: Activity
// Monitor (macOS). Windows: nothing is shown (untested).

import { View } from "gpui-kit";
import { exec, theme, window, checking, props } from "herdr";
import { SCRIPT, parse, view } from "./core.js";
import { statusItem } from "./ui.js";

const EVERY_MS = 5000;

export default class MachineStats extends View {
  init(_props, cx) {
    this.data = null; // view()'s { metrics, tip }, or null
    this.sig = "";
    this.at = 0; // when the last read ended
    this.busy = false;
    if (checking()) return;
    cx.timer.every(EVERY_MS, (cx) => this.refresh(cx));
    this.refresh(cx);
  }

  // Skipped while the window isn't on screen (minimized, hidden, covered, another
  // Space): render() catches up as soon as it shows again.
  refresh(cx) {
    const w = window();
    const script = SCRIPT[w?.platform];
    if (this.busy || !script || !w.visible) return;
    this.busy = true;
    cx.spawn(async (cx) => {
      let data = null;
      try {
        const r = await exec("sh", ["-c", script], { timeout: 4000 });
        data = view(parse(w.platform, r.stdout));
      } catch (e) {
        console.log(`machine-stats: ${e?.message ?? e}`);
      } finally {
        this.busy = false;
        this.at = Date.now();
      }
      // Redraw only when what is shown changed.
      const sig = data ? JSON.stringify(data) : "";
      if (sig === this.sig) return;
      this.sig = sig;
      this.data = data;
      cx.notify();
    });
  }

  render(cx) {
    if (!checking() && window()?.visible && Date.now() - this.at > EVERY_MS * 1.5) this.refresh(cx);
    const mac = window()?.platform === "macos";
    return statusItem(this.data, theme(), {
      click: mac ? () => exec("open", ["-a", "Activity Monitor"]).catch((e) => console.log(`machine-stats: ${e?.message ?? e}`)) : null,
    }, { border: props()?.border });
  }
}
