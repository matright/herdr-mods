# herdr-mods

Mods for [Herdr](https://herdr.dev), one folder each. Each folder is laid out
like a Herdr home (`mods/<name>/`) and has a `RECIPE.md` (the brief to build it
from scratch) and a `preview.png`.

| Mod | What it does |
|---|---|
| [files-open-with](files-open-with/) | The Files panel plus a right-click menu: open with the default app, reveal in Finder / Explorer, copy path. |
| [confirm-close](confirm-close/) | Cmd-W and Cmd-Q ask before closing the tab or quitting; press again to confirm. |
| [claude-resume](claude-resume/) | After a reboot, each terminal resumes the Claude Code session it ran; an item in the sidebar (or status bar) shows what is synced or waiting. |
| [command-done](command-done/) | A Herdr toast and the "done" sound when a long shell command (zsh) finishes in a terminal you aren't looking at, as Herdr does for agents; a sidebar item and the Dock badge keep it until you look. |
| [machine-stats](machine-stats/) | This computer's load, memory and disk use in the status bar, each with a small bar; hover for the detail, click for Activity Monitor. |
| [local-runtimes](local-runtimes/) | Running Docker containers and loaded Ollama models in the status bar, each as its logo and a count; hover for the containers and models. |
| [jira](jira/) | A Jira panel next to Files and Changes: the project's active sprint, your tickets, the ones you watch and a search; open one for its fields, description and comments, and watch or unwatch it. Keys toggle each side panel, and an optional Browser panel holds [herdr-browser](https://github.com/noxire-dev/herdr-browser). |

To add one, ask the agent in Herdr to install it from this repo, or follow the
mod's own README.

Licensed under Apache-2.0, see [LICENSE](LICENSE).
