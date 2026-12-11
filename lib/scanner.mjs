import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const APP_DIR = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  ".."
);
export const CONFIG_FILE = path.join(APP_DIR, "factory.config.json");
export const DATA_DIR = path.join(APP_DIR, "data");
export const STATE_FILE = path.join(DATA_DIR, "factory-state.json");

export const DEFAULT_CONFIG = {
  root: path.join(os.homedir(), "Documents"),
  port: 4173,
  ignoreDirs: [],
  storageDirs: [],
  wingAliases: {},
  preferredTerminal: "terminal",
  preferredAIApp: "cursor",
  customTerminalApp: "",
  customAIApp: "",
  customAICli: "",
};

const WING_PALETTE = [
  { color: "#38bdf8", accent: "#0284c7", floor: "#142033", border: "#0284c7" },
  { color: "#a78bfa", accent: "#7c3aed", floor: "#1c1830", border: "#7c3aed" },
  { color: "#fb923c", accent: "#ea580c", floor: "#261b14", border: "#ea580c" },
  { color: "#34d399", accent: "#059669", floor: "#132620", border: "#059669" },
  { color: "#f472b6", accent: "#db2777", floor: "#281524", border: "#db2777" },
  { color: "#facc15", accent: "#ca8a04", floor: "#262212", border: "#ca8a04" },
  { color: "#22d3ee", accent: "#0891b2", floor: "#11242b", border: "#0891b2" },
];

const STORAGE_STYLE = {
  color: "#94a3b8",
  accent: "#475569",
  floor: "#1e222b",
  border: "#64748b",
};

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".venv",
  "venv",
  "dist",
  "build",
  ".next",
  "__pycache__",
  "target",
  ".turbo",
  ".cache",
  "Pods",
  ".dart_tool",
  ".gradle",
]);

export const CACHE_DIRS = [
  "node_modules",
  ".next",
  ".nuxt",
  ".turbo",
  "build",
  ".dart_tool",
  "target",
  ".venv",
  "venv",
  "dist",
  "Pods",
  "ios/Pods",
  "ios/build",
  "android/.gradle",
  "android/build",
  "android/app/build",
  "__pycache__",
];

export function expandHome(p) {
  if (!p || typeof p !== "string") return DEFAULT_CONFIG.root;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return path.resolve(p);
}

export function loadConfigSync() {
  let fileCfg = {};
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      fileCfg = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    }
  } catch {
    fileCfg = {};
  }
  const merged = {
    ...DEFAULT_CONFIG,
    ...fileCfg,
  };
  if (process.env.FACTORY_ROOT) {
    merged.root = process.env.FACTORY_ROOT;
  }
  if (process.env.PORT) {
    const p = parseInt(process.env.PORT, 10);
    if (Number.isFinite(p)) merged.port = p;
  }
  merged.root = expandHome(merged.root);
  merged.ignoreDirs = Array.isArray(merged.ignoreDirs) ? merged.ignoreDirs : [];
  merged.storageDirs = Array.isArray(merged.storageDirs) ? merged.storageDirs : [];
  merged.wingAliases =
    merged.wingAliases && typeof merged.wingAliases === "object"
      ? merged.wingAliases
      : {};
  return merged;
}

export async function saveConfig(patch) {
  const current = loadConfigSync();
  const next = {
    ...current,
    ...patch,
  };
  if (typeof next.root === "string" && next.root.trim()) {
    next.root = expandHome(next.root.trim());
  }
  await fsp.writeFile(CONFIG_FILE, JSON.stringify(next, null, 2) + "\n", "utf8");
  return loadConfigSync();
}

export function getFactoryRoot() {
  return loadConfigSync().root;
}

export async function loadState() {
  try {
    const raw = await fsp.readFile(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    return {
      projects: parsed.projects || {},
      stats: {
        reclaimedBytes: parsed.stats?.reclaimedBytes || 0,
        trashedCount: parsed.stats?.trashedCount || 0,
        cachesPurgedCount: parsed.stats?.cachesPurgedCount || 0,
        pingsRun: parsed.stats?.pingsRun || 0,
      },
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 100) : [],
    };
  } catch {
    return {
      projects: {},
      stats: {
        reclaimedBytes: 0,
        trashedCount: 0,
        cachesPurgedCount: 0,
        pingsRun: 0,
      },
      history: [],
    };
  }
}

export async function saveState(state) {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.writeFile(STATE_FILE, JSON.stringify(state, null, 2), "utf8");
}

async function runCmd(bin, args, opts = {}) {
  try {
    const { stdout } = await execFileAsync(bin, args, {
      timeout: opts.timeout ?? 8000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...(opts.env || {}) },
    });
    return { ok: true, stdout: stdout.trim() };
  } catch (err) {
    return {
      ok: false,
      stdout: (err.stdout || "").trim(),
      stderr: (err.stderr || err.message || "").trim(),
    };
  }
}

export function parseGitRemote(rawUrl) {
  if (!rawUrl) return null;
  let host = "";
  let sshAlias = null;
  let ownerRepo = "";

  // SSH style: git@github-work:org-name/repo-name.git
  const sshMatch = rawUrl.match(/^git@([^:]+):(.+?)(?:\.git)?$/);
  if (sshMatch) {
    sshAlias = sshMatch[1];
    ownerRepo = sshMatch[2];
    if (sshAlias.includes("github")) host = "github.com";
    else if (sshAlias.includes("gitlab")) host = "gitlab.com";
    else if (sshAlias.includes("bitbucket")) host = "bitbucket.org";
    else host = sshAlias;
  } else {
    try {
      const u = new URL(rawUrl);
      host = u.hostname;
      ownerRepo = u.pathname.replace(/^\/+/, "").replace(/\.git$/, "");
    } catch {
      return {
        rawUrl,
        provider: "custom",
        sshAlias: null,
        org: "other",
        repo: rawUrl,
        webUrl: null,
        canonicalKey: rawUrl,
      };
    }
  }

  const parts = ownerRepo.split("/").filter(Boolean);
  const org = parts.length >= 2 ? parts[0] : "personal";
  const repo = parts.length >= 2 ? parts.slice(1).join("/") : ownerRepo;
  let provider = "custom";
  if (host.includes("github")) provider = "github";
  else if (host.includes("gitlab")) provider = "gitlab";
  else if (host.includes("bitbucket")) provider = "bitbucket";

  const webUrl =
    provider !== "custom" || host.includes(".")
      ? `https://${host}/${ownerRepo}`
      : null;

  return {
    rawUrl,
    provider,
    sshAlias: sshAlias && sshAlias !== host ? sshAlias : null,
    host,
    org,
    repo,
    webUrl,
    canonicalKey: `${host.toLowerCase()}/${ownerRepo.toLowerCase()}`,
  };
}

async function getDiskSizeBytes(targetPath) {
  if (process.platform === "win32") return 0;
  const res = await runCmd("du", ["-sk", targetPath], { timeout: 10000 });
  if (!res.ok || !res.stdout) return 0;
  const kb = parseInt(res.stdout.split(/\s+/)[0], 10);
  return Number.isFinite(kb) ? kb * 1024 : 0;
}

async function detectCaches(projectPath) {
  const found = [];
  let totalBytes = 0;
  for (const rel of CACHE_DIRS) {
    const full = path.join(projectPath, rel);
    try {
      const stat = await fsp.lstat(full);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        const bytes = await getDiskSizeBytes(full);
        if (bytes > 0) {
          found.push({ path: rel, bytes });
          totalBytes += bytes;
        }
      }
    } catch {
      // doesn't exist
    }
  }
  return { caches: found, reclaimableBytes: totalBytes };
}

async function detectStackAndHosting(projectPath) {
  const exists = (p) => fs.existsSync(path.join(projectPath, p));
  const tags = [];
  const hostingHints = [];

  if (exists("pubspec.yaml")) {
    tags.push("flutter");
    hostingHints.push("Mobile App");
  }
  if (
    exists("next.config.js") ||
    exists("next.config.mjs") ||
    exists("next.config.ts")
  ) {
    tags.push("nextjs");
  }
  if (exists("vite.config.ts") || exists("vite.config.js")) {
    tags.push("vite");
  }
  if (exists("package.json")) tags.push("node");
  if (exists("Cargo.toml")) tags.push("rust");
  if (exists("pyproject.toml") || exists("requirements.txt")) tags.push("python");
  if (exists("go.mod")) tags.push("go");
  if (exists("composer.json")) tags.push("php");

  try {
    const entries = await fsp.readdir(projectPath);
    if (
      entries.some(
        (e) =>
          e.endsWith(".xcodeproj") ||
          e.endsWith(".xcworkspace") ||
          e === "Package.swift"
      )
    ) {
      tags.push("ios");
      hostingHints.push("iOS / macOS");
    }
    if (entries.some((e) => e.endsWith(".sln") || e.endsWith(".csproj"))) {
      tags.push("dotnet");
    }
  } catch {
    // ignore
  }

  if (
    exists("Dockerfile") ||
    exists("docker-compose.yml") ||
    exists("docker-compose.yaml")
  ) {
    tags.push("docker");
    hostingHints.push("Docker");
  }
  if (exists("vercel.json") || exists(".vercel")) hostingHints.push("Vercel");
  if (exists("netlify.toml") || exists(".netlify")) hostingHints.push("Netlify");
  if (exists("wrangler.toml") || exists("wrangler.jsonc"))
    hostingHints.push("Cloudflare");
  if (exists("firebase.json")) hostingHints.push("Firebase");
  if (exists("fly.toml")) hostingHints.push("Fly.io");
  if (exists("render.yaml")) hostingHints.push("Render");
  if (exists("railway.json")) hostingHints.push("Railway");
  if (exists("supabase")) hostingHints.push("Supabase");
  if (exists(".github/workflows")) hostingHints.push("GitHub Actions");
  if (exists("deploy")) hostingHints.push("Deploy Scripts");
  if (exists("CNAME")) {
    try {
      const domain = (
        await fsp.readFile(path.join(projectPath, "CNAME"), "utf8")
      ).trim();
      if (domain) hostingHints.push(`Domain: ${domain}`);
    } catch {
      // ignore
    }
  }

  let primaryStack = "generic";
  if (tags.includes("flutter")) primaryStack = "flutter";
  else if (tags.includes("rust")) primaryStack = "rust";
  else if (tags.includes("nextjs")) primaryStack = "nextjs";
  else if (tags.includes("python")) primaryStack = "python";
  else if (tags.includes("node") || tags.includes("vite")) primaryStack = "node";
  else if (tags.includes("ios")) primaryStack = "ios";
  else if (tags.includes("dotnet")) primaryStack = "dotnet";
  else if (tags.includes("docker")) primaryStack = "docker";
  else if (tags.includes("go")) primaryStack = "go";

  return {
    primaryStack,
    stack: [...new Set(tags)],
    hostingHints: [...new Set(hostingHints)],
  };
}

async function inspectGitRepo(projectPath) {
  const git = (args) => runCmd("git", ["-C", projectPath, ...args]);

  const [
    remotesRes,
    branchRes,
    statusRes,
    logRes,
    countRes,
    stashRes,
    branchesRes,
  ] = await Promise.all([
    git(["remote", "-v"]),
    git(["rev-parse", "--abbrev-ref", "HEAD"]),
    git(["status", "--porcelain"]),
    git(["log", "-1", "--format=%cI|||%s|||%an"]),
    git(["rev-list", "--count", "HEAD"]),
    git(["stash", "list"]),
    git([
      "for-each-ref",
      "--format=%(refname:short)|||%(upstream:short)|||%(upstream:track)",
      "refs/heads",
    ]),
  ]);

  const remotes = [];
  const seenRemoteUrls = new Set();
  if (remotesRes.ok && remotesRes.stdout) {
    for (const line of remotesRes.stdout.split("\n")) {
      if (!line.includes("(fetch)")) continue;
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && !seenRemoteUrls.has(parts[1])) {
        seenRemoteUrls.add(parts[1]);
        const parsed = parseGitRemote(parts[1]);
        if (parsed) remotes.push({ name: parts[0], ...parsed });
      }
    }
  }

  const branch = branchRes.ok ? branchRes.stdout : "unknown";
  const dirtyLines =
    statusRes.ok && statusRes.stdout
      ? statusRes.stdout.split("\n").filter((l) => l.trim().length > 0)
      : [];
  const dirtyFiles = dirtyLines.length;
  const dirtySample = dirtyLines.slice(0, 15).map((l) => l.trim());

  let lastCommitDate = null;
  let lastCommitMessage = "";
  let lastCommitAuthor = "";
  if (logRes.ok && logRes.stdout) {
    const [d, m, a] = logRes.stdout.split("|||");
    lastCommitDate = d || null;
    lastCommitMessage = m || "";
    lastCommitAuthor = a || "";
  }

  const commitCount = countRes.ok ? parseInt(countRes.stdout, 10) || 0 : 0;
  const stashCount =
    stashRes.ok && stashRes.stdout
      ? stashRes.stdout.split("\n").filter(Boolean).length
      : 0;

  let hasUpstream = false;
  let ahead = 0;
  let behind = 0;
  const unpushedBranches = [];
  let branchCount = 0;

  if (branchesRes.ok && branchesRes.stdout) {
    for (const line of branchesRes.stdout.split("\n").filter(Boolean)) {
      branchCount++;
      const [bName, upstream, track] = line.split("|||");
      const isCurrent = bName === branch;
      const aheadMatch = track?.match(/ahead (\d+)/);
      const behindMatch = track?.match(/behind (\d+)/);
      const bAhead = aheadMatch ? parseInt(aheadMatch[1], 10) : 0;
      const bBehind = behindMatch ? parseInt(behindMatch[1], 10) : 0;
      const gone = track?.includes("gone");

      if (isCurrent) {
        hasUpstream = Boolean(upstream) && !gone;
        ahead = bAhead;
        behind = bBehind;
      }

      if (!upstream || gone) {
        unpushedBranches.push({
          name: bName,
          reason: gone ? "upstream gone" : "no upstream",
        });
      } else if (bAhead > 0) {
        unpushedBranches.push({ name: bName, reason: `ahead ${bAhead}` });
      }
    }
  }

  return {
    isGit: true,
    remotes,
    primaryRemote: remotes[0] || null,
    branch,
    branchCount,
    hasUpstream,
    ahead,
    behind,
    dirtyFiles,
    dirtySample,
    stashCount,
    unpushedBranches,
    lastCommitDate,
    lastCommitMessage,
    lastCommitAuthor,
    commitCount,
  };
}

async function inspectNonGitDir(dirPath) {
  let lastModified = null;
  let childDirs = [];
  let fileCount = 0;
  try {
    const stat = await fsp.stat(dirPath);
    lastModified = stat.mtime.toISOString();
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    for (const e of entries) {
      if (e.name.startsWith(".")) continue;
      if (e.isDirectory()) childDirs.push(e.name);
      else fileCount++;
    }
    childDirs.sort();
  } catch {
    // ignore
  }
  return {
    isGit: false,
    remotes: [],
    primaryRemote: null,
    branch: null,
    branchCount: 0,
    hasUpstream: false,
    ahead: 0,
    behind: 0,
    dirtyFiles: 0,
    dirtySample: [],
    stashCount: 0,
    unpushedBranches: [],
    lastCommitDate: lastModified,
    lastCommitMessage: "",
    lastCommitAuthor: "",
    commitCount: 0,
    childDirsCount: childDirs.length,
    childDirsSample: childDirs.slice(0, 50),
    topFileCount: fileCount,
  };
}

function daysSince(isoDate) {
  if (!isoDate) return 999;
  const ms = Date.now() - new Date(isoDate).getTime();
  if (!Number.isFinite(ms)) return 999;
  return Math.max(0, Math.floor(ms / (1000 * 60 * 60 * 24)));
}

function normKey(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function computeSafetyAndState(proj, customMeta) {
  const safetyReasons = [];
  let safety = "safe";

  if (!proj.isGit) {
    safety = "danger";
    safetyReasons.push("Not a Git repository (local files only)");
  } else if (proj.remotes.length === 0) {
    safety = "danger";
    safetyReasons.push("No Git remote configured (local-only repo)");
  } else {
    if (proj.dirtyFiles > 0) {
      safety = "warning";
      safetyReasons.push(
        `${proj.dirtyFiles} uncommitted change${proj.dirtyFiles === 1 ? "" : "s"}`
      );
    }
    if (!proj.hasUpstream) {
      safety = "warning";
      safetyReasons.push(`Branch "${proj.branch}" has no remote upstream`);
    }
    if (proj.ahead > 0) {
      safety = "warning";
      safetyReasons.push(
        `${proj.ahead} unpushed commit${proj.ahead === 1 ? "" : "s"} on "${proj.branch}"`
      );
    }
    const otherUnpushed = proj.unpushedBranches.filter(
      (b) => b.name !== proj.branch
    );
    if (otherUnpushed.length > 0) {
      safety = "warning";
      safetyReasons.push(
        `${otherUnpushed.length} other unpushed branch${otherUnpushed.length === 1 ? "" : "es"} (${otherUnpushed
          .slice(0, 2)
          .map((b) => b.name)
          .join(", ")})`
      );
    }
    if (proj.stashCount > 0) {
      safety = "warning";
      safetyReasons.push(
        `${proj.stashCount} local git stash${proj.stashCount === 1 ? "" : "es"}`
      );
    }
  }

  const ageDays = daysSince(proj.lastCommitDate);
  let activity = "idle";
  if (ageDays <= 14) activity = "active";
  else if (ageDays <= 35) activity = "recent";
  else activity = "idle";

  const manualLifecycle = customMeta?.lifecycle || null;
  let factoryState = "running";

  if (safety === "danger") {
    factoryState = "danger";
  } else if (safety === "warning") {
    factoryState = "at-risk";
  } else {
    if (manualLifecycle === "active" || customMeta?.pinned) {
      factoryState = "running";
    } else if (manualLifecycle === "archive" || manualLifecycle === "paused") {
      factoryState = "safe-to-offload";
    } else if (ageDays > 25) {
      factoryState = "safe-to-offload";
    } else {
      factoryState = "running";
    }
  }

  return {
    safety,
    safetyReasons,
    ageDays,
    activity,
    factoryState,
    safeToOffload: safety === "safe" && factoryState === "safe-to-offload",
  };
}

// Automatically classify top-level folders:
// - Top-level Git repo -> standalone repo (matched to an org wing if possible, else "Root Repos")
// - Top-level folder containing Git repos at depth 2 or 3 -> Wing container!
// - Top-level folder with NO child Git repos (or explicitly listed in config.storageDirs) -> Storage Yard
async function discoverCandidates(cfg) {
  const root = cfg.root;
  const ignoreSet = new Set(cfg.ignoreDirs || []);
  const storageOverrideSet = new Set(cfg.storageDirs || []);
  const candidates = [];
  const discoveredWings = new Set();

  let topEntries;
  try {
    topEntries = await fsp.readdir(root, { withFileTypes: true });
  } catch (err) {
    throw new Error(`Cannot read FACTORY_ROOT (${root}): ${err.message}`);
  }

  for (const entry of topEntries) {
    if (!entry.isDirectory() || entry.name.startsWith(".") || ignoreSet.has(entry.name)) {
      continue;
    }
    const absTop = path.join(root, entry.name);

    // 1. Top-level Git repo
    if (fs.existsSync(path.join(absTop, ".git"))) {
      candidates.push({
        relPath: entry.name,
        absPath: absTop,
        name: entry.name,
        group: null,
        topContainer: null,
        isGit: true,
        isStorage: false,
      });
      continue;
    }

    // 2. Explicitly configured as storage
    if (storageOverrideSet.has(entry.name)) {
      candidates.push({
        relPath: entry.name,
        absPath: absTop,
        name: entry.name,
        group: null,
        topContainer: null,
        isGit: false,
        isStorage: true,
      });
      continue;
    }

    // 3. Inspect children (depth 2 & depth 3) to see if this is a project wing container
    let level2 = [];
    try {
      level2 = await fsp.readdir(absTop, { withFileTypes: true });
    } catch {
      continue;
    }

    const subdirs = level2.filter(
      (s) => s.isDirectory() && !s.name.startsWith(".") && !SKIP_DIRS.has(s.name)
    );

    const childCandidates = [];
    let gitChildCount = 0;

    for (const sub of subdirs) {
      const absSub = path.join(absTop, sub.name);
      const relSub = path.join(entry.name, sub.name);

      if (fs.existsSync(path.join(absSub, ".git"))) {
        gitChildCount++;
        childCandidates.push({
          relPath: relSub,
          absPath: absSub,
          name: sub.name,
          group: null,
          topContainer: entry.name,
          isGit: true,
          isStorage: false,
        });
        continue;
      }

      // Check depth 3 for grouped repos inside a suite folder
      let level3 = [];
      try {
        level3 = await fsp.readdir(absSub, { withFileTypes: true });
      } catch {
        // ignore
      }
      const nestedRepos = level3.filter(
        (n) =>
          n.isDirectory() &&
          !n.name.startsWith(".") &&
          !SKIP_DIRS.has(n.name) &&
          fs.existsSync(path.join(absSub, n.name, ".git"))
      );

      if (nestedRepos.length > 0) {
        gitChildCount += nestedRepos.length;
        for (const nr of nestedRepos) {
          childCandidates.push({
            relPath: path.join(relSub, nr.name),
            absPath: path.join(absSub, nr.name),
            name: nr.name,
            group: sub.name,
            topContainer: entry.name,
            isGit: true,
            isStorage: false,
          });
        }
      } else {
        childCandidates.push({
          relPath: relSub,
          absPath: absSub,
          name: sub.name,
          group: null,
          topContainer: entry.name,
          isGit: false,
          isStorage: false,
        });
      }
    }

    // If this folder contains at least 1 Git repo, treat it as a Project Wing!
    // Otherwise keep it neatly collapsed as a single Storage Yard unit.
    if (gitChildCount > 0) {
      discoveredWings.add(entry.name);
      candidates.push(...childCandidates);
    } else {
      candidates.push({
        relPath: entry.name,
        absPath: absTop,
        name: entry.name,
        group: null,
        topContainer: null,
        isGit: false,
        isStorage: true,
        isWarehouse: subdirs.length >= 10,
      });
    }
  }

  return { candidates, discoveredWings: [...discoveredWings] };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker)
  );
  return results;
}

function resolveWingName(cand, primaryRemote, discoveredWings, cfg) {
  if (cand.isStorage) return "Storage Yard";
  const aliases = cfg.wingAliases || {};

  // Child inside a discovered wing container
  if (cand.topContainer) {
    return aliases[cand.topContainer] || cand.topContainer;
  }

  // Standalone top-level Git repo: try matching to an existing wing by remote org or folder prefix
  const remoteOrgNorm = normKey(primaryRemote?.org);
  const nameNorm = normKey(cand.name);
  for (const w of discoveredWings) {
    const wNorm = normKey(w);
    if (wNorm && (wNorm === remoteOrgNorm || nameNorm.startsWith(wNorm))) {
      return aliases[w] || w;
    }
  }

  // Fallback for standalone top-level repos
  if (primaryRemote?.org) {
    return aliases[primaryRemote.org] || primaryRemote.org;
  }
  return "Workspace";
}

export async function scanSingleProject(relPath, stateOverride = null) {
  const cfg = loadConfigSync();
  const absPath = path.join(cfg.root, relPath);
  if (!fs.existsSync(absPath)) return null;
  const state = stateOverride || (await loadState());
  const parts = relPath.split(path.sep);
  const isGit = fs.existsSync(path.join(absPath, ".git"));
  const topContainer = parts.length >= 2 ? parts[0] : null;
  const isStorage = parts.length === 1 && !isGit;
  const cand = {
    relPath,
    absPath,
    name: parts[parts.length - 1],
    group: parts.length >= 3 ? parts[1] : null,
    topContainer,
    isGit,
    isStorage,
    isWarehouse: false,
  };
  const discoveredWings = topContainer ? [topContainer] : [];
  return inspectCandidate(cand, state, discoveredWings, cfg);
}

async function inspectCandidate(cand, state, discoveredWings, cfg) {
  const [gitInfo, stackInfo, diskBytes, cacheInfo] = await Promise.all([
    cand.isGit ? inspectGitRepo(cand.absPath) : inspectNonGitDir(cand.absPath),
    detectStackAndHosting(cand.absPath),
    getDiskSizeBytes(cand.absPath),
    detectCaches(cand.absPath),
  ]);

  const customMeta = state.projects[cand.relPath] || {};
  const wing = resolveWingName(cand, gitInfo.primaryRemote, discoveredWings, cfg);
  const computed = computeSafetyAndState(gitInfo, customMeta);
  const isWarehouse =
    Boolean(cand.isWarehouse) ||
    (!gitInfo.isGit && (gitInfo.childDirsCount || 0) >= 10);

  return {
    id: cand.relPath,
    relPath: cand.relPath,
    absPath: cand.absPath,
    name: cand.name,
    group: cand.group,
    wing,
    isStorage: cand.isStorage,
    isWarehouse,
    ...gitInfo,
    ...stackInfo,
    diskBytes,
    reclaimableCacheBytes: cacheInfo.reclaimableBytes,
    caches: cacheInfo.caches,
    ...computed,
    custom: {
      lifecycle: customMeta.lifecycle || "",
      hosting: Array.isArray(customMeta.hosting) ? customMeta.hosting : [],
      liveUrl: customMeta.liveUrl || "",
      notes: customMeta.notes || "",
      pinned: Boolean(customMeta.pinned),
      lastPing: customMeta.lastPing || null,
    },
    isDuplicate: false,
    duplicatePaths: [],
  };
}

function computeAchievements(projects, state) {
  const totalGit = projects.filter((p) => p.isGit).length;
  const orphanRepos = projects.filter(
    (p) => p.isGit && p.remotes.length === 0
  ).length;
  const unpushedCount = projects.filter(
    (p) => p.isGit && (p.ahead > 0 || !p.hasUpstream)
  ).length;
  const taggedHosting = projects.filter(
    (p) =>
      (p.custom.hosting && p.custom.hosting.length > 0) || p.custom.liveUrl
  ).length;
  const reclaimedGB = (state.stats.reclaimedBytes || 0) / 1024 ** 3;

  return [
    {
      id: "first-sweep",
      title: "First Shift",
      desc: "Trash or purge caches on at least 1 project",
      unlocked: state.stats.trashedCount + state.stats.cachesPurgedCount >= 1,
    },
    {
      id: "space-baron",
      title: "1 GB Reclaimed",
      desc: "Reclaim at least 1 GB of disk space",
      unlocked: reclaimedGB >= 1,
    },
    {
      id: "zero-orphans",
      title: "No Orphan Repos",
      desc: "Every Git repo has a remote backup configured",
      unlocked: totalGit > 0 && orphanRepos === 0,
    },
    {
      id: "all-pushed",
      title: "Cloud Synced",
      desc: "Zero repos with unpushed commits or missing upstreams",
      unlocked: totalGit > 0 && unpushedCount === 0,
    },
    {
      id: "registry-keeper",
      title: "Registry Keeper",
      desc: "Tag hosting or live URL on 5+ projects",
      unlocked: taggedHosting >= 5,
    },
    {
      id: "satellite-uplink",
      title: "Satellite Uplink",
      desc: "Ping remote Git servers from the factory",
      unlocked: (state.stats.pingsRun || 0) >= 1,
    },
  ];
}

export async function scanFactory() {
  const startedAt = Date.now();
  const cfg = loadConfigSync();
  const state = await loadState();
  const { candidates, discoveredWings } = await discoverCandidates(cfg);
  const projects = await mapLimit(candidates, 8, (c) =>
    inspectCandidate(c, state, discoveredWings, cfg)
  );

  // Detect duplicate clones pointing to same canonical remote
  const byRemote = new Map();
  for (const p of projects) {
    const key = p.primaryRemote?.canonicalKey;
    if (!key) continue;
    if (!byRemote.has(key)) byRemote.set(key, []);
    byRemote.get(key).push(p);
  }
  for (const group of byRemote.values()) {
    if (group.length > 1) {
      for (const p of group) {
        p.isDuplicate = true;
        p.duplicatePaths = group
          .filter((o) => o.relPath !== p.relPath)
          .map((o) => o.relPath);
      }
    }
  }

  // Build dynamic wings list sorted largest-first, with Storage Yard always last
  const wingCounts = new Map();
  for (const p of projects) {
    wingCounts.set(p.wing, (wingCounts.get(p.wing) || 0) + 1);
  }
  const wingNames = [...wingCounts.keys()].sort((a, b) => {
    if (a === "Storage Yard") return 1;
    if (b === "Storage Yard") return -1;
    return (wingCounts.get(b) || 0) - (wingCounts.get(a) || 0);
  });

  const wings = wingNames.map((name, idx) => {
    const isStorage = name === "Storage Yard";
    const style = isStorage
      ? STORAGE_STYLE
      : WING_PALETTE[idx % WING_PALETTE.length];
    return {
      id: name,
      count: wingCounts.get(name) || 0,
      isStorage,
      ...style,
    };
  });

  // Sort projects nicely within wings
  const stateOrder = { "at-risk": 0, running: 1, "safe-to-offload": 2, danger: 3 };
  projects.sort((a, b) => {
    if (a.wing !== b.wing) return a.wing.localeCompare(b.wing);
    if (a.group !== b.group) return (a.group || "").localeCompare(b.group || "");
    const oa = stateOrder[a.factoryState] ?? 9;
    const ob = stateOrder[b.factoryState] ?? 9;
    if (oa !== ob) return oa - ob;
    return a.name.localeCompare(b.name);
  });

  // Cloud Loading Docks from discovered remote orgs
  const dockMap = new Map();
  for (const p of projects) {
    if (p.primaryRemote) {
      const org = p.primaryRemote.org || "other";
      const key = `${p.primaryRemote.provider}:${org}`;
      if (!dockMap.has(key)) {
        dockMap.set(key, {
          id: key,
          label: org,
          provider: p.primaryRemote.provider,
          count: 0,
          safeCount: 0,
          atRiskCount: 0,
          webUrl: `https://${p.primaryRemote.host}/${org}`,
        });
      }
      const d = dockMap.get(key);
      d.count++;
      if (p.safety === "safe") d.safeCount++;
      if (p.safety === "warning") d.atRiskCount++;
    }
  }
  const docks = [...dockMap.values()].sort((a, b) => b.count - a.count);

  // Summary telemetry
  const totalDiskBytes = projects.reduce((s, p) => s + p.diskBytes, 0);
  const safeToOffloadProjects = projects.filter((p) => p.safeToOffload);
  const safeOffloadBytes = safeToOffloadProjects.reduce(
    (s, p) => s + p.diskBytes,
    0
  );
  const totalCacheBytes = projects.reduce(
    (s, p) => s + p.reclaimableCacheBytes,
    0
  );
  const atRiskCount = projects.filter((p) => p.factoryState === "at-risk").length;
  const dangerCount = projects.filter((p) => p.factoryState === "danger").length;
  const runningCount = projects.filter((p) => p.factoryState === "running").length;
  const duplicateCount = projects.filter((p) => p.isDuplicate).length;
  const backedUpGitCount = projects.filter(
    (p) => p.isGit && p.safety === "safe"
  ).length;
  const totalGitCount = projects.filter((p) => p.isGit).length;

  const cleanlinessScore = totalGitCount
    ? Math.max(0, Math.min(100, Math.round((backedUpGitCount / totalGitCount) * 100)))
    : 100;

  return {
    root: cfg.root,
    config: cfg,
    scannedAt: new Date().toISOString(),
    scanDurationMs: Date.now() - startedAt,
    projects,
    docks,
    wings,
    summary: {
      totalProjects: projects.length,
      totalGitCount,
      runningCount,
      safeToOffloadCount: safeToOffloadProjects.length,
      atRiskCount,
      dangerCount,
      duplicateCount,
      totalDiskBytes,
      safeOffloadBytes,
      totalCacheBytes,
      cleanlinessScore,
    },
    stats: state.stats,
    history: state.history,
    achievements: computeAchievements(projects, state),
  };
}
