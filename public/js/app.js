import { FactoryCanvas } from "./factoryCanvas.js";

const HOSTING_PRESETS = [
  "Vercel",
  "Hetzner",
  "Docker",
  "Cloudflare",
  "App Store",
  "Play Store",
  "Firebase",
  "Supabase",
  "Fly.io",
  "Netlify",
  "VPS",
  "Client Server",
];

const state = {
  data: null,
  filter: "all",
  search: "",
  selectedId: null,
  listOpen: false,
  listSort: "disk-desc",
  triageQueue: [],
  triageIndex: 0,
  overrideUnlock: false,
  confirmTrashArmed: false,
};

let factoryCanvas = null;

// Formatting helpers
function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i <= 1 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function fmtAge(days) {
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.round(days / 30)}mo ago`;
  return `${(days / 365).toFixed(1)}y ago`;
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function stateLabel(fs) {
  switch (fs) {
    case "safe-to-offload":
      return { text: "READY TO SHIP", cls: "badge-safe" };
    case "running":
      return { text: "ACTIVE & SYNCED", cls: "badge-run" };
    case "at-risk":
      return { text: "AT RISK", cls: "badge-warn" };
    case "danger":
      return { text: "LOCAL ONLY", cls: "badge-danger" };
    default:
      return { text: fs, cls: "" };
  }
}

function toast(msg, kind = "info") {
  const stack = document.getElementById("toastStack");
  const el = document.createElement("div");
  el.className = `toast ${kind === "ok" ? "toast-ok" : kind === "err" ? "toast-err" : kind === "warn" ? "toast-warn" : ""}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transition = "opacity 0.25s";
    setTimeout(() => el.remove(), 260);
  }, 3600);
}

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...opts,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json.error || `Request failed (${res.status})`);
  }
  return json;
}

function matchesFilter(p) {
  if (state.filter === "safe-to-offload" && p.factoryState !== "safe-to-offload") return false;
  if (state.filter === "running" && p.factoryState !== "running") return false;
  if (state.filter === "at-risk" && p.factoryState !== "at-risk") return false;
  if (state.filter === "danger" && p.factoryState !== "danger") return false;
  if (state.filter === "heavy" && p.diskBytes < 200 * 1024 * 1024) return false;
  if (state.filter === "duplicates" && !p.isDuplicate) return false;

  if (state.search.trim()) {
    const q = state.search.trim().toLowerCase();
    const hay = [
      p.name,
      p.relPath,
      p.wing,
      p.group,
      p.branch,
      p.primaryRemote?.org,
      p.primaryRemote?.repo,
      p.primaryRemote?.rawUrl,
      ...(p.stack || []),
      ...(p.hostingHints || []),
      ...(p.custom?.hosting || []),
      p.custom?.liveUrl,
      p.custom?.notes,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

function getFilteredProjects() {
  if (!state.data) return [];
  return state.data.projects.filter(matchesFilter);
}

function applyFiltersToCanvas() {
  const visible = new Set(getFilteredProjects().map((p) => p.id));
  factoryCanvas.setFilter(visible);
  if (state.listOpen) renderListTable();
}

const AI_APP_LABELS = {
  antigravity: "Antigravity",
  cursor: "Cursor",
  vscode: "VS Code",
  windsurf: "Windsurf",
  zed: "Zed",
  "claude-cli": "Claude Code",
  "codex-cli": "Codex CLI",
  "gemini-cli": "Gemini CLI",
  "aider-cli": "Aider CLI",
  "custom-app": "Custom AI App",
  "custom-cli": "Custom AI CLI",
};

const TERMINAL_LABELS = {
  terminal: "macOS Terminal",
  iterm: "iTerm2",
  warp: "Warp",
  ghostty: "Ghostty",
  wezterm: "WezTerm",
  kitty: "Kitty",
  custom: "Custom Terminal",
};

const SETUP_AI_PROMPT = `Set up Project Factory on this computer so I can visualize and manage all my local projects as an isometric pixel-art factory:
1. If not already cloned, clone the Project Factory repo into a convenient folder (e.g. ~/Tools/project-factory).
2. Inspect my home directory to find where my code/projects live (such as ~/Projects, ~/Documents, ~/Code, ~/dev, or ~/work) and check which terminal and AI coding apps/CLIs I have installed (e.g. Antigravity, Cursor, VS Code, Claude Code, Codex, Gemini CLI, iTerm, Warp, Ghostty).
3. Ask me quickly to confirm the root folder, any folders to ignore, and my preferred terminal + AI app.
4. Create a local factory.config.json in the project-factory directory with those preferences (it is gitignored).
5. Run \`npm start\` and give me the http://127.0.0.1:4173 link to open my factory floor.`;

function getActiveAILabel() {
  const cfg = state.data?.config;
  if (!cfg) return "AI App";
  if (cfg.preferredAIApp === "custom-app" && cfg.customAIApp) return cfg.customAIApp;
  if (cfg.preferredAIApp === "custom-cli" && cfg.customAICli) return cfg.customAICli;
  return AI_APP_LABELS[cfg.preferredAIApp] || "AI App";
}

function buildProjectAIPrompt(p) {
  const lines = [
    `Inspect my local project "${p.name}" at ${p.absPath}.`,
    `Current status: ${stateLabel(p.factoryState).text} (${fmtBytes(p.diskBytes)} on disk, ${fmtBytes(p.reclaimableCacheBytes)} in build caches).`,
  ];
  if (p.isGit) {
    lines.push(
      `Git: branch "${p.branch}", remote ${p.primaryRemote ? p.primaryRemote.rawUrl : "NONE"}, dirty files: ${p.dirtyFiles}, ahead: ${p.ahead}, behind: ${p.behind}, stashes: ${p.stashCount}.`
    );
  } else {
    lines.push("This is currently a non-Git local folder.");
  }
  if (p.safetyReasons?.length) {
    lines.push(`Safety notes: ${p.safetyReasons.join("; ")}.`);
  }
  lines.push(
    p.safety === "safe"
      ? "Confirm everything is safely backed up on remote or summarize what this project does so I can decide whether to archive/remove it from this computer."
      : "Help me review the local changes/status, commit and push anything important to a remote backup, or clean it up safely."
  );
  return lines.join("\n");
}

function renderWingNav() {
  const container = document.getElementById("wingNavButtons");
  if (!container || !state.data) return;
  container.innerHTML = (state.data.wings || [])
    .map(
      (w) =>
        `<button class="nav-pill" data-wing="${esc(w.id)}" style="border-color:${esc(
          w.color
        )}88;color:${esc(w.color)}">${esc(w.id)}</button>`
    )
    .join("");
  container.querySelectorAll("[data-wing]").forEach((btn) => {
    btn.onclick = () => factoryCanvas.focusWing(btn.dataset.wing);
  });
}

function renderHud() {
  if (!state.data) return;
  const { summary, stats, root, scanDurationMs } = state.data;
  document.getElementById("rootPathLabel").textContent = `${root} · scanned in ${(scanDurationMs / 1000).toFixed(1)}s`;
  document.getElementById("statTotal").textContent = summary.totalProjects;
  document.getElementById("statSafe").textContent = summary.safeToOffloadCount;
  document.getElementById("statSafeSize").textContent = summary.safeOffloadBytes
    ? `(${fmtBytes(summary.safeOffloadBytes)})`
    : "";
  document.getElementById("statRisk").textContent = summary.atRiskCount;
  document.getElementById("statDanger").textContent = summary.dangerCount;
  document.getElementById("statHealth").textContent = `${summary.cleanlinessScore}%`;
  document.getElementById("statReclaimed").textContent = fmtBytes(stats.reclaimedBytes || 0);
  renderWingNav();
}

async function loadFactory(refresh = false, preserveSelection = true) {
  const overlay = document.getElementById("loadingOverlay");
  overlay.classList.remove("hidden");
  document.getElementById("loadingSub").textContent = refresh
    ? "Re-scanning projects folder, remotes & disk sizes…"
    : "Inspecting Git remotes, status & disk footprints…";

  try {
    const data = await api(`/api/factory${refresh ? "?refresh=1" : ""}`);
    state.data = data;
    renderHud();

    const visible = new Set(getFilteredProjects().map((p) => p.id));
    factoryCanvas.setData(data, visible);
    if (!refresh) {
      factoryCanvas.fitAll();
    }

    if (preserveSelection && state.selectedId) {
      const stillExists = data.projects.find((p) => p.id === state.selectedId);
      if (stillExists) {
        renderInspector(stillExists);
      } else {
        closeInspector();
      }
    }
    if (state.listOpen) renderListTable();
  } catch (err) {
    document.getElementById("rootPathLabel").textContent = "Scan failed — check permissions & click Rescan";
    toast(`Scan error: ${err.message}`, "err");
  } finally {
    overlay.classList.add("hidden");
  }
}

function selectProject(proj, shouldFocus = false) {
  state.selectedId = proj.id;
  state.overrideUnlock = false;
  state.confirmTrashArmed = false;
  factoryCanvas.setSelected(proj.id);
  if (shouldFocus) factoryCanvas.focusProject(proj.id);
  renderInspector(proj);
}

function closeInspector() {
  state.selectedId = null;
  factoryCanvas.setSelected(null);
  document.getElementById("inspector").classList.add("hidden");
  document.body.classList.remove("inspector-open");
}

function renderInspector(p) {
  const drawer = document.getElementById("inspector");
  const container = document.getElementById("inspectorContent");
  drawer.classList.remove("hidden");
  document.body.classList.add("inspector-open");

  const st = stateLabel(p.factoryState);
  const allHosting = [...new Set([...(p.hostingHints || []), ...(p.custom?.hosting || [])])];

  const safetyBannerHtml =
    p.safety === "safe"
      ? `<div class="safety-banner safety-safe">
           <strong>✓ 100% BACKED UP TO REMOTE</strong>
           <div style="margin-top:4px">Clean working tree, all branches tracked &amp; pushed. Safe to move off this Mac.</div>
         </div>`
      : p.safety === "warning"
      ? `<div class="safety-banner safety-warning">
           <strong>⚠ SAFETY INTERLOCK ENGAGED</strong>
           <ul>${p.safetyReasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
         </div>`
      : `<div class="safety-banner safety-danger">
           <strong>🔒 LOCAL-ONLY HAZARD — NO REMOTE BACKUP</strong>
           <ul>${p.safetyReasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>
         </div>`;

  const remoteHtml = p.primaryRemote
    ? `<a href="${esc(p.primaryRemote.webUrl || "#")}" target="_blank" rel="noopener">${esc(
        `${p.primaryRemote.org}/${p.primaryRemote.repo}`
      )} ↗</a>${
        p.primaryRemote.sshAlias
          ? ` <span class="badge">${esc(p.primaryRemote.sshAlias)}</span>`
          : ""
      }`
    : `<span style="color:var(--rose)">None configured</span>`;

  const pingInfo = p.custom?.lastPing
    ? `<div style="margin-top:6px;font-size:11px;color:${
        p.custom.lastPing.ok ? "var(--emerald)" : "var(--rose)"
      }">Last ping: ${esc(p.custom.lastPing.ok ? "OK" : "ERR")} — ${esc(
        p.custom.lastPing.message
      )}</div>`
    : "";

  const dirtyListHtml =
    p.dirtySample && p.dirtySample.length > 0
      ? `<div class="dirty-list">${p.dirtySample
          .map((l) => `<div>${esc(l)}</div>`)
          .join("")}${
          p.dirtyFiles > p.dirtySample.length
            ? `<div class="muted">…and ${p.dirtyFiles - p.dirtySample.length} more</div>`
            : ""
        }</div>`
      : "";

  const cacheListHtml =
    p.caches && p.caches.length > 0
      ? `<div style="margin-top:8px;font-size:11px;color:var(--muted)">
           ${p.caches.map((c) => `${esc(c.path)} (${fmtBytes(c.bytes)})`).join(" · ")}
         </div>`
      : `<div style="margin-top:6px;font-size:11px;color:var(--muted)">No heavy build caches detected.</div>`;

  const childDirsHtml =
    !p.isGit && p.childDirsSample && p.childDirsSample.length > 0
      ? `<div class="card">
           <div class="card-title"><span>WAREHOUSE CONTENTS (${p.childDirsCount} FOLDERS)</span></div>
           <div class="dirty-list" style="color:var(--text);max-height:130px">
             ${p.childDirsSample.map((d) => `<div>📁 ${esc(d)}</div>`).join("")}
           </div>
         </div>`
      : "";

  const selectedHostingSet = new Set(p.custom?.hosting || []);

  const trashPanelHtml =
    p.safety === "safe"
      ? `<div class="interlock-safe">
           <div class="card-title" style="color:var(--emerald);margin-bottom:6px">
             <span>📦 OFFLOAD FROM THIS MAC</span>
             <span>FREES ${fmtBytes(p.diskBytes)}</span>
           </div>
           <div style="font-size:11px;color:#a7f3d0;margin-bottom:10px">
             Moves folder reversibly to macOS Trash (recoverable via Finder Put Back). Remote repo stays untouched.
           </div>
           <button class="btn btn-emerald" id="btnTrashProject" style="width:100%">
             ${
               state.confirmTrashArmed
                 ? `CONFIRM: MOVE "${esc(p.name)}" TO MACOS TRASH`
                 : `MOVE TO MACOS TRASH (${fmtBytes(p.diskBytes)})`
             }
           </button>
         </div>`
      : `<div class="interlock-box">
           <div class="card-title" style="color:var(--rose);margin-bottom:4px">
             <span>🔒 SAFETY INTERLOCK LOCKED</span>
           </div>
           <div style="font-size:11px;color:#fecdd3">
             This folder is NOT fully backed up on a remote. Push changes or back it up first, or flip the manual override below to move it to macOS Trash anyway.
           </div>
           <label class="interlock-toggle">
             <input type="checkbox" id="chkOverride" ${state.overrideUnlock ? "checked" : ""} />
             <span>OVERRIDE SAFETY INTERLOCK (I understand this is not fully synced)</span>
           </label>
           <button class="btn btn-danger" id="btnTrashProject" style="width:100%" ${
             state.overrideUnlock ? "" : "disabled"
           }>
             ${
               state.confirmTrashArmed
                 ? `CONFIRM FORCE TRASH "${esc(p.name)}"`
                 : `FORCE MOVE TO TRASH (${fmtBytes(p.diskBytes)})`
             }
           </button>
         </div>`;

  container.innerHTML = `
    <div class="insp-head">
      <div>
        <h2 class="insp-title">${esc(p.name)}</h2>
        <div class="insp-path">${esc(p.absPath || p.relPath)}</div>
        <div class="badge-row">
          <span class="badge ${st.cls}">${st.text}</span>
          <span class="badge">${esc(p.wing)}</span>
          ${(p.stack || []).map((s) => `<span class="badge">${esc(s)}</span>`).join("")}
          ${
            p.isDuplicate
              ? `<span class="badge badge-dup" id="btnJumpDup" title="Click to jump to duplicate clone">DUPLICATE CLONE (x2)</span>`
              : ""
          }
        </div>
      </div>
      <button class="btn btn-sm btn-slate" id="btnCloseInspector">✕</button>
    </div>

    ${safetyBannerHtml}

    <div class="btn-row">
      <button class="btn btn-sm btn-sky" data-open="ai" title="Open in your chosen AI / coding app (change in ⚙ Setup)">🤖 ${esc(
        getActiveAILabel().toUpperCase()
      )}</button>
      <button class="btn btn-sm btn-slate" data-open="terminal">&gt;_ TERMINAL</button>
      <button class="btn btn-sm btn-slate" data-open="finder">📁 FILES</button>
      <button class="btn btn-sm btn-purple" id="btnCopyProjectPrompt" title="Copy a ready-to-paste context prompt for your AI assistant">📋 AI PROMPT</button>
      ${
        p.primaryRemote?.webUrl
          ? `<a class="btn btn-sm btn-slate" href="${esc(
              p.primaryRemote.webUrl
            )}" target="_blank" rel="noopener" style="text-decoration:none">REMOTE ↗</a>`
          : ""
      }
    </div>

    <div class="card">
      <div class="card-title">
        <span>GIT &amp; REMOTE TELEMETRY</span>
        ${
          p.isGit && p.remotes.length > 0
            ? `<button class="btn btn-sm btn-amber" id="btnPingSingle">📡 PING REMOTE</button>`
            : ""
        }
      </div>
      <div class="kv-grid">
        <div class="kv-k">Remote</div><div class="kv-v">${remoteHtml}</div>
        <div class="kv-k">Branch</div><div class="kv-v">${
          p.isGit
            ? `${esc(p.branch)} ${
                p.hasUpstream
                  ? `<span class="muted">(↑${p.ahead} ↓${p.behind})</span>`
                  : `<span style="color:var(--amber)">(no upstream)</span>`
              }`
            : `<span class="muted">Non-Git folder</span>`
        }</div>
        <div class="kv-k">Last Activity</div><div class="kv-v">${
          p.lastCommitDate
            ? `${esc(p.lastCommitDate.slice(0, 10))} <span class="muted">(${fmtAge(p.ageDays)})</span>`
            : "Unknown"
        }</div>
        ${
          p.lastCommitMessage
            ? `<div class="kv-k">Last Commit</div><div class="kv-v muted">${esc(p.lastCommitMessage)}</div>`
            : ""
        }
        ${
          p.isGit
            ? `<div class="kv-k">Stats</div><div class="kv-v">${p.commitCount} commits · ${p.branchCount} branch${
                p.branchCount === 1 ? "" : "es"
              }${p.stashCount ? ` · ${p.stashCount} stashes` : ""}</div>`
            : ""
        }
      </div>
      ${pingInfo}
      ${dirtyListHtml}
    </div>

    <div class="card">
      <div class="card-title">
        <span>DISK &amp; BUILD CACHES</span>
        <span>${fmtBytes(p.diskBytes)}</span>
      </div>
      <div class="kv-grid">
        <div class="kv-k">Total Size</div><div class="kv-v"><strong>${fmtBytes(p.diskBytes)}</strong></div>
        <div class="kv-k">Reclaimable</div><div class="kv-v" style="color:var(--emerald)">${fmtBytes(
          p.reclaimableCacheBytes
        )}</div>
      </div>
      ${cacheListHtml}
      ${
        p.reclaimableCacheBytes > 0
          ? `<button class="btn btn-sm btn-amber" id="btnPurgeCaches" style="margin-top:10px;width:100%">
               🧹 PURGE BUILD CACHES ONLY (FREE ${fmtBytes(p.reclaimableCacheBytes)})
             </button>`
          : ""
      }
    </div>

    ${childDirsHtml}

    <div class="card">
      <div class="card-title">
        <span>HOSTING &amp; LIFECYCLE REGISTRY</span>
        <span class="muted" style="font-family:var(--font-mono);font-size:10px">SAVED LOCALLY</span>
      </div>

      ${
        allHosting.length
          ? `<div class="badge-row" style="margin:0 0 10px">${allHosting
              .map((h) => `<span class="badge badge-run">${esc(h)}</span>`)
              .join("")}</div>`
          : ""
      }

      <div class="form-field">
        <label>Lifecycle Override</label>
        <select id="metaLifecycle">
          <option value="" ${!p.custom?.lifecycle ? "selected" : ""}>Auto (based on Git age)</option>
          <option value="active" ${p.custom?.lifecycle === "active" ? "selected" : ""}>Active (keep running on floor)</option>
          <option value="maintained" ${p.custom?.lifecycle === "maintained" ? "selected" : ""}>Maintained</option>
          <option value="paused" ${p.custom?.lifecycle === "paused" ? "selected" : ""}>Paused (eligible to offload)</option>
          <option value="archive" ${p.custom?.lifecycle === "archive" ? "selected" : ""}>Archive (ready to ship)</option>
        </select>
      </div>

      <div class="form-field">
        <label>Where is it hosted? (toggle or add custom)</label>
        <div class="host-pills" id="hostPresets">
          ${HOSTING_PRESETS.map(
            (h) =>
              `<button type="button" class="host-pill ${
                selectedHostingSet.has(h) ? "selected" : ""
              }" data-host="${esc(h)}">${esc(h)}</button>`
          ).join("")}
        </div>
        <input type="text" id="metaCustomHost" placeholder="Add custom host (comma-separated, e.g. Hetzner-EU, Coolify)…" value="${esc(
          (p.custom?.hosting || []).filter((h) => !HOSTING_PRESETS.includes(h)).join(", ")
        )}" />
      </div>

      <div class="form-field">
        <label>Live URL ${
          p.custom?.liveUrl
            ? `— <a href="${esc(p.custom.liveUrl)}" target="_blank" rel="noopener" style="color:var(--sky)">OPEN ↗</a>`
            : ""
        }</label>
        <input type="url" id="metaLiveUrl" placeholder="https://…" value="${esc(p.custom?.liveUrl || "")}" />
      </div>

      <div class="form-field">
        <label>Notes</label>
        <textarea id="metaNotes" rows="2" placeholder="Client status, deploy instructions, why kept here…">${esc(
          p.custom?.notes || ""
        )}</textarea>
      </div>

      <button class="btn btn-sm btn-slate" id="btnSaveMeta" style="width:100%">💾 SAVE REGISTRY DETAILS</button>
    </div>

    ${trashPanelHtml}
  `;

  // Wire up inspector handlers
  document.getElementById("btnCloseInspector").onclick = closeInspector;

  const dupBtn = document.getElementById("btnJumpDup");
  if (dupBtn && p.duplicatePaths?.length) {
    dupBtn.onclick = () => {
      const other = state.data.projects.find((o) => o.relPath === p.duplicatePaths[0]);
      if (other) selectProject(other, true);
    };
  }

  container.querySelectorAll("[data-open]").forEach((btn) => {
    btn.onclick = async () => {
      try {
        const res = await api("/api/project/open", {
          method: "POST",
          body: JSON.stringify({ relPath: p.relPath, target: btn.dataset.open }),
        });
        toast(`Opened ${p.name} in ${res.launched || btn.dataset.open}`, "ok");
      } catch (err) {
        toast(err.message, "err");
      }
    };
  });

  const copyPromptBtn = document.getElementById("btnCopyProjectPrompt");
  if (copyPromptBtn) {
    copyPromptBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(buildProjectAIPrompt(p));
        toast(`Copied AI prompt for "${p.name}" to clipboard!`, "ok");
      } catch {
        toast("Could not access clipboard — check browser permission", "warn");
      }
    };
  }

  const pingBtn = document.getElementById("btnPingSingle");
  if (pingBtn) {
    pingBtn.onclick = async () => {
      pingBtn.disabled = true;
      pingBtn.textContent = "📡 PINGING…";
      try {
        const res = await api("/api/project/ping", {
          method: "POST",
          body: JSON.stringify({ relPath: p.relPath }),
        });
        toast(
          res.ping.ok
            ? `Remote synced: ${p.name}`
            : `Remote ping warning: ${res.ping.message}`,
          res.ping.ok ? "ok" : "warn"
        );
        await loadFactory(true, true);
      } catch (err) {
        toast(err.message, "err");
        pingBtn.disabled = false;
        pingBtn.textContent = "📡 PING REMOTE";
      }
    };
  }

  const purgeBtn = document.getElementById("btnPurgeCaches");
  if (purgeBtn) {
    purgeBtn.onclick = async () => {
      purgeBtn.disabled = true;
      purgeBtn.textContent = "CLEANING CACHES…";
      try {
        const res = await api("/api/project/purge-caches", {
          method: "POST",
          body: JSON.stringify({ relPath: p.relPath }),
        });
        toast(`Purged ${res.removed.length} cache dirs — freed ${fmtBytes(res.freedBytes)}!`, "ok");
        await loadFactory(true, true);
      } catch (err) {
        toast(err.message, "err");
        purgeBtn.disabled = false;
      }
    };
  }

  // Hosting preset toggles
  container.querySelectorAll(".host-pill").forEach((pill) => {
    pill.onclick = () => pill.classList.toggle("selected");
  });

  document.getElementById("btnSaveMeta").onclick = async () => {
    const presetSelected = [...container.querySelectorAll(".host-pill.selected")].map(
      (el) => el.dataset.host
    );
    const customExtra = document
      .getElementById("metaCustomHost")
      .value.split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const patch = {
      lifecycle: document.getElementById("metaLifecycle").value,
      hosting: [...new Set([...presetSelected, ...customExtra])],
      liveUrl: document.getElementById("metaLiveUrl").value.trim(),
      notes: document.getElementById("metaNotes").value,
    };
    try {
      await api("/api/project/metadata", {
        method: "POST",
        body: JSON.stringify({ relPath: p.relPath, patch }),
      });
      toast(`Saved registry for ${p.name}`, "ok");
      await loadFactory(true, true);
    } catch (err) {
      toast(err.message, "err");
    }
  };

  const chkOverride = document.getElementById("chkOverride");
  if (chkOverride) {
    chkOverride.onchange = () => {
      state.overrideUnlock = chkOverride.checked;
      state.confirmTrashArmed = false;
      renderInspector(p);
    };
  }

  const trashBtn = document.getElementById("btnTrashProject");
  if (trashBtn) {
    trashBtn.onclick = async () => {
      if (!state.confirmTrashArmed) {
        state.confirmTrashArmed = true;
        renderInspector(p);
        return;
      }
      trashBtn.disabled = true;
      trashBtn.textContent = "MOVING TO TRASH…";
      try {
        const res = await api("/api/project/trash", {
          method: "POST",
          body: JSON.stringify({
            relPath: p.relPath,
            forceOverride: state.overrideUnlock,
          }),
        });
        toast(`Moved "${p.name}" to macOS Trash — reclaimed ${fmtBytes(res.freedBytes)}!`, "ok");
        closeInspector();
        await loadFactory(true, false);
      } catch (err) {
        toast(err.message, "err");
        state.confirmTrashArmed = false;
        renderInspector(p);
      }
    };
  }
}

// Sortable Inventory Table Overlay
function renderListTable() {
  const rows = [...getFilteredProjects()];
  const sort = state.listSort;
  rows.sort((a, b) => {
    if (sort === "disk-desc") return b.diskBytes - a.diskBytes;
    if (sort === "cache-desc") return b.reclaimableCacheBytes - a.reclaimableCacheBytes;
    if (sort === "age-desc") return b.ageDays - a.ageDays;
    if (sort === "age-asc") return a.ageDays - b.ageDays;
    if (sort === "name-asc") return a.name.localeCompare(b.name);
    return a.factoryState.localeCompare(b.factoryState);
  });

  document.getElementById("listCountLabel").textContent = `Showing ${rows.length} of ${
    state.data?.projects.length || 0
  } machines`;

  const tbody = document.getElementById("listTableBody");
  tbody.innerHTML = rows
    .map((p) => {
      const st = stateLabel(p.factoryState);
      const hosts = [...new Set([...(p.hostingHints || []), ...(p.custom?.hosting || [])])];
      const gitCell = !p.isGit
        ? `<span class="muted">Non-Git</span>`
        : `${esc(p.branch)}${p.dirtyFiles ? ` · <span style="color:var(--amber)">${p.dirtyFiles} dirty</span>` : ""}${
            p.ahead ? ` · <span style="color:var(--amber)">↑${p.ahead}</span>` : ""
          }`;
      return `<tr data-id="${esc(p.id)}">
        <td><strong>${esc(p.name)}</strong><div class="muted" style="font-size:10px">${esc(p.relPath)}</div></td>
        <td>${esc(p.wing)}</td>
        <td><span class="badge ${st.cls}">${st.text}</span></td>
        <td>
          ${p.primaryRemote ? `<span>${esc(p.primaryRemote.org)}/${esc(p.primaryRemote.repo)}</span>` : `<span style="color:var(--rose)">No remote</span>`}
          ${hosts.length ? `<div class="muted" style="font-size:10px">${esc(hosts.join(", "))}</div>` : ""}
        </td>
        <td>${gitCell}</td>
        <td>${p.lastCommitDate ? fmtAge(p.ageDays) : "—"}</td>
        <td><strong>${fmtBytes(p.diskBytes)}</strong>${
          p.reclaimableCacheBytes > 0
            ? `<div style="font-size:10px;color:var(--emerald)">cache: ${fmtBytes(p.reclaimableCacheBytes)}</div>`
            : ""
        }</td>
      </tr>`;
    })
    .join("");

  tbody.querySelectorAll("tr").forEach((tr) => {
    tr.onclick = () => {
      const proj = state.data.projects.find((p) => p.id === tr.dataset.id);
      if (proj) {
        toggleList(false);
        selectProject(proj, true);
      }
    };
  });
}

function toggleList(force) {
  state.listOpen = typeof force === "boolean" ? force : !state.listOpen;
  document.getElementById("listOverlay").classList.toggle("hidden", !state.listOpen);
  if (state.listOpen) renderListTable();
}

// Triage Mode Conveyor
function openTriage() {
  if (!state.data) return;
  state.triageQueue = state.data.projects
    .filter((p) => p.safeToOffload)
    .sort((a, b) => b.diskBytes - a.diskBytes);
  state.triageIndex = 0;
  document.getElementById("triageModal").classList.remove("hidden");
  renderTriageCard();
}

function renderTriageCard() {
  const body = document.getElementById("triageBody");
  if (state.triageIndex >= state.triageQueue.length) {
    body.innerHTML = `
      <div style="text-align:center;padding:26px 10px">
        <div style="font-family:var(--font-pixel);font-size:16px;color:var(--emerald);margin-bottom:8px">
          ✓ SHIFT COMPLETE!
        </div>
        <p class="muted">You reviewed all safe-to-offload projects on the conveyor belt.</p>
        <button class="btn btn-emerald" id="btnTriageDone">BACK TO FACTORY FLOOR</button>
      </div>`;
    document.getElementById("btnTriageDone").onclick = () => {
      document.getElementById("triageModal").classList.add("hidden");
    };
    return;
  }

  const p = state.triageQueue[state.triageIndex];
  const remainingBytes = state.triageQueue
    .slice(state.triageIndex)
    .reduce((s, item) => s + item.diskBytes, 0);

  body.innerHTML = `
    <div class="triage-progress">
      <span>STATION ${state.triageIndex + 1} OF ${state.triageQueue.length}</span>
      <span>REMAINING ON BELT: ${fmtBytes(remainingBytes)}</span>
    </div>
    <div class="triage-station">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
        <div>
          <h3 style="margin:0 0 4px;font-family:var(--font-pixel);font-size:17px">${esc(p.name)}</h3>
          <div class="muted" style="font-size:11px">${esc(p.relPath)} · ${esc(p.wing)}</div>
        </div>
        <div style="text-align:right">
          <div style="font-family:var(--font-pixel);font-size:16px;color:var(--emerald)">${fmtBytes(p.diskBytes)}</div>
          <div class="muted" style="font-size:10px">Cache: ${fmtBytes(p.reclaimableCacheBytes)}</div>
        </div>
      </div>
      <div class="kv-grid" style="margin-top:12px">
        <div class="kv-k">Remote</div>
        <div class="kv-v">${
          p.primaryRemote
            ? `<a href="${esc(p.primaryRemote.webUrl || "#")}" target="_blank" rel="noopener">${esc(
                `${p.primaryRemote.org}/${p.primaryRemote.repo}`
              )} ↗</a>`
            : "—"
        }</div>
        <div class="kv-k">Branch</div>
        <div class="kv-v">${esc(p.branch)} (clean, pushed)</div>
        <div class="kv-k">Last Commit</div>
        <div class="kv-v">${esc(p.lastCommitDate?.slice(0, 10) || "—")} (${fmtAge(p.ageDays)}) — <span class="muted">${esc(
    p.lastCommitMessage || ""
  )}</span></div>
      </div>
    </div>
    <div class="triage-actions">
      <button class="btn btn-slate" id="triKeep">★ KEEP ACTIVE</button>
      <button class="btn btn-amber" id="triCache" ${p.reclaimableCacheBytes > 0 ? "" : "disabled"}>
        🧹 PURGE CACHES (${fmtBytes(p.reclaimableCacheBytes)})
      </button>
      <button class="btn btn-emerald" id="triTrash">📦 MOVE TO TRASH</button>
    </div>
    <div style="display:flex;justify-content:space-between;margin-top:12px">
      <button class="link-btn" id="triInspect">Inspect on floor →</button>
      <button class="link-btn" id="triSkip">Skip for now →</button>
    </div>
  `;

  document.getElementById("triKeep").onclick = async () => {
    try {
      await api("/api/project/metadata", {
        method: "POST",
        body: JSON.stringify({ relPath: p.relPath, patch: { lifecycle: "active", pinned: true } }),
      });
      toast(`Marked "${p.name}" as Active`, "ok");
      state.triageIndex++;
      await loadFactory(true, false);
      renderTriageCard();
    } catch (err) {
      toast(err.message, "err");
    }
  };

  document.getElementById("triCache").onclick = async () => {
    try {
      const res = await api("/api/project/purge-caches", {
        method: "POST",
        body: JSON.stringify({ relPath: p.relPath }),
      });
      toast(`Purged caches on "${p.name}" — freed ${fmtBytes(res.freedBytes)}`, "ok");
      state.triageIndex++;
      await loadFactory(true, false);
      renderTriageCard();
    } catch (err) {
      toast(err.message, "err");
    }
  };

  document.getElementById("triTrash").onclick = async () => {
    try {
      const res = await api("/api/project/trash", {
        method: "POST",
        body: JSON.stringify({ relPath: p.relPath, forceOverride: false }),
      });
      toast(`Shipped "${p.name}" to macOS Trash — freed ${fmtBytes(res.freedBytes)}!`, "ok");
      state.triageIndex++;
      await loadFactory(true, false);
      renderTriageCard();
    } catch (err) {
      toast(err.message, "err");
    }
  };

  document.getElementById("triSkip").onclick = () => {
    state.triageIndex++;
    renderTriageCard();
  };

  document.getElementById("triInspect").onclick = () => {
    document.getElementById("triageModal").classList.add("hidden");
    selectProject(p, true);
  };
}

// Factory Settings & AI Setup Prompt Modal
function openSettingsModal() {
  const cfg = state.data?.config || {};
  const body = document.getElementById("settingsBody");
  body.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="card-title"><span>MACHINE CONFIGURATION</span></div>
      <div class="form-field">
        <label>Projects Root Folder (e.g. ~/Documents, ~/Projects, ~/Code)</label>
        <input type="text" id="cfgRoot" value="${esc(cfg.root || "")}" />
      </div>
      <div class="form-field">
        <label>Ignored Top-Level Folders (comma-separated)</label>
        <input type="text" id="cfgIgnore" placeholder="Zoom, Downloads, Archive" value="${esc(
          (cfg.ignoreDirs || []).join(", ")
        )}" />
      </div>
      <div class="form-field">
        <label>Preferred Terminal App</label>
        <select id="cfgTerminal">
          ${Object.entries(TERMINAL_LABELS)
            .map(
              ([k, label]) =>
                `<option value="${esc(k)}" ${
                  (cfg.preferredTerminal || "terminal") === k ? "selected" : ""
                }>${esc(label)}</option>`
            )
            .join("")}
        </select>
      </div>
      <div class="form-field ${(cfg.preferredTerminal || "terminal") === "custom" ? "" : "hidden"}" id="cfgCustomTermWrap">
        <label>Custom Terminal App Name (macOS Application name)</label>
        <input type="text" id="cfgCustomTerm" placeholder="Alacritty" value="${esc(cfg.customTerminalApp || "")}" />
      </div>
      <div class="form-field">
        <label>Preferred AI / Coding App (used by the 🤖 launch button)</label>
        <select id="cfgAIApp">
          ${Object.entries(AI_APP_LABELS)
            .map(
              ([k, label]) =>
                `<option value="${esc(k)}" ${
                  (cfg.preferredAIApp || "cursor") === k ? "selected" : ""
                }>${esc(label)}</option>`
            )
            .join("")}
        </select>
      </div>
      <div class="form-field ${cfg.preferredAIApp === "custom-app" ? "" : "hidden"}" id="cfgCustomAIAppWrap">
        <label>Custom GUI App Name</label>
        <input type="text" id="cfgCustomAIApp" placeholder="My AI IDE" value="${esc(cfg.customAIApp || "")}" />
      </div>
      <div class="form-field ${cfg.preferredAIApp === "custom-cli" ? "" : "hidden"}" id="cfgCustomAICliWrap">
        <label>Custom Terminal AI CLI Command</label>
        <input type="text" id="cfgCustomAICli" placeholder="claude --resume" value="${esc(cfg.customAICli || "")}" />
      </div>
      <button class="btn btn-emerald" id="btnSaveSettings" style="width:100%">💾 SAVE CONFIG &amp; RESCAN FACTORY</button>
    </div>

    <div class="card">
      <div class="card-title">
        <span>🤖 SETUP ON ANOTHER COMPUTER WITH AI</span>
        <button class="btn btn-sm btn-purple" id="btnCopySetupPrompt">📋 COPY PROMPT</button>
      </div>
      <p class="muted" style="font-size:11px;margin:0 0 8px">
        Paste this into Antigravity, Claude Code, Cursor, Codex, or Gemini CLI on your work or second computer to auto-configure Project Factory:
      </p>
      <div class="prompt-box">${esc(SETUP_AI_PROMPT)}</div>
    </div>
  `;

  document.getElementById("cfgTerminal").onchange = (e) => {
    document.getElementById("cfgCustomTermWrap").classList.toggle("hidden", e.target.value !== "custom");
  };
  document.getElementById("cfgAIApp").onchange = (e) => {
    document.getElementById("cfgCustomAIAppWrap").classList.toggle("hidden", e.target.value !== "custom-app");
    document.getElementById("cfgCustomAICliWrap").classList.toggle("hidden", e.target.value !== "custom-cli");
  };

  document.getElementById("btnSaveSettings").onclick = async () => {
    const patch = {
      root: document.getElementById("cfgRoot").value.trim(),
      ignoreDirs: document
        .getElementById("cfgIgnore")
        .value.split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      preferredTerminal: document.getElementById("cfgTerminal").value,
      customTerminalApp: document.getElementById("cfgCustomTerm").value.trim(),
      preferredAIApp: document.getElementById("cfgAIApp").value,
      customAIApp: document.getElementById("cfgCustomAIApp").value.trim(),
      customAICli: document.getElementById("cfgCustomAICli").value.trim(),
    };
    try {
      await api("/api/config", {
        method: "POST",
        body: JSON.stringify(patch),
      });
      document.getElementById("settingsModal").classList.add("hidden");
      toast("Saved factory.config.json — rescanning!", "ok");
      await loadFactory(true, true);
    } catch (err) {
      toast(err.message, "err");
    }
  };

  document.getElementById("btnCopySetupPrompt").onclick = async () => {
    try {
      await navigator.clipboard.writeText(SETUP_AI_PROMPT);
      toast("Copied AI setup prompt to clipboard!", "ok");
    } catch {
      toast("Could not access clipboard", "warn");
    }
  };

  document.getElementById("settingsModal").classList.remove("hidden");
}

// Badges & Shift Log Modal
function openBadgesModal() {
  if (!state.data) return;
  const { achievements, stats, history } = state.data;
  const body = document.getElementById("badgesBody");
  body.innerHTML = `
    <div style="display:flex;gap:12px;margin-bottom:14px;flex-wrap:wrap">
      <div class="stat-pill"><span class="stat-label">RECLAIMED</span><span class="stat-val" style="color:var(--emerald)">${fmtBytes(
        stats.reclaimedBytes
      )}</span></div>
      <div class="stat-pill"><span class="stat-label">SHIPPED TO TRASH</span><span class="stat-val">${
        stats.trashedCount
      }</span></div>
      <div class="stat-pill"><span class="stat-label">CACHES PURGED</span><span class="stat-val">${
        stats.cachesPurgedCount
      }</span></div>
      <div class="stat-pill"><span class="stat-label">REMOTE PINGS</span><span class="stat-val">${
        stats.pingsRun
      }</span></div>
    </div>
    <div class="badges-grid">
      ${achievements
        .map(
          (a) => `<div class="badge-card ${a.unlocked ? "unlocked" : ""}">
            <div class="badge-card-title">${a.unlocked ? "★" : "☆"} ${esc(a.title)}</div>
            <div class="muted" style="font-size:11px">${esc(a.desc)}</div>
          </div>`
        )
        .join("")}
    </div>
    <div class="card-title"><span>RECENT SHIFT LOG</span></div>
    <div class="history-list">
      ${
        history && history.length
          ? history
              .slice(0, 12)
              .map(
                (h) => `<div class="history-item">
                  <span><strong>${esc(h.action.toUpperCase())}</strong> · ${esc(h.relPath)}</span>
                  <span style="color:var(--emerald)">+${fmtBytes(h.freedBytes || 0)}</span>
                </div>`
              )
              .join("")
          : `<div class="muted">No cleanup actions recorded yet. Try Triage Mode or purging build caches!</div>`
      }
    </div>
  `;
  document.getElementById("badgesModal").classList.remove("hidden");
}

// Hover tooltip
function handleHover(proj, dock, clientX, clientY) {
  const tip = document.getElementById("hoverTooltip");
  if (!proj && !dock) {
    tip.classList.add("hidden");
    return;
  }
  if (proj) {
    const st = stateLabel(proj.factoryState);
    tip.innerHTML = `
      <div class="tooltip-title">${esc(proj.name)}</div>
      <div class="tooltip-meta">
        <div><span class="badge ${st.cls}">${st.text}</span> · ${fmtBytes(proj.diskBytes)}</div>
        <div>${proj.primaryRemote ? `${esc(proj.primaryRemote.org)}/${esc(proj.primaryRemote.repo)}` : "No remote backup"}</div>
        <div>${proj.lastCommitDate ? `Last active: ${fmtAge(proj.ageDays)}` : "Local folder"}${
          proj.dirtyFiles ? ` · ${proj.dirtyFiles} dirty` : ""
        }${proj.ahead ? ` · ↑${proj.ahead} unpushed` : ""}</div>
      </div>`;
  } else if (dock) {
    tip.innerHTML = `
      <div class="tooltip-title">☁ ${esc(dock.label)}</div>
      <div class="tooltip-meta">
        <div>${dock.count} connected repos (${dock.safeCount} clean)</div>
        <div>Click to filter by this GitHub dock</div>
      </div>`;
  }
  tip.classList.remove("hidden");
  const x = Math.min(window.innerWidth - 290, clientX + 16);
  const y = Math.min(window.innerHeight - 110, clientY + 16);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

// Initialize
function init() {
  factoryCanvas = new FactoryCanvas(
    document.getElementById("factoryCanvas"),
    document.getElementById("minimapCanvas"),
    {
      onHover: handleHover,
      onSelectProject: (proj) => selectProject(proj, false),
      onSelectDock: (dock) => {
        const input = document.getElementById("searchInput");
        input.value = dock.label;
        state.search = dock.label;
        document.getElementById("searchClear").classList.remove("hidden");
        applyFiltersToCanvas();
        toast(`Filtered factory to remote dock: ${dock.label}`, "ok");
      },
    }
  );

  // Filter chips
  const setFilter = (f) => {
    state.filter = f;
    document.querySelectorAll("#filterSwitches .chip").forEach((c) => {
      c.classList.toggle("active", c.dataset.filter === f);
    });
    applyFiltersToCanvas();
  };

  document.querySelectorAll("#filterSwitches .chip").forEach((c) => {
    c.onclick = () => setFilter(c.dataset.filter);
  });

  document.querySelectorAll("[data-quick-filter]").forEach((el) => {
    el.onclick = () => {
      const f = el.dataset.quickFilter;
      setFilter(state.filter === f ? "all" : f);
    };
  });

  // Search input
  const searchInput = document.getElementById("searchInput");
  const searchClear = document.getElementById("searchClear");
  searchInput.oninput = () => {
    state.search = searchInput.value;
    searchClear.classList.toggle("hidden", !state.search);
    applyFiltersToCanvas();
  };
  searchClear.onclick = () => {
    searchInput.value = "";
    state.search = "";
    searchClear.classList.add("hidden");
    applyFiltersToCanvas();
  };

  // Top buttons
  document.getElementById("btnRescan").onclick = () => loadFactory(true, true);
  document.getElementById("btnTriage").onclick = openTriage;
  document.getElementById("btnCloseTriage").onclick = () =>
    document.getElementById("triageModal").classList.add("hidden");
  document.getElementById("btnAchievements").onclick = openBadgesModal;
  document.getElementById("btnCloseBadges").onclick = () =>
    document.getElementById("badgesModal").classList.add("hidden");
  document.getElementById("btnSettings").onclick = openSettingsModal;
  document.getElementById("btnCloseSettings").onclick = () =>
    document.getElementById("settingsModal").classList.add("hidden");

  document.getElementById("btnPingAll").onclick = async () => {
    const btn = document.getElementById("btnPingAll");
    btn.disabled = true;
    btn.textContent = "📡 PINGING…";
    toast("Pinging all GitHub remotes (git fetch --all)…");
    try {
      const res = await api("/api/ping-all", {
        method: "POST",
        body: JSON.stringify({}),
      });
      state.data = res.factory;
      renderHud();
      const visible = new Set(getFilteredProjects().map((p) => p.id));
      factoryCanvas.setData(res.factory, visible);
      toast(`Remote ping done: ${res.okCount}/${res.total} reachable (${res.failCount} failed)`, res.failCount ? "warn" : "ok");
    } catch (err) {
      toast(`Ping failed: ${err.message}`, "err");
    } finally {
      btn.disabled = false;
      btn.textContent = "📡 PING REMOTES";
    }
  };

  // List view
  document.getElementById("btnToggleList").onclick = () => toggleList();
  document.getElementById("btnCloseList").onclick = () => toggleList(false);
  document.getElementById("listSortSelect").onchange = (e) => {
    state.listSort = e.target.value;
    renderListTable();
  };

  // Wing navigation dock & zoom
  document.querySelectorAll(".nav-dock [data-wing]").forEach((btn) => {
    btn.onclick = () => {
      if (btn.dataset.wing === "__fit__") factoryCanvas.fitAll();
      else factoryCanvas.focusWing(btn.dataset.wing);
    };
  });
  document.getElementById("btnZoomIn").onclick = () => factoryCanvas.zoomBy(1.22);
  document.getElementById("btnZoomOut").onclick = () => factoryCanvas.zoomBy(0.82);

  // Legend toggle
  document.getElementById("btnToggleLegend").onclick = () => {
    document.getElementById("legendBox").classList.toggle("hidden");
  };

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
    if (e.key === "/" && !inField) {
      e.preventDefault();
      searchInput.focus();
    } else if (e.key === "Escape") {
      if (!document.getElementById("settingsModal").classList.contains("hidden")) {
        document.getElementById("settingsModal").classList.add("hidden");
      } else if (!document.getElementById("triageModal").classList.contains("hidden")) {
        document.getElementById("triageModal").classList.add("hidden");
      } else if (!document.getElementById("badgesModal").classList.contains("hidden")) {
        document.getElementById("badgesModal").classList.add("hidden");
      } else if (state.listOpen) {
        toggleList(false);
      } else {
        closeInspector();
      }
    } else if ((e.key === "f" || e.key === "F") && !inField) {
      factoryCanvas.fitAll();
    }
  });

  loadFactory(false, false);
}

init();
