import http from "node:http";
import fsp from "node:fs/promises";
import fs from "node:fs";
import path from "node:path";
import { scanFactory, loadConfigSync, saveConfig } from "./lib/scanner.mjs";
import {
  updateProjectMetadata,
  pingProjectRemote,
  openProjectExternal,
  purgeProjectCaches,
  trashProject,
} from "./lib/actions.mjs";

const initialCfg = loadConfigSync();
const PORT = initialCfg.port || 4173;
const HOST = process.env.HOST || "127.0.0.1";
const PUBLIC_DIR = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  "public"
);

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

let cachedScan = null;
let scanInFlight = null;

async function getFactoryData(forceRefresh = false) {
  if (!forceRefresh && cachedScan) return cachedScan;
  if (scanInFlight) return scanInFlight;
  scanInFlight = scanFactory()
    .then((data) => {
      cachedScan = data;
      return data;
    })
    .finally(() => {
      scanInFlight = null;
    });
  return scanInFlight;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1024 * 1024) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : {};
}

async function handleApi(req, res, urlObj) {
  try {
    if (req.method === "GET" && urlObj.pathname === "/api/factory") {
      const refresh = urlObj.searchParams.get("refresh") === "1";
      const data = await getFactoryData(refresh);
      return sendJson(res, 200, data);
    }

    if (req.method === "GET" && urlObj.pathname === "/api/config") {
      return sendJson(res, 200, { config: loadConfigSync() });
    }

    if (req.method === "POST" && urlObj.pathname === "/api/config") {
      const body = await readJsonBody(req);
      const patch = {};
      if (typeof body.root === "string" && body.root.trim()) patch.root = body.root.trim();
      if (Array.isArray(body.ignoreDirs)) {
        patch.ignoreDirs = body.ignoreDirs.map((s) => String(s).trim()).filter(Boolean);
      }
      if (Array.isArray(body.storageDirs)) {
        patch.storageDirs = body.storageDirs.map((s) => String(s).trim()).filter(Boolean);
      }
      if (typeof body.preferredTerminal === "string") {
        patch.preferredTerminal = body.preferredTerminal;
      }
      if (typeof body.preferredAIApp === "string") {
        patch.preferredAIApp = body.preferredAIApp;
      }
      if (typeof body.customTerminalApp === "string") {
        patch.customTerminalApp = body.customTerminalApp.trim();
      }
      if (typeof body.customAIApp === "string") {
        patch.customAIApp = body.customAIApp.trim();
      }
      if (typeof body.customAICli === "string") {
        patch.customAICli = body.customAICli.trim();
      }
      const config = await saveConfig(patch);
      cachedScan = null;
      return sendJson(res, 200, { ok: true, config });
    }

    if (req.method === "POST" && urlObj.pathname === "/api/project/metadata") {
      const body = await readJsonBody(req);
      const result = await updateProjectMetadata(body.relPath, body.patch || {});
      cachedScan = null;
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && urlObj.pathname === "/api/project/ping") {
      const body = await readJsonBody(req);
      const result = await pingProjectRemote(body.relPath);
      cachedScan = null;
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && urlObj.pathname === "/api/ping-all") {
      const body = await readJsonBody(req);
      const data = await getFactoryData(false);
      const wingFilter = body.wing || null;
      const targets = data.projects.filter(
        (p) =>
          p.isGit &&
          p.remotes.length > 0 &&
          (!wingFilter || p.wing === wingFilter)
      );

      let okCount = 0;
      let failCount = 0;
      const results = [];
      let idx = 0;
      async function worker() {
        while (idx < targets.length) {
          const proj = targets[idx++];
          try {
            const r = await pingProjectRemote(proj.relPath);
            if (r.ping.ok) okCount++;
            else failCount++;
            results.push({ relPath: proj.relPath, ok: r.ping.ok, message: r.ping.message });
          } catch (err) {
            failCount++;
            results.push({ relPath: proj.relPath, ok: false, message: err.message });
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, targets.length) }, worker));
      cachedScan = null;
      const refreshed = await getFactoryData(true);
      return sendJson(res, 200, {
        total: targets.length,
        okCount,
        failCount,
        results,
        factory: refreshed,
      });
    }

    if (req.method === "POST" && urlObj.pathname === "/api/project/open") {
      const body = await readJsonBody(req);
      const result = await openProjectExternal(body.relPath, body.target);
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && urlObj.pathname === "/api/project/purge-caches") {
      const body = await readJsonBody(req);
      const result = await purgeProjectCaches(body.relPath);
      cachedScan = null;
      return sendJson(res, 200, result);
    }

    if (req.method === "POST" && urlObj.pathname === "/api/project/trash") {
      const body = await readJsonBody(req);
      const result = await trashProject(body.relPath, {
        forceOverride: Boolean(body.forceOverride),
      });
      cachedScan = null;
      return sendJson(res, 200, result);
    }

    return sendJson(res, 404, { error: "Unknown API route" });
  } catch (err) {
    const status = err.statusCode || 400;
    return sendJson(res, status, {
      error: err.message || "Action failed",
      reasons: err.reasons || undefined,
    });
  }
}

async function handleStatic(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === "/") reqPath = "/index.html";
  const filePath = path.resolve(PUBLIC_DIR, `.${reqPath}`);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const stat = await fsp.stat(filePath);
    if (!stat.isFile()) throw new Error("Not a file");
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
      "Cache-Control": "no-cache",
    });
    fs.createReadStream(filePath).pipe(res);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (urlObj.pathname.startsWith("/api/")) {
    handleApi(req, res, urlObj);
  } else {
    handleStatic(req, res, urlObj);
  }
});

server.listen(PORT, HOST, () => {
  const activeCfg = loadConfigSync();
  console.log(`\n  PROJECT FACTORY online -> http://${HOST}:${PORT}`);
  console.log(`  Scanning root          -> ${activeCfg.root}\n`);
});
