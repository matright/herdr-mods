// local-runtimes: running Docker containers, loaded Ollama models and the ds4-server
// model, in the status bar.
//
// Every 10 s, while the window is on screen, one `sh -c` asks Docker, Ollama's /api/ps
// and ds4's /v1/models; core.js reads it, ui.js draws it: each runtime's logo and its
// count, the detail on hover. A runtime that isn't installed isn't shown. Windows: nothing is shown.

import { View } from "gpui-kit";
import { exec, theme, window, checking, props } from "herdr";
import { SCRIPT, parse, view } from "./core.js";
import { statusItem } from "./ui.js";

const EVERY_MS = 10000;

export default class LocalRuntimes extends View {
  init(_props, cx) {
    this.data = null; // view()'s { items }, or null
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
        const r = await exec("sh", ["-c", script], { timeout: 6000 });
        data = view(parse(w.platform, r.stdout), Date.now());
      } catch (e) {
        console.log(`local-runtimes: ${e?.message ?? e}`);
      } finally {
        this.busy = false;
        this.at = Date.now();
      }
      // Redraw only when what is shown (tooltips included) changed.
      const sig = data ? JSON.stringify(data) : "";
      if (sig === this.sig) return;
      this.sig = sig;
      this.data = data;
      cx.notify();
    });
  }

  render(cx) {
    if (!checking() && window()?.visible && Date.now() - this.at > EVERY_MS * 1.5) this.refresh(cx);
    return statusItem(this.data, theme(), { border: props()?.border });
  }
}
