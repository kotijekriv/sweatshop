import { getMachineSprite, getCloudDockSprite, PIXEL_SCALE } from "./sprites.js";

// Isometric projection constants (true 2:1 pixel ratio)
const TILE_W = 156;
const TILE_H = 78;

function isoToWorld(gx, gy) {
  return {
    x: (gx - gy) * (TILE_W / 2),
    y: (gx + gy) * (TILE_H / 2),
  };
}

function worldToIso(wx, wy) {
  const halfW = TILE_W / 2;
  const halfH = TILE_H / 2;
  return {
    gx: (wx / halfW + wy / halfH) / 2,
    gy: (wy / halfH - wx / halfW) / 2,
  };
}

const FALLBACK_WING_META = {
  color: "#94a3b8",
  floor: "#1e222b",
  border: "#64748b",
};

const DOCK_COLORS = ["#38bdf8", "#a78bfa", "#fb923c", "#34d399", "#f472b6", "#facc15"];

export class FactoryCanvas {
  constructor(canvas, minimapCanvas, callbacks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.minimap = minimapCanvas;
    this.mctx = minimapCanvas ? minimapCanvas.getContext("2d") : null;
    this.callbacks = callbacks;

    this.camera = { x: 0, y: 120, zoom: 0.92 };
    this.targetCamera = null;
    this.isDragging = false;
    this.dragMoved = false;
    this.dragStart = { x: 0, y: 0, camX: 0, camY: 0 };

    this.factoryData = null;
    this.layout = { wings: [], nodes: [], docks: [], belts: [], bounds: { minX: -500, maxX: 500, minY: -300, maxY: 600 } };
    this.visibleIds = new Set();
    this.selectedId = null;
    this.hoveredNode = null;
    this.hoveredDock = null;

    this.animTick = 0;
    this.lastFrameTs = 0;
    this.rafId = null;
    this.packets = [];

    this._bindEvents();
    this._resize();
    this._startLoop();
  }

  setData(factoryData, visibleIdsSet) {
    this.factoryData = factoryData;
    this.visibleIds = visibleIdsSet;
    this._computeLayout();
    this._seedPackets();
  }

  setFilter(visibleIdsSet) {
    this.visibleIds = visibleIdsSet;
  }

  setSelected(id) {
    this.selectedId = id;
  }

  focusProject(id, zoom = 1.25) {
    const node = this.layout.nodes.find((n) => n.project.id === id);
    if (!node) return;
    this.selectedId = id;
    this.targetCamera = { x: node.wx, y: node.wy - 24, zoom: Math.max(this.camera.zoom, zoom) };
  }

  focusWing(wingName) {
    const w = this.layout.wings.find((item) => item.name === wingName);
    if (!w) return;
    this.targetCamera = { x: w.centerX, y: w.centerY, zoom: 0.96 };
  }

  fitAll() {
    const b = this.layout.bounds;
    const rect = this.canvas.getBoundingClientRect();
    const bw = Math.max(400, b.maxX - b.minX + 240);
    const bh = Math.max(300, b.maxY - b.minY + 240);
    const zoom = Math.max(0.38, Math.min(1.1, Math.min(rect.width / bw, rect.height / bh)));
    this.targetCamera = {
      x: (b.minX + b.maxX) / 2,
      y: (b.minY + b.maxY) / 2,
      zoom,
    };
  }

  zoomBy(factor) {
    const nextZoom = Math.max(0.35, Math.min(2.2, this.camera.zoom * factor));
    this.targetCamera = { x: this.camera.x, y: this.camera.y, zoom: nextZoom };
  }

  _computeLayout() {
    if (!this.factoryData) return;
    const projects = this.factoryData.projects || [];
    const wingsMeta = this.factoryData.wings || [];
    const wingStyleByName = new Map(wingsMeta.map((w) => [w.id, w]));

    const byWing = new Map();
    for (const w of wingsMeta) byWing.set(w.id, []);
    for (const p of projects) {
      if (!byWing.has(p.wing)) byWing.set(p.wing, []);
      byWing.get(p.wing).push(p);
    }

    const activeWingNames = [...byWing.keys()].filter((name) => (byWing.get(name) || []).length > 0);
    const wingLayouts = [];
    const nodes = [];
    const belts = [];

    const placeWing = (name, startGx, startGy, cols) => {
      const list = byWing.get(name) || [];
      if (list.length === 0) return { cols: 0, rows: 0, g1x: startGx, g1y: startGy };
      const rows = Math.ceil(list.length / cols);
      const padX = 0.6;
      const padY = 0.6;

      const g0x = startGx - padX;
      const g0y = startGy - padY;
      const g1x = startGx + cols - 1 + padX;
      const g1y = startGy + rows - 1 + padY;

      const cTop = isoToWorld(g0x, g0y);
      const cRight = isoToWorld(g1x, g0y);
      const cBottom = isoToWorld(g1x, g1y);
      const cLeft = isoToWorld(g0x, g1y);
      const meta = wingStyleByName.get(name) || FALLBACK_WING_META;

      const wingObj = {
        name,
        isStorage: Boolean(meta.isStorage || name === "Storage Yard"),
        meta: {
          color: meta.color || FALLBACK_WING_META.color,
          floor: meta.floor || FALLBACK_WING_META.floor,
          border: meta.border || FALLBACK_WING_META.border,
        },
        g0x,
        g0y,
        g1x,
        g1y,
        cols,
        rows,
        count: list.length,
        corners: [cTop, cRight, cBottom, cLeft],
        centerX: (cTop.x + cBottom.x) / 2,
        centerY: (cTop.y + cBottom.y) / 2,
        portGx: startGx + (cols - 1) / 2,
        portGy: g0y,
      };
      wingLayouts.push(wingObj);

      list.forEach((proj, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const gx = startGx + col;
        const gy = startGy + row;
        const pos = isoToWorld(gx, gy);
        nodes.push({
          project: proj,
          wing: name,
          gx,
          gy,
          wx: pos.x,
          wy: pos.y,
        });
      });

      return { cols, rows, g1x, g1y, wingObj };
    };

    // Dynamic 2-row isometric campus layout for any number of discovered wings
    const splitAt = activeWingNames.length <= 2 ? activeWingNames.length : Math.ceil(activeWingNames.length / 2.2);
    const row1Names = activeWingNames.slice(0, splitAt);
    const row2Names = activeWingNames.slice(splitAt);

    let maxRow1Rows = 0;
    let maxGx = 6;
    let curGx = 0;

    for (const name of row1Names) {
      const count = (byWing.get(name) || []).length;
      const cols = Math.max(2, Math.min(7, Math.ceil(Math.sqrt(count * 1.4))));
      const placed = placeWing(name, curGx, 0.8, cols);
      maxRow1Rows = Math.max(maxRow1Rows, placed.rows);
      curGx += placed.cols + 2.2;
      maxGx = Math.max(maxGx, curGx - 2.2);
    }

    if (row2Names.length > 0) {
      const lowerGy = Math.max(3, maxRow1Rows) + 2.6;
      let curGx2 = 0;
      for (const name of row2Names) {
        const count = (byWing.get(name) || []).length;
        const cols = Math.max(2, Math.min(5, Math.ceil(Math.sqrt(count * 1.3))));
        const placed = placeWing(name, curGx2, lowerGy, cols);
        curGx2 += placed.cols + 2.2;
        maxGx = Math.max(maxGx, curGx2 - 2.2);
      }
    }

    // Cloud Loading Docks above the conveyor highway
    const docks = (this.factoryData.docks || []).map((dock, idx) => {
      const gx = 0.8 + idx * 3.1;
      const gy = -3.1;
      const pos = isoToWorld(gx, gy);
      return {
        dock,
        color: DOCK_COLORS[idx % DOCK_COLORS.length],
        gx,
        gy,
        wx: pos.x,
        wy: pos.y,
      };
    });

    // Main horizontal conveyor trunk along gy = -1.1
    const trunkStartGx = -0.6;
    const trunkEndGx = Math.max(maxGx, docks.length * 3.1);
    const trunkGy = -1.1;
    belts.push({
      id: "main-trunk",
      points: [isoToWorld(trunkStartGx, trunkGy), isoToWorld(trunkEndGx, trunkGy)],
      color: "#38bdf8",
    });

    // Feeder belts from each non-storage wing to the main trunk
    for (const w of wingLayouts) {
      if (w.isStorage) continue;
      const pStart = isoToWorld(w.portGx, w.portGy);
      const pTrunk = isoToWorld(w.portGx, trunkGy);
      belts.push({
        id: `wing-${w.name}`,
        points: [pStart, pTrunk],
        color: w.meta.color,
      });
    }

    // Spur belts from main trunk up into each Cloud Loading Dock
    for (const d of docks) {
      belts.push({
        id: `dock-${d.dock.id}`,
        points: [isoToWorld(d.gx, trunkGy), isoToWorld(d.gx, d.gy + 0.55)],
        color: d.color,
      });
    }

    // Compute world bounding box
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const w of wingLayouts) {
      for (const c of w.corners) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.y < minY) minY = c.y;
        if (c.y > maxY) maxY = c.y;
      }
    }
    for (const d of docks) {
      if (d.wx - 80 < minX) minX = d.wx - 80;
      if (d.wx + 80 > maxX) maxX = d.wx + 80;
      if (d.wy - 80 < minY) minY = d.wy - 80;
      if (d.wy + 40 > maxY) maxY = d.wy + 40;
    }

    // Sort nodes back-to-front by isometric depth (gx + gy) for proper painter's occlusion
    nodes.sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy));

    this.layout = {
      wings: wingLayouts,
      nodes,
      docks,
      belts,
      bounds: {
        minX: Number.isFinite(minX) ? minX : -600,
        maxX: Number.isFinite(maxX) ? maxX : 600,
        minY: Number.isFinite(minY) ? minY : -400,
        maxY: Number.isFinite(maxY) ? maxY : 600,
      },
    };
  }

  _seedPackets() {
    this.packets = [];
    for (const belt of this.layout.belts) {
      const count = belt.id === "main-trunk" ? 9 : 3;
      for (let i = 0; i < count; i++) {
        this.packets.push({
          belt,
          t: (i / count + Math.random() * 0.1) % 1,
          speed: belt.id === "main-trunk" ? 0.08 : 0.16,
          color: belt.color,
        });
      }
    }
  }

  _bindEvents() {
    window.addEventListener("resize", () => this._resize());

    this.canvas.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      this.isDragging = true;
      this.dragMoved = false;
      this.targetCamera = null;
      this.dragStart = {
        x: e.clientX,
        y: e.clientY,
        camX: this.camera.x,
        camY: this.camera.y,
      };
      this.canvas.style.cursor = "grabbing";
    });

    window.addEventListener("mousemove", (e) => {
      if (this.isDragging) {
        const dx = e.clientX - this.dragStart.x;
        const dy = e.clientY - this.dragStart.y;
        if (Math.hypot(dx, dy) > 4) this.dragMoved = true;
        this.camera.x = this.dragStart.camX - dx / this.camera.zoom;
        this.camera.y = this.dragStart.camY - dy / this.camera.zoom;
        return;
      }
      this._updateHover(e);
    });

    window.addEventListener("mouseup", (e) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      this.canvas.style.cursor = this.hoveredNode || this.hoveredDock ? "pointer" : "grab";
      if (!this.dragMoved) {
        this._handleClick(e);
      }
    });

    this.canvas.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        this.targetCamera = null;
        const rect = this.canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const before = this._screenToWorld(mx, my);
        const factor = e.deltaY < 0 ? 1.12 : 0.89;
        this.camera.zoom = Math.max(0.35, Math.min(2.2, this.camera.zoom * factor));
        const after = this._screenToWorld(mx, my);
        this.camera.x += before.x - after.x;
        this.camera.y += before.y - after.y;
      },
      { passive: false }
    );

    if (this.minimap) {
      const jumpMinimap = (e) => {
        const rect = this.minimap.getBoundingClientRect();
        const u = (e.clientX - rect.left) / rect.width;
        const v = (e.clientY - rect.top) / rect.height;
        const b = this.layout.bounds;
        const pad = 120;
        this.targetCamera = null;
        this.camera.x = b.minX - pad + u * (b.maxX - b.minX + pad * 2);
        this.camera.y = b.minY - pad + v * (b.maxY - b.minY + pad * 2);
      };
      let miniDown = false;
      this.minimap.addEventListener("mousedown", (e) => {
        miniDown = true;
        jumpMinimap(e);
      });
      window.addEventListener("mousemove", (e) => {
        if (miniDown) jumpMinimap(e);
      });
      window.addEventListener("mouseup", () => {
        miniDown = false;
      });
    }
  }

  _resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.dpr = dpr;
    this.width = rect.width;
    this.height = rect.height;
  }

  _screenToWorld(sx, sy) {
    return {
      x: (sx - this.width / 2) / this.camera.zoom + this.camera.x,
      y: (sy - this.height / 2) / this.camera.zoom + this.camera.y,
    };
  }

  _hitTest(e) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    if (sx < 0 || sy < 0 || sx > rect.width || sy > rect.height) {
      return { node: null, dock: null };
    }
    const w = this._screenToWorld(sx, sy);

    // Reverse painter order (front-most first)
    for (let i = this.layout.nodes.length - 1; i >= 0; i--) {
      const n = this.layout.nodes[i];
      const dx = Math.abs(w.x - n.wx);
      const dy = Math.abs(w.y - (n.wy - 18));
      if (dx <= 44 && dy <= 38) {
        return { node: n, dock: null };
      }
    }

    for (const d of this.layout.docks) {
      const dx = Math.abs(w.x - d.wx);
      const dy = Math.abs(w.y - (d.wy - 22));
      if (dx <= 62 && dy <= 44) {
        return { node: null, dock: d };
      }
    }

    return { node: null, dock: null };
  }

  _updateHover(e) {
    if (e.target !== this.canvas) {
      this.hoveredNode = null;
      this.hoveredDock = null;
      if (this.callbacks.onHover) this.callbacks.onHover(null, null, e.clientX, e.clientY);
      return;
    }
    const { node, dock } = this._hitTest(e);
    this.hoveredNode = node;
    this.hoveredDock = dock;
    this.canvas.style.cursor = node || dock ? "pointer" : "grab";
    if (this.callbacks.onHover) {
      this.callbacks.onHover(node ? node.project : null, dock ? dock.dock : null, e.clientX, e.clientY);
    }
  }

  _handleClick(e) {
    const { node, dock } = this._hitTest(e);
    if (node) {
      this.selectedId = node.project.id;
      if (this.callbacks.onSelectProject) this.callbacks.onSelectProject(node.project);
    } else if (dock) {
      if (this.callbacks.onSelectDock) this.callbacks.onSelectDock(dock.dock);
    }
  }

  _startLoop() {
    const step = (ts) => {
      const dt = Math.min(0.05, (ts - (this.lastFrameTs || ts)) / 1000);
      this.lastFrameTs = ts;
      this.animTick += dt;

      // Smooth camera tween
      if (this.targetCamera) {
        const k = 1 - Math.exp(-8 * dt);
        this.camera.x += (this.targetCamera.x - this.camera.x) * k;
        this.camera.y += (this.targetCamera.y - this.camera.y) * k;
        this.camera.zoom += (this.targetCamera.zoom - this.camera.zoom) * k;
        if (
          Math.abs(this.targetCamera.x - this.camera.x) < 0.5 &&
          Math.abs(this.targetCamera.y - this.camera.y) < 0.5 &&
          Math.abs(this.targetCamera.zoom - this.camera.zoom) < 0.002
        ) {
          this.targetCamera = null;
        }
      }

      // Advance conveyor packets
      for (const pkt of this.packets) {
        pkt.t = (pkt.t + pkt.speed * dt) % 1;
      }

      this._render();
      this._renderMinimap();
      this.rafId = requestAnimationFrame(step);
    };
    this.rafId = requestAnimationFrame(step);
  }

  _render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.imageSmoothingEnabled = false;

    // Deep industrial void background with faint blueprint grid
    ctx.fillStyle = "#0b1120";
    ctx.fillRect(0, 0, this.width, this.height);

    // Apply camera transform
    ctx.translate(this.width / 2, this.height / 2);
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.x, -this.camera.y);

    // Subtle isometric ambient blueprint lines
    this._drawAmbientGrid(ctx);

    // 1. Draw Wing Platform Slabs
    for (const w of this.layout.wings) {
      this._drawWingSlab(ctx, w);
    }

    // 2. Draw Conveyor Belts & Moving Packets
    for (const belt of this.layout.belts) {
      this._drawBelt(ctx, belt);
    }
    this._drawPackets(ctx);

    // 3. Draw Cloud Loading Docks
    const frameIdx = Math.floor(this.animTick * 2.4) % 4;
    for (const d of this.layout.docks) {
      this._drawDock(ctx, d, frameIdx);
    }

    // 4. Draw Selection Conveyor Highlight Link to Remote Dock
    if (this.selectedId) {
      const selNode = this.layout.nodes.find((n) => n.project.id === this.selectedId);
      if (selNode?.project?.primaryRemote) {
        const dockKey = `${selNode.project.primaryRemote.provider}:${selNode.project.primaryRemote.org}`;
        const targetDock = this.layout.docks.find((d) => d.dock.id === dockKey);
        if (targetDock) {
          ctx.save();
          ctx.strokeStyle = targetDock.color;
          ctx.lineWidth = 3;
          ctx.setLineDash([8, 6]);
          ctx.lineDashOffset = -this.animTick * 42;
          ctx.beginPath();
          ctx.moveTo(selNode.wx, selNode.wy - 22);
          ctx.lineTo(targetDock.wx, targetDock.wy - 14);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 5. Draw Machines back-to-front
    for (const node of this.layout.nodes) {
      this._drawMachineNode(ctx, node, frameIdx);
    }

    ctx.restore();
  }

  _drawAmbientGrid(ctx) {
    ctx.save();
    ctx.strokeStyle = "rgba(56, 189, 248, 0.045)";
    ctx.lineWidth = 1;
    for (let i = -8; i <= 26; i += 2) {
      const a = isoToWorld(i, -6);
      const b = isoToWorld(i, 20);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      const c = isoToWorld(-8, i - 6);
      const d = isoToWorld(26, i - 6);
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(d.x, d.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawWingSlab(ctx, w) {
    const [top, right, bottom, left] = w.corners;
    const thickness = 18;

    // 3D left slab wall
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.moveTo(left.x, left.y);
    ctx.lineTo(bottom.x, bottom.y);
    ctx.lineTo(bottom.x, bottom.y + thickness);
    ctx.lineTo(left.x, left.y + thickness);
    ctx.closePath();
    ctx.fill();

    // 3D right slab wall
    ctx.fillStyle = "#080d1a";
    ctx.beginPath();
    ctx.moveTo(bottom.x, bottom.y);
    ctx.lineTo(right.x, right.y);
    ctx.lineTo(right.x, right.y + thickness);
    ctx.lineTo(bottom.x, bottom.y + thickness);
    ctx.closePath();
    ctx.fill();

    // Main floor surface
    ctx.fillStyle = w.meta.floor;
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(right.x, right.y);
    ctx.lineTo(bottom.x, bottom.y);
    ctx.lineTo(left.x, left.y);
    ctx.closePath();
    ctx.fill();

    // Subtle checkered isometric floor tiles
    ctx.strokeStyle = "rgba(148, 163, 184, 0.08)";
    ctx.lineWidth = 1;
    for (let gx = Math.ceil(w.g0x); gx <= Math.floor(w.g1x); gx++) {
      const a = isoToWorld(gx - 0.5, w.g0y);
      const b = isoToWorld(gx - 0.5, w.g1y);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    for (let gy = Math.ceil(w.g0y); gy <= Math.floor(w.g1y); gy++) {
      const a = isoToWorld(w.g0x, gy - 0.5);
      const b = isoToWorld(w.g1x, gy - 0.5);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Crisp colored wing perimeter border
    ctx.strokeStyle = w.meta.border;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(right.x, right.y);
    ctx.lineTo(bottom.x, bottom.y);
    ctx.lineTo(left.x, left.y);
    ctx.closePath();
    ctx.stroke();

    // Wing nameplate banner at the front-left corner
    const labelX = (left.x + bottom.x) / 2;
    const labelY = (left.y + bottom.y) / 2 + 28;
    ctx.save();
    ctx.font = '700 13px "Silkscreen", "JetBrains Mono", monospace';
    const text = `${w.name.toUpperCase()}  [${w.count}]`;
    const tw = ctx.measureText(text).width;
    ctx.fillStyle = "#0b1120";
    ctx.fillRect(labelX - tw / 2 - 10, labelY - 12, tw + 20, 22);
    ctx.strokeStyle = w.meta.color;
    ctx.lineWidth = 2;
    ctx.strokeRect(labelX - tw / 2 - 10, labelY - 12, tw + 20, 22);
    ctx.fillStyle = w.meta.color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, labelX, labelY - 1);
    ctx.restore();
  }

  _drawBelt(ctx, belt) {
    const [a, b] = belt.points;
    ctx.save();
    // Steel track base
    ctx.strokeStyle = "#1e293b";
    ctx.lineWidth = 16;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    // Dark conveyor rubber
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();

    // Moving pixel roller dashes
    ctx.strokeStyle = "rgba(148, 163, 184, 0.35)";
    ctx.lineWidth = 4;
    ctx.setLineDash([4, 10]);
    ctx.lineDashOffset = -this.animTick * 26;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.restore();
  }

  _drawPackets(ctx) {
    for (const pkt of this.packets) {
      const [a, b] = pkt.belt.points;
      const x = a.x + (b.x - a.x) * pkt.t;
      const y = a.y + (b.y - a.y) * pkt.t;
      ctx.fillStyle = "#0b101b";
      ctx.fillRect(Math.round(x - 5), Math.round(y - 5), 10, 10);
      ctx.fillStyle = pkt.color;
      ctx.fillRect(Math.round(x - 4), Math.round(y - 4), 8, 8);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(Math.round(x - 3), Math.round(y - 3), 3, 2);
    }
  }

  _drawDock(ctx, d, frameIdx) {
    const isHovered = this.hoveredDock === d;
    const sprite = getCloudDockSprite(d.color, frameIdx);
    const sw = sprite.width * PIXEL_SCALE;
    const sh = sprite.height * PIXEL_SCALE;

    ctx.save();
    if (isHovered) {
      ctx.shadowColor = d.color;
      ctx.shadowBlur = 18;
    }
    ctx.drawImage(sprite, Math.round(d.wx - sw / 2), Math.round(d.wy - sh + 24), sw, sh);
    ctx.restore();

    // Dock label pill
    ctx.save();
    const label = `${d.dock.label} (${d.dock.count})`;
    ctx.font = '700 11px "Silkscreen", "JetBrains Mono", monospace';
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = "rgba(11, 17, 32, 0.92)";
    ctx.fillRect(d.wx - tw / 2 - 8, d.wy + 16, tw + 16, 18);
    ctx.strokeStyle = d.color;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(d.wx - tw / 2 - 8, d.wy + 16, tw + 16, 18);
    ctx.fillStyle = "#f8fafc";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, d.wx, d.wy + 25);
    ctx.restore();
  }

  _drawMachineNode(ctx, node, frameIdx) {
    const proj = node.project;
    const isVisible = !this.visibleIds || this.visibleIds.has(proj.id);
    const isSelected = this.selectedId === proj.id;
    const isHovered = this.hoveredNode === node;

    ctx.save();
    if (!isVisible) ctx.globalAlpha = 0.2;

    // Tile diamond pad underneath machine
    const padColor = isSelected
      ? "#38bdf8"
      : isHovered
      ? "#f8fafc"
      : proj.factoryState === "safe-to-offload"
      ? "rgba(16, 185, 129, 0.45)"
      : proj.factoryState === "at-risk"
      ? "rgba(251, 191, 36, 0.42)"
      : proj.factoryState === "danger"
      ? "rgba(244, 63, 94, 0.45)"
      : "rgba(56, 189, 248, 0.16)";

    ctx.beginPath();
    ctx.moveTo(node.wx, node.wy - TILE_H / 2 + 6);
    ctx.lineTo(node.wx + TILE_W / 2 - 12, node.wy);
    ctx.lineTo(node.wx, node.wy + TILE_H / 2 - 6);
    ctx.lineTo(node.wx - TILE_W / 2 + 12, node.wy);
    ctx.closePath();
    ctx.fillStyle = isSelected || isHovered ? "rgba(56, 189, 248, 0.22)" : "rgba(15, 23, 42, 0.42)";
    ctx.fill();
    ctx.strokeStyle = padColor;
    ctx.lineWidth = isSelected ? 3 : isHovered ? 2.5 : 1.5;
    ctx.stroke();

    // Pick machine archetype
    let archetype = proj.primaryStack || "generic";
    if (proj.isWarehouse) archetype = "warehouse";
    else if (!proj.isGit) archetype = "storage";
    const isHeavy = proj.diskBytes >= 400 * 1024 * 1024;

    // Stagger animation phase subtly per machine
    const localFrame = (frameIdx + Math.abs(Math.round(node.gx * 3 + node.gy))) % 4;
    const sprite = getMachineSprite(archetype, proj.factoryState, isHeavy, localFrame);
    const sw = sprite.width * PIXEL_SCALE;
    const sh = sprite.height * PIXEL_SCALE;

    ctx.drawImage(
      sprite,
      Math.round(node.wx - sw / 2),
      Math.round(node.wy - sh + 28),
      sw,
      sh
    );

    // Duplicate twin badge
    if (proj.isDuplicate && isVisible) {
      ctx.fillStyle = "#7c3aed";
      ctx.fillRect(node.wx + 24, node.wy - 56, 22, 14);
      ctx.strokeStyle = "#ddd6fe";
      ctx.lineWidth = 1;
      ctx.strokeRect(node.wx + 24, node.wy - 56, 22, 14);
      ctx.fillStyle = "#ffffff";
      ctx.font = '700 9px "JetBrains Mono", monospace';
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("x2", node.wx + 35, node.wy - 49);
    }

    // Crisp project nameplate below tile (shown cleanly when zoom >= 0.52 or hovered/selected)
    if (this.camera.zoom >= 0.5 || isSelected || isHovered) {
      const rawName = proj.name.length > 18 ? proj.name.slice(0, 17) + "…" : proj.name;
      ctx.font = '600 10px "JetBrains Mono", monospace';
      const tw = ctx.measureText(rawName).width;
      const lx = node.wx;
      const ly = node.wy + 20;

      ctx.fillStyle = isSelected ? "#0284c7" : "rgba(10, 15, 28, 0.88)";
      ctx.fillRect(lx - tw / 2 - 5, ly - 7, tw + 10, 14);
      if (isSelected || isHovered) {
        ctx.strokeStyle = "#7dd3fc";
        ctx.lineWidth = 1;
        ctx.strokeRect(lx - tw / 2 - 5, ly - 7, tw + 10, 14);
      }
      ctx.fillStyle = isSelected ? "#ffffff" : "#e2e8f0";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(rawName, lx, ly);
    }

    ctx.restore();
  }

  _renderMinimap() {
    if (!this.mctx || !this.minimap) return;
    const ctx = this.mctx;
    const mw = this.minimap.width;
    const mh = this.minimap.height;
    ctx.clearRect(0, 0, mw, mh);
    ctx.fillStyle = "#090f1d";
    ctx.fillRect(0, 0, mw, mh);

    const b = this.layout.bounds;
    const pad = 120;
    const bw = Math.max(1, b.maxX - b.minX + pad * 2);
    const bh = Math.max(1, b.maxY - b.minY + pad * 2);
    const mapX = (x) => ((x - (b.minX - pad)) / bw) * mw;
    const mapY = (y) => ((y - (b.minY - pad)) / bh) * mh;

    // Wing polygons
    for (const w of this.layout.wings) {
      ctx.fillStyle = "rgba(51, 65, 85, 0.4)";
      ctx.strokeStyle = w.meta.border;
      ctx.lineWidth = 1;
      ctx.beginPath();
      w.corners.forEach((c, i) => {
        if (i === 0) ctx.moveTo(mapX(c.x), mapY(c.y));
        else ctx.lineTo(mapX(c.x), mapY(c.y));
      });
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Machine dots
    for (const n of this.layout.nodes) {
      const p = n.project;
      const visible = !this.visibleIds || this.visibleIds.has(p.id);
      ctx.fillStyle =
        p.factoryState === "safe-to-offload"
          ? "#10b981"
          : p.factoryState === "at-risk"
          ? "#fbbf24"
          : p.factoryState === "danger"
          ? "#f43f5e"
          : "#38bdf8";
      ctx.globalAlpha = visible ? 1 : 0.25;
      ctx.fillRect(Math.round(mapX(n.wx) - 2), Math.round(mapY(n.wy) - 2), 4, 4);
    }
    ctx.globalAlpha = 1;

    // Viewport rectangle
    const tl = this._screenToWorld(0, 0);
    const br = this._screenToWorld(this.width, this.height);
    const rx = mapX(tl.x);
    const ry = mapY(tl.y);
    const rw = mapX(br.x) - rx;
    const rh = mapY(br.y) - ry;
    ctx.strokeStyle = "#f8fafc";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(rx, ry, rw, rh);
  }
}
