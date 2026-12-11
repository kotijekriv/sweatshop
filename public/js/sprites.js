// Procedural isometric pixel-art sprite & tile painter.
// Every sprite is rasterized onto an integer low-res offscreen canvas and drawn
// with imageSmoothingEnabled = false so pixels stay razor-sharp.

export const PIXEL_SCALE = 2; // 1 logical pixel = 2x2 screen pixels at zoom 1

function makePixelCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingEnabled = false;
  return { c, ctx };
}

function px(ctx, x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

// Draw a true pixel-art isometric box (2:1 diamond top) onto a pixel grid.
// cx, topY = top-most corner of the diamond; rx = half-width; ry = half-height (rx/2); height = vertical wall height.
function drawIsoBox(ctx, cx, topY, rx, ry, height, colors) {
  const { top, left, right, outline = "#0b101b", highlight } = colors;

  // Outline silhouette + filled faces row by row for crisp pixel steps
  for (let dy = 0; dy <= ry * 2; dy++) {
    const span = dy <= ry ? Math.round((dy / ry) * rx) : Math.round(((ry * 2 - dy) / ry) * rx);
    px(ctx, cx - span, topY + dy, span * 2 + 1, 1, top);
    if (highlight && dy > 1 && dy < ry) {
      px(ctx, cx - span + 1, topY + dy, 1, 1, highlight);
    }
    // Top border outline
    if (dy === 0 || dy === ry * 2) {
      px(ctx, cx - span, topY + dy, span * 2 + 1, 1, outline);
    } else {
      px(ctx, cx - span - 1, topY + dy, 1, 1, outline);
      px(ctx, cx + span + 1, topY + dy, 1, 1, outline);
    }
  }

  // Left vertical face
  for (let dx = -rx; dx <= 0; dx++) {
    const yStart = topY + ry + Math.round(((dx + rx) / rx) * ry);
    px(ctx, cx + dx, yStart, 1, height, left);
    px(ctx, cx + dx, yStart + height, 1, 1, outline);
    if (dx === -rx) {
      px(ctx, cx + dx - 1, yStart, 1, height + 1, outline);
    }
  }

  // Right vertical face
  for (let dx = 1; dx <= rx; dx++) {
    const yStart = topY + ry * 2 - Math.round((dx / rx) * ry);
    px(ctx, cx + dx, yStart, 1, height, right);
    px(ctx, cx + dx, yStart + height, 1, 1, outline);
    if (dx === rx) {
      px(ctx, cx + dx + 1, yStart, 1, height + 1, outline);
    }
  }

  // Center ridge seam
  px(ctx, cx, topY + ry * 2, 1, height + 1, outline);
}

const ARCHETYPES = {
  flutter: {
    top: "#38bdf8",
    left: "#0284c7",
    right: "#075985",
    highlight: "#bae6fd",
    trim: "#e0f2fe",
    accent: "#7dd3fc",
  },
  nextjs: {
    top: "#334155",
    left: "#1e293b",
    right: "#0f172a",
    highlight: "#64748b",
    trim: "#38bdf8",
    accent: "#22d3ee",
  },
  node: {
    top: "#3f6212",
    left: "#365314",
    right: "#1a2e05",
    highlight: "#84cc16",
    trim: "#a3e635",
    accent: "#4ade80",
  },
  rust: {
    top: "#d97706",
    left: "#b45309",
    right: "#78350f",
    highlight: "#fcd34d",
    trim: "#fb923c",
    accent: "#f97316",
  },
  python: {
    top: "#0d9488",
    left: "#0f766e",
    right: "#115e59",
    highlight: "#5eead4",
    trim: "#facc15",
    accent: "#fde047",
  },
  ios: {
    top: "#cbd5e1",
    left: "#94a3b8",
    right: "#64748b",
    highlight: "#f8fafc",
    trim: "#38bdf8",
    accent: "#60a5fa",
  },
  dotnet: {
    top: "#7c3aed",
    left: "#6d28d9",
    right: "#4c1d95",
    highlight: "#c4b5fd",
    trim: "#a78bfa",
    accent: "#c084fc",
  },
  docker: {
    top: "#2563eb",
    left: "#1d4ed8",
    right: "#1e3a8a",
    highlight: "#93c5fd",
    trim: "#60a5fa",
    accent: "#38bdf8",
  },
  go: {
    top: "#06b6d4",
    left: "#0891b2",
    right: "#155e75",
    highlight: "#a5f3fc",
    trim: "#22d3ee",
    accent: "#67e8f9",
  },
  generic: {
    top: "#64748b",
    left: "#475569",
    right: "#334155",
    highlight: "#94a3b8",
    trim: "#cbd5e1",
    accent: "#38bdf8",
  },
  storage: {
    top: "#92400e",
    left: "#78350f",
    right: "#451a03",
    highlight: "#d97706",
    trim: "#f59e0b",
    accent: "#fbbf24",
  },
  warehouse: {
    top: "#57534e",
    left: "#44403c",
    right: "#292524",
    highlight: "#a8a29e",
    trim: "#fbbf24",
    accent: "#f59e0b",
  },
};

const spriteCache = new Map();

export function getMachineSprite(archetype, factoryState, isHeavy, frameIdx) {
  const key = `${archetype}|${factoryState}|${isHeavy ? 1 : 0}|${frameIdx}`;
  if (spriteCache.has(key)) return spriteCache.get(key);

  const W = 64;
  const H = 68;
  const { c, ctx } = makePixelCanvas(W, H);
  const cx = 32;
  const pal = ARCHETYPES[archetype] || ARCHETYPES.generic;
  const dimmed = factoryState === "safe-to-offload";

  // Ground shadow
  for (let dy = 0; dy <= 14; dy++) {
    const span = dy <= 7 ? Math.round((dy / 7) * 20) : Math.round(((14 - dy) / 7) * 20);
    px(ctx, cx - span, 44 + dy, span * 2 + 1, 1, "rgba(4, 8, 18, 0.45)");
  }

  // Heavy machines get a reinforced concrete pedestal
  const baseLift = isHeavy ? 4 : 0;
  if (isHeavy) {
    drawIsoBox(ctx, cx, 36, 20, 10, 5, {
      top: "#475569",
      left: "#334155",
      right: "#1e293b",
      highlight: "#64748b",
    });
  }

  // Main machine chassis
  const bodyH = archetype === "warehouse" ? 18 : isHeavy ? 17 : 14;
  const bodyRx = archetype === "warehouse" ? 19 : 16;
  const bodyRy = archetype === "warehouse" ? 9 : 8;
  const bodyTopY = 31 - bodyH + (14 - baseLift);

  drawIsoBox(ctx, cx, bodyTopY, bodyRx, bodyRy, bodyH, {
    top: dimmed ? "#475569" : pal.top,
    left: dimmed ? "#334155" : pal.left,
    right: dimmed ? "#1e293b" : pal.right,
    highlight: dimmed ? "#64748b" : pal.highlight,
  });

  // Side windows / vents / furnace details
  const leftWinY = bodyTopY + bodyRy + 5;
  if (archetype === "rust") {
    // Glowing molten furnace window
    const glow = frameIdx % 2 === 0 ? "#fb923c" : "#fde047";
    px(ctx, cx - 10, leftWinY + 2, 6, 5, "#0b101b");
    px(ctx, cx - 9, leftWinY + 3, 4, 3, dimmed ? "#7c2d12" : glow);
    // Chimney stack on roof
    drawIsoBox(ctx, cx + 6, bodyTopY - 7, 4, 2, 8, {
      top: "#475569",
      left: "#334155",
      right: "#1e293b",
    });
  } else if (archetype === "flutter") {
    // Aero bay glowing viewport + twin antennas
    px(ctx, cx - 11, leftWinY + 1, 8, 4, "#0b101b");
    px(ctx, cx - 10, leftWinY + 2, 6, 2, dimmed ? "#1e3a5f" : "#bae6fd");
    px(ctx, cx - 6, bodyTopY - 5, 1, 7, "#e2e8f0");
    px(ctx, cx - 6, bodyTopY - 6, 1, 1, frameIdx % 2 === 0 ? "#38bdf8" : "#f8fafc");
    px(ctx, cx + 4, bodyTopY - 3, 1, 5, "#cbd5e1");
  } else if (archetype === "nextjs" || archetype === "node") {
    // Blinking server rack LEDs on both faces
    for (let r = 0; r < 3; r++) {
      px(ctx, cx - 11, leftWinY + r * 3, 8, 2, "#090d16");
      const ledColor = dimmed
        ? "#334155"
        : (r + frameIdx) % 2 === 0
        ? pal.accent
        : "#38bdf8";
      px(ctx, cx - 10, leftWinY + r * 3, 2, 1, ledColor);
      px(ctx, cx - 6, leftWinY + r * 3, 2, 1, dimmed ? "#1e293b" : "#f8fafc");
    }
    // Cooling fan on roof
    drawIsoBox(ctx, cx, bodyTopY - 2, 7, 3, 3, {
      top: "#1e293b",
      left: "#0f172a",
      right: "#090d16",
    });
    if (frameIdx % 2 === 0) {
      px(ctx, cx - 3, bodyTopY + 1, 7, 1, pal.accent);
    } else {
      px(ctx, cx, bodyTopY - 1, 1, 5, pal.accent);
    }
  } else if (archetype === "python") {
    // Dual glass vats on roof
    drawIsoBox(ctx, cx - 5, bodyTopY - 5, 4, 2, 7, {
      top: "#5eead4",
      left: "#14b8a6",
      right: "#0f766e",
    });
    drawIsoBox(ctx, cx + 5, bodyTopY - 5, 4, 2, 7, {
      top: "#fde047",
      left: "#eab308",
      right: "#a16207",
    });
    if (!dimmed) {
      const bY = bodyTopY - 1 - (frameIdx % 2);
      px(ctx, cx - 5, bY, 1, 1, "#ffffff");
      px(ctx, cx + 5, bY - 1, 1, 1, "#ffffff");
    }
  } else if (archetype === "storage" || archetype === "warehouse") {
    // Corrugated shutter door on right face
    px(ctx, cx + 4, leftWinY + 1, 9, 8, "#0b101b");
    for (let s = 0; s < 4; s++) {
      px(ctx, cx + 5, leftWinY + 2 + s * 2, 7, 1, s % 2 === 0 ? "#78716c" : "#57534e");
    }
    // Roof crates / stripe
    px(ctx, cx - 8, bodyTopY + bodyRy - 2, 16, 2, "#f59e0b");
  } else {
    // Classic industrial assembler: viewport + spinning roof cog
    px(ctx, cx - 10, leftWinY + 1, 7, 4, "#0b101b");
    px(ctx, cx - 9, leftWinY + 2, 5, 2, dimmed ? "#334155" : pal.accent);
    // Right face vent slats
    for (let v = 0; v < 3; v++) {
      px(ctx, cx + 5, leftWinY + 1 + v * 3, 6, 1, "#0b101b");
    }
    // Spinning pixel cog on top
    const cogY = bodyTopY + bodyRy - 2;
    px(ctx, cx - 4, cogY - 1, 9, 3, "#cbd5e1");
    px(ctx, cx - 2, cogY - 2, 5, 5, "#94a3b8");
    if (frameIdx % 2 === 0) {
      px(ctx, cx - 5, cogY, 1, 1, "#f8fafc");
      px(ctx, cx + 5, cogY, 1, 1, "#f8fafc");
      px(ctx, cx, cogY - 3, 1, 1, "#f8fafc");
      px(ctx, cx, cogY + 3, 1, 1, "#f8fafc");
    } else {
      px(ctx, cx - 4, cogY - 2, 1, 1, "#f8fafc");
      px(ctx, cx + 4, cogY - 2, 1, 1, "#f8fafc");
      px(ctx, cx - 4, cogY + 2, 1, 1, "#f8fafc");
      px(ctx, cx + 4, cogY + 2, 1, 1, "#f8fafc");
    }
    px(ctx, cx - 1, cogY - 1, 3, 3, "#1e293b");
  }

  // Right-face LED status bar
  const ledY = bodyTopY + bodyRy + 3;
  const statusColor =
    factoryState === "running"
      ? "#4ade80"
      : factoryState === "safe-to-offload"
      ? "#10b981"
      : factoryState === "at-risk"
      ? frameIdx % 2 === 0
        ? "#fbbf24"
        : "#ef4444"
      : "#f43f5e";
  px(ctx, cx + 10, ledY, 3, 2, "#0b101b");
  px(ctx, cx + 11, ledY, 2, 1, statusColor);

  // State-specific pixel props & animations!
  if (factoryState === "running") {
    // Rising pixel steam puffs above roof
    const sOff = frameIdx * 2;
    px(ctx, cx + 6, bodyTopY - 8 - sOff, 3, 2, "rgba(226, 232, 240, 0.72)");
    px(ctx, cx + 8, bodyTopY - 12 - sOff, 4, 2, "rgba(226, 232, 240, 0.35)");
    // Little pixel factory bot patrolling in front
    const botX = cx - 14 + (frameIdx % 2 === 0 ? 0 : 2);
    const botY = 47;
    px(ctx, botX, botY, 5, 5, "#0b101b");
    px(ctx, botX + 1, botY + 1, 3, 3, "#38bdf8");
    px(ctx, botX + 2, botY + 1, 2, 1, "#fde047"); // glowing visor
    px(ctx, botX + 1, botY + 5, 1, 1, "#94a3b8");
    px(ctx, botX + 3, botY + 5, 1, 1, "#94a3b8");
  } else if (factoryState === "safe-to-offload") {
    // Tidy emerald green "READY TO SHIP" crate sitting right beside the machine!
    const bob = frameIdx % 2 === 0 ? 0 : -1;
    drawIsoBox(ctx, cx + 14, 39 + bob, 7, 3, 7, {
      top: "#34d399",
      left: "#10b981",
      right: "#059669",
      highlight: "#a7f3d0",
    });
    // White packing strap cross on crate top
    px(ctx, cx + 12, 42 + bob, 5, 1, "#ecfdf5");
    px(ctx, cx + 14, 40 + bob, 1, 5, "#ecfdf5");
  } else if (factoryState === "at-risk") {
    // Flashing siren beacon on roof!
    const flash = frameIdx % 2 === 0;
    const beaconY = bodyTopY - 6;
    if (flash) {
      px(ctx, cx - 5, beaconY - 2, 11, 7, "rgba(251, 191, 36, 0.28)");
      px(ctx, cx - 3, beaconY - 1, 7, 5, "rgba(239, 68, 68, 0.45)");
    }
    px(ctx, cx - 2, beaconY, 5, 5, "#0b101b");
    px(ctx, cx - 1, beaconY + 1, 3, 3, flash ? "#fef08a" : "#ef4444");
    px(ctx, cx - 2, beaconY + 5, 5, 1, "#475569");
    // Overflowing amber hopper crate on left side
    drawIsoBox(ctx, cx - 15, 41, 5, 2, 5, {
      top: "#fbbf24",
      left: "#d97706",
      right: "#92400e",
    });
  } else if (factoryState === "danger") {
    // Hovering crimson pixel padlock!
    const bob = frameIdx % 2 === 0 ? 0 : -1;
    const lockY = bodyTopY - 11 + bob;
    // Shackle
    px(ctx, cx - 3, lockY, 7, 1, "#e2e8f0");
    px(ctx, cx - 3, lockY + 1, 1, 3, "#e2e8f0");
    px(ctx, cx + 3, lockY + 1, 1, 3, "#e2e8f0");
    // Lock body
    px(ctx, cx - 5, lockY + 4, 11, 8, "#0b101b");
    px(ctx, cx - 4, lockY + 5, 9, 6, "#f43f5e");
    px(ctx, cx - 4, lockY + 5, 9, 1, "#fda4af");
    // Keyhole
    px(ctx, cx, lockY + 7, 1, 3, "#0b101b");
  }

  spriteCache.set(key, c);
  return c;
}

const dockSpriteCache = new Map();

export function getCloudDockSprite(colorHex, frameIdx) {
  const key = `${colorHex}|${frameIdx}`;
  if (dockSpriteCache.has(key)) return dockSpriteCache.get(key);

  const W = 80;
  const H = 64;
  const { c, ctx } = makePixelCanvas(W, H);
  const cx = 40;

  // Elevated landing pad
  drawIsoBox(ctx, cx, 32, 26, 13, 8, {
    top: "#334155",
    left: "#1e293b",
    right: "#0f172a",
    highlight: "#64748b",
  });

  // Glowing pad ring
  px(ctx, cx - 12, 44, 25, 2, colorHex);
  px(ctx, cx - 6, 41, 13, 1, colorHex);
  px(ctx, cx - 6, 48, 13, 1, colorHex);

  // Hovering Cloud Cargo Airship / Satellite
  const hover = frameIdx % 2 === 0 ? 0 : -2;
  // Shadow on pad
  px(ctx, cx - 11, 43, 23, 3, "rgba(0,0,0,0.45)");

  // Gondola
  drawIsoBox(ctx, cx, 24 + hover, 9, 4, 5, {
    top: "#94a3b8",
    left: "#475569",
    right: "#334155",
  });

  // Airship hull (pixel blimp)
  px(ctx, cx - 16, 11 + hover, 33, 11, "#0b101b");
  px(ctx, cx - 14, 9 + hover, 29, 15, "#0b101b");
  px(ctx, cx - 15, 12 + hover, 31, 9, "#e2e8f0");
  px(ctx, cx - 13, 10 + hover, 27, 13, "#f1f5f9");
  // Accent stripe
  px(ctx, cx - 15, 15 + hover, 31, 3, colorHex);
  // Highlight strip
  px(ctx, cx - 11, 11 + hover, 21, 2, "#ffffff");
  // Tail fins
  px(ctx, cx + 15, 10 + hover, 4, 4, colorHex);
  px(ctx, cx + 15, 19 + hover, 4, 4, colorHex);
  // Blinking nose beacon
  px(ctx, cx - 17, 16 + hover, 2, 2, frameIdx % 2 === 0 ? "#4ade80" : "#ffffff");

  dockSpriteCache.set(key, c);
  return c;
}
