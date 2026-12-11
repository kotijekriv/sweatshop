import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  getFactoryRoot,
  loadConfigSync,
  CACHE_DIRS,
  loadState,
  saveState,
  scanSingleProject,
} from "./scanner.mjs";

const execFileAsync = promisify(execFile);

export function resolveSafeProjectPath(relPath) {
  if (!relPath || typeof relPath !== "string") {
    throw new Error("Missing project path");
  }
  const root = getFactoryRoot();
  const cleaned = relPath.replace(/^\/+/, "");
  const resolved = path.resolve(root, cleaned);
  const relative = path.relative(root, resolved);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Path escapes FACTORY_ROOT");
  }
  if (!fs.existsSync(resolved)) {
    throw new Error(`Project folder not found: ${relative}`);
  }
  return { absPath: resolved, relPath: relative };
}

function pushHistory(state, entry) {
  state.history = [
    { at: new Date().toISOString(), ...entry },
    ...(state.history || []),
  ].slice(0, 100);
}

function shellSingleQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

export async function updateProjectMetadata(relPath, patch) {
  const { relPath: safeRel } = resolveSafeProjectPath(relPath);
  const state = await loadState();
  const prev = state.projects[safeRel] || {};

  const next = { ...prev };
  if (typeof patch.lifecycle === "string") {
    const allowed = new Set(["", "active", "maintained", "paused", "archive"]);
    if (allowed.has(patch.lifecycle)) next.lifecycle = patch.lifecycle;
  }
  if (Array.isArray(patch.hosting)) {
    next.hosting = patch.hosting
      .map((h) => String(h).trim())
      .filter(Boolean)
      .slice(0, 12);
  }
  if (typeof patch.liveUrl === "string") {
    next.liveUrl = patch.liveUrl.trim().slice(0, 300);
  }
  if (typeof patch.notes === "string") {
    next.notes = patch.notes.slice(0, 2000);
  }
  if (typeof patch.pinned === "boolean") {
    next.pinned = patch.pinned;
  }

  state.projects[safeRel] = next;
  await saveState(state);
  const updated = await scanSingleProject(safeRel, state);
  return { project: updated, state };
}

export async function pingProjectRemote(relPath) {
  const { absPath, relPath: safeRel } = resolveSafeProjectPath(relPath);
  if (!fs.existsSync(path.join(absPath, ".git"))) {
    throw new Error("Not a Git repository");
  }

  const state = await loadState();
  let pingResult = { at: new Date().toISOString(), ok: true, message: "Up to date" };

  try {
    const { stdout, stderr } = await execFileAsync(
      "git",
      ["-C", absPath, "fetch", "--all", "--prune"],
      {
        timeout: 15000,
        env: {
          ...process.env,
          GIT_TERMINAL_PROMPT: "0",
          GIT_SSH_COMMAND: "ssh -o BatchMode=yes -o ConnectTimeout=8",
        },
      }
    );
    const msg = (stderr || stdout || "Fetched cleanly").trim().slice(0, 240);
    pingResult = { at: new Date().toISOString(), ok: true, message: msg || "Fetched cleanly" };
  } catch (err) {
    const msg = (err.stderr || err.message || "Fetch failed").trim().slice(0, 240);
    pingResult = { at: new Date().toISOString(), ok: false, message: msg };
  }

  state.projects[safeRel] = {
    ...(state.projects[safeRel] || {}),
    lastPing: pingResult,
  };
  state.stats.pingsRun = (state.stats.pingsRun || 0) + 1;
  await saveState(state);

  const project = await scanSingleProject(safeRel, state);
  return { ping: pingResult, project };
}

const MAC_TERMINALS = {
  terminal: "Terminal",
  iterm: "iTerm",
  warp: "Warp",
  ghostty: "Ghostty",
  wezterm: "WezTerm",
  kitty: "kitty",
};

const MAC_AI_GUI_APPS = {
  antigravity: { app: "Antigravity", cli: "agy" },
  cursor: { app: "Cursor", cli: "cursor" },
  vscode: { app: "Visual Studio Code", cli: "code" },
  windsurf: { app: "Windsurf", cli: "windsurf" },
  zed: { app: "Zed", cli: "zed" },
};

const AI_CLI_COMMANDS = {
  "claude-cli": "claude",
  "codex-cli": "codex",
  "gemini-cli": "gemini",
  "aider-cli": "aider",
};

async function openTerminalWithCommand(absPath, command, cfg) {
  const termChoice = cfg.preferredTerminal || "terminal";
  const termApp =
    termChoice === "custom" && cfg.customTerminalApp
      ? cfg.customTerminalApp.trim()
      : MAC_TERMINALS[termChoice] || "Terminal";

  if (process.platform === "darwin") {
    if (!command) {
      await execFileAsync("open", ["-a", termApp, absPath]);
      return { ok: true, launched: termApp };
    }

    const fullCmd = `cd ${shellSingleQuote(absPath)} && ${command}`;
    if (termChoice === "iterm") {
      await execFileAsync("osascript", [
        "-e",
        "on run argv",
        "-e",
        'tell application "iTerm"',
        "-e",
        "  activate",
        "-e",
        "  set newWin to (create window with default profile)",
        "-e",
        "  tell current session of newWin to write text (item 1 of argv)",
        "-e",
        "end tell",
        "-e",
        "end run",
        "--",
        fullCmd,
      ]);
      return { ok: true, launched: `iTerm (${command})` };
    }

    // Default macOS Terminal AppleScript (works reliably across all macOS installs)
    await execFileAsync("osascript", [
      "-e",
      "on run argv",
      "-e",
      'tell application "Terminal"',
      "-e",
      "  activate",
      "-e",
      "  do script (item 1 of argv)",
      "-e",
      "end tell",
      "-e",
      "end run",
      "--",
      fullCmd,
    ]);
    return { ok: true, launched: `Terminal (${command})` };
  }

  if (process.platform === "linux") {
    const cmd = command
      ? `cd ${shellSingleQuote(absPath)} && ${command}; exec $SHELL`
      : `cd ${shellSingleQuote(absPath)}; exec $SHELL`;
    for (const [bin, args] of [
      ["gnome-terminal", ["--", "bash", "-lc", cmd]],
      ["konsole", ["-e", "bash", "-lc", cmd]],
      ["x-terminal-emulator", ["-e", "bash", "-lc", cmd]],
    ]) {
      try {
        await execFileAsync(bin, args);
        return { ok: true, launched: bin };
      } catch {
        // try next terminal
      }
    }
    throw new Error("No supported Linux terminal found");
  }

  // Windows fallback
  await execFileAsync("cmd", ["/c", "start", "", "cmd", "/k", `cd /d "${absPath}"${command ? ` && ${command}` : ""}`]);
  return { ok: true, launched: "cmd" };
}

async function openGuiApp(absPath, appName, cliFallback) {
  if (process.platform === "darwin") {
    try {
      await execFileAsync("open", ["-a", appName, absPath]);
      return { ok: true, launched: appName };
    } catch (err) {
      if (cliFallback) {
        await execFileAsync(cliFallback, [absPath]);
        return { ok: true, launched: cliFallback };
      }
      throw new Error(`Could not open "${appName}": ${err.message}`);
    }
  }

  if (cliFallback) {
    await execFileAsync(cliFallback, [absPath]);
    return { ok: true, launched: cliFallback };
  }
  throw new Error(`Opening GUI app "${appName}" requires its CLI binary on ${process.platform}`);
}

export async function openProjectExternal(relPath, target) {
  const { absPath } = resolveSafeProjectPath(relPath);
  const cfg = loadConfigSync();

  if (target === "finder" || target === "files") {
    if (process.platform === "darwin") {
      await execFileAsync("open", [absPath]);
    } else if (process.platform === "linux") {
      await execFileAsync("xdg-open", [absPath]);
    } else {
      await execFileAsync("explorer", [absPath]);
    }
    return { ok: true, target: "finder", launched: "File Manager" };
  }

  if (target === "terminal") {
    return openTerminalWithCommand(absPath, null, cfg);
  }

  if (target === "ai") {
    const choice = cfg.preferredAIApp || "cursor";
    if (choice === "custom-app") {
      if (!cfg.customAIApp?.trim()) {
        throw new Error("Set a Custom AI App name in Factory Settings first");
      }
      return openGuiApp(absPath, cfg.customAIApp.trim(), null);
    }
    if (choice === "custom-cli") {
      if (!cfg.customAICli?.trim()) {
        throw new Error("Set a Custom AI CLI command in Factory Settings first");
      }
      return openTerminalWithCommand(absPath, cfg.customAICli.trim(), cfg);
    }
    if (AI_CLI_COMMANDS[choice]) {
      return openTerminalWithCommand(absPath, AI_CLI_COMMANDS[choice], cfg);
    }
    if (MAC_AI_GUI_APPS[choice]) {
      const { app, cli } = MAC_AI_GUI_APPS[choice];
      return openGuiApp(absPath, app, cli);
    }
    throw new Error(`Unknown preferred AI app: ${choice}`);
  }

  // Direct quick targets
  if (MAC_AI_GUI_APPS[target]) {
    const { app, cli } = MAC_AI_GUI_APPS[target];
    return openGuiApp(absPath, app, cli);
  }
  if (AI_CLI_COMMANDS[target]) {
    return openTerminalWithCommand(absPath, AI_CLI_COMMANDS[target], cfg);
  }

  throw new Error(`Unknown open target: ${target}`);
}

export async function purgeProjectCaches(relPath) {
  const { absPath, relPath: safeRel } = resolveSafeProjectPath(relPath);
  const before = await scanSingleProject(safeRel);
  if (!before) throw new Error("Project not found");

  const removed = [];
  let freedBytes = 0;

  for (const cache of before.caches) {
    if (!CACHE_DIRS.includes(cache.path)) continue;
    const targetDir = path.resolve(absPath, cache.path);
    const checkRel = path.relative(absPath, targetDir);
    if (!checkRel || checkRel.startsWith("..") || path.isAbsolute(checkRel)) continue;

    try {
      const stat = await fsp.lstat(targetDir);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        await fsp.rm(targetDir, { recursive: true, force: true });
        removed.push(cache.path);
        freedBytes += cache.bytes;
      }
    } catch {
      // skip if failed
    }
  }

  const state = await loadState();
  if (removed.length > 0) {
    state.stats.reclaimedBytes = (state.stats.reclaimedBytes || 0) + freedBytes;
    state.stats.cachesPurgedCount = (state.stats.cachesPurgedCount || 0) + 1;
    pushHistory(state, {
      action: "purge-caches",
      relPath: safeRel,
      freedBytes,
      removed,
    });
    await saveState(state);
  }

  const after = await scanSingleProject(safeRel, state);
  return { removed, freedBytes, project: after, stats: state.stats };
}

async function moveFolderToTrash(absPath) {
  if (process.platform === "darwin") {
    try {
      await execFileAsync(
        "osascript",
        [
          "-e",
          "on run argv",
          "-e",
          'tell application "Finder" to delete POSIX file (item 1 of argv)',
          "-e",
          "end run",
          "--",
          absPath,
        ],
        { timeout: 15000 }
      );
      if (!fs.existsSync(absPath)) {
        return { method: "finder-trash" };
      }
    } catch {
      // Fall through to ~/.Trash move
    }
    const trashDir = path.join(os.homedir(), ".Trash");
    await fsp.mkdir(trashDir, { recursive: true });
    const base = path.basename(absPath);
    let dest = path.join(trashDir, base);
    if (fs.existsSync(dest)) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      dest = path.join(trashDir, `${base}-${stamp}`);
    }
    await fsp.rename(absPath, dest);
    return { method: "home-trash", dest };
  }

  if (process.platform === "linux") {
    try {
      await execFileAsync("gio", ["trash", absPath], { timeout: 15000 });
      return { method: "gio-trash" };
    } catch {
      const trashDir = path.join(os.homedir(), ".local", "share", "Trash", "files");
      await fsp.mkdir(trashDir, { recursive: true });
      const base = path.basename(absPath);
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const dest = path.join(trashDir, `${base}-${stamp}`);
      await fsp.rename(absPath, dest);
      return { method: "xdg-trash", dest };
    }
  }

  throw new Error("Reversible Trash move is currently supported on macOS and Linux");
}

export async function trashProject(relPath, { forceOverride = false } = {}) {
  const { absPath, relPath: safeRel } = resolveSafeProjectPath(relPath);
  const current = await scanSingleProject(safeRel);
  if (!current) throw new Error("Project not found");

  if (current.safety !== "safe" && !forceOverride) {
    const err = new Error(
      `Safety interlock engaged: ${current.safetyReasons.join("; ")}`
    );
    err.statusCode = 409;
    err.reasons = current.safetyReasons;
    throw err;
  }

  const trashRes = await moveFolderToTrash(absPath);

  const state = await loadState();
  state.stats.reclaimedBytes =
    (state.stats.reclaimedBytes || 0) + (current.diskBytes || 0);
  state.stats.trashedCount = (state.stats.trashedCount || 0) + 1;
  pushHistory(state, {
    action: "trash",
    relPath: safeRel,
    freedBytes: current.diskBytes || 0,
    forced: Boolean(forceOverride),
    remote: current.primaryRemote?.webUrl || null,
  });
  await saveState(state);

  return {
    ok: true,
    relPath: safeRel,
    freedBytes: current.diskBytes || 0,
    trashMethod: trashRes.method,
    stats: state.stats,
  };
}
