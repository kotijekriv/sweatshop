# Project Factory

An interactive **isometric pixel-art factory** for visualizing, organizing, and safely cleaning up local developer projects.

Zero external npm dependencies. Runs locally on Node.js 20+ and automatically discovers your project folders, Git remotes, disk bloat, and safe-to-offload repos.

---

## Quick Setup with Your AI Assistant

Want your AI coding agent (Antigravity, Claude Code, Cursor, Codex, Gemini CLI, etc.) to set this up for your personal or work computer? Copy and paste this prompt:

```text
Set up Project Factory on this computer so I can visualize and manage all my local projects as an isometric pixel-art factory:
1. Clone this repository into a convenient local folder (e.g. ~/Tools/project-factory).
2. Inspect my home directory to find where my code/projects live (such as ~/Projects, ~/Documents, ~/Code, ~/dev, or ~/work) and check which terminal and AI coding apps/CLIs I have installed (e.g. Antigravity, Cursor, VS Code, Claude Code, Codex, Gemini CLI, iTerm, Warp, Ghostty).
3. Ask me quickly to confirm the root folder, any folders to ignore, and my preferred terminal + AI app.
4. Create a local factory.config.json in the project-factory directory with those preferences (it is gitignored).
5. Run `npm start` and give me the http://127.0.0.1:4173 link to open my factory floor.
```

---

## Manual Quick Start

Requires **Node.js 20+** (zero `npm install` needed).

```bash
git clone <this-repo-url> project-factory
cd project-factory
FACTORY_ROOT=~/Projects npm start
```

Then open [http://127.0.0.1:4173](http://127.0.0.1:4173) — or click **⚙ SETUP** inside the app to configure your root folder, ignored folders, preferred Terminal, and preferred AI app.

---

## Features

- **Auto-Discovered Isometric Pixel Factory**:
  - Top-level directories containing Git repos automatically become color-coded **Factory Wings**; non-Git/archive folders group neatly into **Storage Yard** (multi-folder archives become Mega-Warehouses).
  - Animated conveyor belts link your wings to **Cloud Loading Docks** discovered from your Git remote orgs (GitHub, GitLab, Bitbucket, custom SSH aliases).
  - Stack-specific pixel-art machines (Flutter, Next.js, Node, Rust, Python, iOS, Docker, .NET, Go, generic Git workshops, and storage sheds).
- **At-a-Glance Visual Status**:
  - **Active & Synced**: Spinning gears, steam puffs, patrolling factory bot.
  - **Ready to Ship (Safe to Offload)**: Clean working tree, all branches tracked & pushed, idle — wrapped in a green shipping crate showing exact disk space you can safely reclaim.
  - **At Risk**: Flashing siren beacon + overflowing hopper for uncommitted files, unpushed commits, stashes, or branches with no remote upstream.
  - **Local Only**: Floating crimson padlock for repos without a remote or non-Git folders.
  - **Duplicate Clones**: Purple `x2` badge whenever multiple folders point to the same remote.
- **Customizable AI & Terminal Launcher**:
  - Open any project directly in your preferred **Terminal** (`Terminal`, `iTerm2`, `Warp`, `Ghostty`, `WezTerm`, `Kitty`, or custom) or **AI / Coding App** (`Antigravity`, `Cursor`, `VS Code`, `Windsurf`, `Zed`, `Claude Code CLI`, `Codex CLI`, `Gemini CLI`, `Aider CLI`, or custom GUI/CLI).
  - One-click **📋 AI PROMPT** in the inspector copies a tailored status & cleanup prompt for that exact project to paste into any AI chat.
- **Real Local Actions (with Safety Interlock)**:
  - **Move to Trash** (reversible macOS Finder / Linux Trash, never `rm -rf`). Automatically locked if a project has uncommitted changes, unpushed commits/branches, stashes, or no remote — requires explicit override toggle + confirm.
  - **Purge Build Caches Only** (`node_modules`, `.next`, `build`, `.dart_tool`, `target`, `.venv`, etc.) to reclaim gigabytes while keeping source code untouched.
  - **Ping Remotes (`git fetch --all --prune`)** per-project or across the whole factory to verify live remote sync.
- **Hosting & Lifecycle Registry**: Attach hosting tags (`Vercel`, `Hetzner`, `Docker`, `App Store`, `Cloudflare`, etc.), live URLs, lifecycle overrides, and notes saved locally in `data/factory-state.json` (gitignored).
- **Offload Triage Conveyor & Badges**: Step through safe-to-offload projects largest-first, track reclaimed space, and unlock factory badges.

---

## Per-Machine Configuration (`factory.config.json`)

Copy [factory.config.example.json](factory.config.example.json) to `factory.config.json` (or edit via **⚙ SETUP** in the UI). Both `factory.config.json` and `data/` are `.gitignore`d so personal paths, notes, and machine preferences never leak into Git.

```json
{
  "root": "~/Projects",
  "port": 4173,
  "ignoreDirs": ["Downloads", "Zoom"],
  "storageDirs": [],
  "wingAliases": {},
  "preferredTerminal": "terminal",
  "preferredAIApp": "cursor",
  "customTerminalApp": "",
  "customAIApp": "",
  "customAICli": ""
}
```

Environment variable overrides:
- `FACTORY_ROOT` — overrides `root`
- `PORT` — overrides `port` (default: `4173`)
- `HOST` — bind host (default: `127.0.0.1`)

---

## Privacy & Security

- Runs strictly on `127.0.0.1` (localhost only).
- Every file action validates path containment strictly inside `FACTORY_ROOT`.
- All machine-specific config (`factory.config.json`) and local state (`data/factory-state.json`) are excluded via `.gitignore`.

## License

MIT — see [LICENSE](LICENSE).
