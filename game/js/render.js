// render.js — canvas drawing for The Cartographer's Atlas.
//
// Contract (SPEC.md): panel space is 0..1000 x 0..1000. drawPanel /
// drawMarkers take (ctx, world, side, view) where side is 'left'|'right'
// ('surveyed'|'printed' also accepted) and view is:
//   { rect:{x,y,size},          // where the square panel sits on the canvas
//     found:Set<int>,           // indices into world.differences
//     hintIndex:int|null,       // index into world.differences
//     reticle:{x,y,side,visible}|null,   // panel coords
//     lens:{on|active,x,y,side,radius}|null, // panel coords, 2x magnifier (input.js shape ok)
//     particles:[{x,y,vx,vy,life,maxLife,side,kind,color,size}],
//     ripples:[{x,y,side,t}],            // t = age in seconds (wrong clicks)
//     time:number,              // seconds, drives pulses
//     settings:{labels,particles,reducedMotion} }
// Everything decorative is derived from a coordinate hash, never
// Math.random, so the two panels' sea/parchment are pixel-identical and
// only the planted differences differ.

import { drawLandmark } from './landmarks.js';
import { islandFillPath, islandPath } from './world.js';

export const LAYOUT = {
  width: 1280, height: 800,
  left:  { x: 38,  y: 86, size: 580 },
  right: { x: 662, y: 86, size: 580 },
};

export const DEFAULT_PALETTE = {
  parchment: '#f3e5c3', sea: '#7fb3ac', seaDeep: '#2e6f73',
  land: '#e8d29a', landEdge: '#8a6b35', ink: '#2b2118',
  accent: '#a63a2e', accent2: '#14535a', roof: '#a63a2e', foliage: '#4d7c4a',
};

const SERIF = 'Georgia, "Palatino Linotype", "Book Antiqua", Palatino, serif';

/* ---------------- small helpers ---------------- */

export function roman(n) {
  const table = [[1000,'M'],[900,'CM'],[500,'D'],[400,'CD'],[100,'C'],[90,'XC'],
    [50,'L'],[40,'XL'],[10,'X'],[9,'IX'],[5,'V'],[4,'IV'],[1,'I']];
  let out = '', v = Math.max(1, Math.floor(n) || 1);
  for (const [num, sym] of table) while (v >= num) { out += sym; v -= num; }
  return out;
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

// Deterministic 0..1 hash of integer coords + salt. Same on both panels.
function hash2(a, b, salt = 0) {
  let h = (a * 374761393 + b * 668265263 + salt * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function hashStr(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function paletteOf(world) {
  return { ...DEFAULT_PALETTE, ...((world && world.plate && world.plate.palette) || {}) };
}

function isRight(side) { return side === 'right' || side === 'printed' || side === 1; }

function objectsOf(world, side) {
  if (!world) return [];
  if (isRight(side)) return world.rightObjects || world.objects || [];
  return world.objects || [];
}

function rectOf(view, side) {
  if (view && view.rect) return view.rect;
  return isRight(side) ? LAYOUT.right : LAYOUT.left;
}

/* ---------------- island blobs ----------------
   world.island.blobs may be: [{x,y,r|rx,ry,rot,phase}], [{points:[{x,y}]}],
   [[x,y,r],...], a count, or absent (then plate.island {blobs,coast} seed
   params / the world seed generate a deterministic archipelago). */

function normaliseBlobs(world) {
  const seedBase = hashStr(String((world && world.seed) ?? '') + ':' +
    String((world && world.plate && world.plate.id) ?? 'plate'));
  let raw = world && world.island && world.island.blobs;
  if (raw == null && world && world.plate && world.plate.island) raw = world.plate.island.blobs;
  const coast = (world && world.island && world.island.coast) ??
    (world && world.plate && world.plate.island && world.plate.island.coast) ?? 0.35;

  if (Array.isArray(raw) && raw.length && (typeof raw[0] === 'object')) {
    return raw.map((b, i) => {
      if (Array.isArray(b)) return { x: b[0], y: b[1], rx: b[2] || 160, ry: (b[2] || 160) * 0.82,
        rot: 0, phase: hash2(i, 7, seedBase) * 6.28, coast };
      if (Array.isArray(b.points) && b.points.length > 2)
        return { points: b.points, x: b.x ?? 500, y: b.y ?? 500, coast };
      const r = b.r ?? b.radius ?? 170;
      return { x: b.x ?? 500, y: b.y ?? 500, rx: b.rx ?? r, ry: b.ry ?? r,
        rot: b.rot ?? b.rotation ?? 0,
        wobble: Array.isArray(b.wobble) ? b.wobble : null,
        phase: b.phase ?? b.seed ?? hash2(i, 7, seedBase) * 6.28, coast: b.coast ?? coast };
    });
  }

  const count = typeof raw === 'number' ? Math.max(1, Math.min(9, Math.round(raw))) : 5;
  const blobs = [];
  // One main island + satellites, placed by hash so both panels agree.
  blobs.push({ x: 500, y: 505, rx: 330, ry: 285, rot: -0.18,
    phase: hash2(0, 3, seedBase) * 6.28, coast });
  for (let i = 1; i < count; i++) {
    const ang = hash2(i, 11, seedBase) * Math.PI * 2;
    const dist = 300 + hash2(i, 13, seedBase) * 130;
    const r = 78 + hash2(i, 17, seedBase) * 95;
    blobs.push({
      x: 500 + Math.cos(ang) * dist, y: 500 + Math.sin(ang) * dist * 0.92,
      rx: r, ry: r * (0.72 + hash2(i, 19, seedBase) * 0.3),
      rot: hash2(i, 23, seedBase) * 3.14,
      phase: hash2(i, 29, seedBase) * 6.28, coast,
    });
  }
  return blobs;
}

// Wobbled-ellipse (or polygon) path for a blob, optionally scaled about
// its centre for contour lines.
function blobPath(ctx, blob, scale = 1) {
  ctx.beginPath();
  if (blob.points) {
    const pts = blob.points;
    const cx = blob.x, cy = blob.y;
    const P = pts.map(p => [cx + (p.x - cx) * scale, cy + (p.y - cy) * scale]);
    ctx.moveTo((P[0][0] + P[P.length - 1][0]) / 2, (P[0][1] + P[P.length - 1][1]) / 2);
    for (let i = 0; i < P.length; i++) {
      const [x, y] = P[i], [nx, ny] = P[(i + 1) % P.length];
      ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
    }
    ctx.closePath();
    return;
  }
  const wob = 0.10 + (blob.coast ?? 0.35) * 0.16;
  const steps = blob.wobble ? 96 : 56;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    let w;
    if (blob.wobble) { // world.js coastline: r * (1 + sum amp*sin(k*t+phase))
      w = 1;
      for (const h of blob.wobble) w += h.amp * Math.sin(h.k * t + h.phase);
    } else {
      w = 1
        + Math.sin(t * 3 + blob.phase) * wob
        + Math.sin(t * 5 + blob.phase * 1.7) * wob * 0.55
        + Math.sin(t * 8 + blob.phase * 2.3) * wob * 0.28;
    }
    const ex = Math.cos(t) * blob.rx * w * scale;
    const ey = Math.sin(t) * blob.ry * w * scale;
    const x = blob.x + ex * Math.cos(blob.rot) - ey * Math.sin(blob.rot);
    const y = blob.y + ex * Math.sin(blob.rot) + ey * Math.cos(blob.rot);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/* ---------------- panel content (panel space) ---------------- */

function drawSea(ctx, world, pal) {
  const g = ctx.createRadialGradient(500, 430, 120, 500, 500, 780);
  g.addColorStop(0, pal.sea);
  g.addColorStop(0.52, pal.sea);
  g.addColorStop(1, pal.seaDeep);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 1000, 1000);
  ctx.fillStyle = 'rgba(20,83,90,0.10)';
  ctx.fillRect(0, 0, 1000, 1000);

  // Rhumb lines radiating from two compass points (classic portolan chart).
  ctx.save();
  ctx.strokeStyle = 'rgba(43,33,24,0.13)';
  ctx.lineWidth = 1.6;
  for (const [cx, cy] of [[500, 500], [90, 90], [910, 910], [910, 90], [90, 910]]) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + 0.196;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * 1150, cy + Math.sin(a) * 1150);
      ctx.stroke();
    }
  }
  // Graticule.
  ctx.strokeStyle = 'rgba(43,33,24,0.10)';
  for (let v = 100; v < 1000; v += 100) {
    ctx.beginPath(); ctx.moveTo(v, 0); ctx.lineTo(v, 1000); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, v); ctx.lineTo(1000, v); ctx.stroke();
  }
  ctx.restore();

  // Wave hatching: generator-placed sea marks when available (identical
  // on both panels), else engraved scallops on a jittered hash grid.
  const worldWaves = world && world.island && world.island.waves;
  if (Array.isArray(worldWaves) && worldWaves.length) {
    ctx.save();
    ctx.strokeStyle = 'rgba(246,234,208,0.55)';
    ctx.lineWidth = 3.4; ctx.lineCap = 'round';
    for (const wv of worldWaves) {
      ctx.save();
      ctx.translate(wv.x, wv.y); ctx.rotate(wv.rot ?? 0);
      const w = (wv.s ?? 26) * 0.55;
      ctx.beginPath(); ctx.arc(0, 0, w, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
      ctx.beginPath(); ctx.arc(w * 1.15, 6, w * 0.62, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
    // plus a sparse hash grid so open water never looks empty
  }
  ctx.save();
  ctx.strokeStyle = 'rgba(246,234,208,0.5)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  const salt = hashStr(String((world && world.seed) ?? 'sea'));
  for (let gy = 0; gy < 14; gy++) {
    for (let gx = 0; gx < 14; gx++) {
      if (hash2(gx, gy, salt) < (worldWaves && worldWaves.length ? 0.62 : 0.38)) continue;
      const x = 42 + gx * 70 + hash2(gx, gy, salt + 1) * 34;
      const y = 42 + gy * 70 + hash2(gx, gy, salt + 2) * 34;
      const w = 15 + hash2(gx, gy, salt + 3) * 12;
      ctx.beginPath();
      ctx.arc(x, y, w, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + w * 1.15, y + 7, w * 0.62, Math.PI * 1.12, Math.PI * 1.88);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function drawIsland(ctx, world, pal) {
  const blobs = normaliseBlobs(world);
  const hasWorldIsland = !!(world && world.island && Array.isArray(world.island.blobs)
    && world.island.blobs.length && world.island.blobs[0].wobble);

  // Shallow-water halo.
  for (const b of blobs) {
    blobPath(ctx, b, 1.09);
    ctx.fillStyle = 'rgba(246,234,208,0.30)';
    ctx.fill();
  }
  const landGrad = ctx.createRadialGradient(460, 420, 80, 500, 520, 720);
  landGrad.addColorStop(0, pal.parchment);
  landGrad.addColorStop(0.55, pal.land);
  landGrad.addColorStop(1, pal.land);
  if (hasWorldIsland) {
    // Exact generator coastline: union fill, then true coast arcs only.
    islandFillPath(ctx, world);
    ctx.fillStyle = landGrad;
    ctx.fill();
    islandPath(ctx, world);
    ctx.lineWidth = 9; ctx.strokeStyle = pal.landEdge; ctx.stroke();
    islandPath(ctx, world);
    ctx.lineWidth = 3.6; ctx.strokeStyle = pal.ink; ctx.stroke();
  } else {
    // Coast pass: fill + heavy edge on every blob, then refill land on top
    // so overlapping blobs don't show interior coast lines.
    for (const b of blobs) {
      blobPath(ctx, b, 1);
      ctx.fillStyle = pal.landEdge;
      ctx.fill();
      ctx.lineWidth = 7;
      ctx.strokeStyle = pal.ink;
      ctx.stroke();
    }
    for (const b of blobs) {
      blobPath(ctx, b, 0.985);
      ctx.fillStyle = landGrad;
      ctx.fill();
    }
  }
  // Inner contour lines.
  ctx.save();
  ctx.strokeStyle = 'rgba(138,107,53,0.30)';
  for (const [scale, lw] of [[0.90, 2.0], [0.78, 1.6]]) {
    ctx.lineWidth = lw;
    ctx.setLineDash(scale === 0.78 ? [9, 8] : []);
    for (const b of blobs) {
      if ((b.rx ?? 200) < 150 && scale < 0.85) continue;
      blobPath(ctx, b, scale);
      ctx.stroke();
    }
  }
  ctx.setLineDash([]);
  ctx.restore();

  // Generator coast hatches (short ticks outside the shoreline).
  const hatches = world && world.island && world.island.hatches;
  if (Array.isArray(hatches) && hatches.length) {
    ctx.save();
    ctx.strokeStyle = 'rgba(43,33,24,0.42)';
    ctx.lineWidth = 2.4; ctx.lineCap = 'round';
    ctx.beginPath();
    for (const h of hatches) { ctx.moveTo(h.x1, h.y1); ctx.lineTo(h.x2, h.y2); }
    ctx.stroke();
    ctx.restore();
  }
  // Generator land stipple.
  const stipple = world && world.island && world.island.stipple;
  if (Array.isArray(stipple) && stipple.length) {
    ctx.save();
    ctx.fillStyle = 'rgba(138,107,53,0.5)';
    for (const d of stipple) {
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r ?? 3.5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  // Beach stipple just inside the coast.
  ctx.save();
  ctx.fillStyle = 'rgba(138,107,53,0.65)';
  blobs.forEach((b, bi) => {
    if (b.points) return;
    const dots = Math.max(14, Math.round((b.rx + b.ry) / 9));
    for (let i = 0; i < dots; i++) {
      const t = (i / dots) * Math.PI * 2 + hash2(i, bi, 41) * 0.12;
      let w;
      if (b.wobble) {
        w = 1;
        for (const h of b.wobble) w += h.amp * Math.sin(h.k * t + h.phase);
      } else {
        const wob = 0.10 + (b.coast ?? 0.35) * 0.16;
        w = 1 + Math.sin(t * 3 + b.phase) * wob
          + Math.sin(t * 5 + b.phase * 1.7) * wob * 0.55
          + Math.sin(t * 8 + b.phase * 2.3) * wob * 0.28;
      }
      const shrink = 0.93 - hash2(i, bi, 43) * 0.045;
      const ex = Math.cos(t) * b.rx * w * shrink;
      const ey = Math.sin(t) * b.ry * w * shrink;
      const x = b.x + ex * Math.cos(b.rot) - ey * Math.sin(b.rot);
      const y = b.y + ex * Math.sin(b.rot) + ey * Math.cos(b.rot);
      ctx.beginPath();
      ctx.arc(x, y, 2.4 + hash2(i, bi, 47) * 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  ctx.restore();
  return blobs;
}

function drawCompassRose(ctx, x, y, r, pal, alpha = 0.85) {
  ctx.save();
  ctx.translate(x, y);
  ctx.globalAlpha = alpha;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const len = i % 4 === 0 ? r : i % 2 === 0 ? r * 0.68 : r * 0.42;
    const wid = i % 4 === 0 ? 0.16 : 0.10;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a - wid) * r * 0.14, Math.sin(a - wid) * r * 0.14);
    ctx.lineTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(a + wid) * r * 0.14, Math.sin(a + wid) * r * 0.14);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? pal.accent : pal.parchment;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = pal.ink;
    ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(0, 0, r * 0.17, 0, Math.PI * 2);
  ctx.fillStyle = pal.parchment; ctx.fill();
  ctx.lineWidth = 2; ctx.strokeStyle = pal.ink; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, r * 0.07, 0, Math.PI * 2);
  ctx.fillStyle = pal.accent; ctx.fill();
  // North fleur.
  ctx.fillStyle = pal.ink;
  ctx.font = `bold ${r * 0.34}px ${SERIF}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('N', 0, -r * 1.22);
  ctx.restore();
}

function drawObjects(ctx, world, side, pal, view) {
  const objs = [...objectsOf(world, side)].sort((a, b) => (a.y ?? 0) - (b.y ?? 0));
  for (const o of objs) {
    if (o == null || o.x == null || o.y == null) continue;
    const s = o.s ?? 56;
    // Soft ground shadow (identical logic both panels).
    ctx.save();
    ctx.fillStyle = 'rgba(43,33,24,0.16)';
    ctx.beginPath();
    ctx.ellipse(o.x + s * 0.06, o.y + s * 0.40, s * 0.42, s * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    try {
      if (o.flip) { // world.js: mirror around the object's centre
        ctx.save();
        ctx.translate(o.x, o.y); ctx.scale(-1, 1); ctx.translate(-o.x, -o.y);
        drawLandmark(ctx, o.kind, o.x, o.y, s, o.rot ?? 0, pal, o.variant ?? 0);
        ctx.restore();
      } else {
        drawLandmark(ctx, o.kind, o.x, o.y, s, o.rot ?? 0, pal, o.variant ?? 0);
      }
    } catch (err) {
      // Unknown kind must never blank the panel.
      ctx.save();
      ctx.translate(o.x, o.y);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = pal.accent2;
      ctx.strokeStyle = pal.ink; ctx.lineWidth = 3;
      const h = s * 0.30;
      ctx.fillRect(-h, -h, h * 2, h * 2);
      ctx.strokeRect(-h, -h, h * 2, h * 2);
      ctx.restore();
    }
  }

  // Place-name labels for prominent landmarks. Selection comes from the
  // surveyed list and is printed identically on both panels, so a label
  // can never leak (or hide) a difference.
  if (!view || !view.settings || view.settings.labels !== false) {
    const PROMINENT = new Set(['castle', 'church', 'lighthouse', 'windmill',
      'observatory', 'pagoda', 'pyramid', 'harbour-crane', 'volcano',
      'waterfall', 'bridge', 'tower', 'statue', 'arch', 'gate']);
    const candidates = [...(world.objects || [])]
      .filter(o => PROMINENT.has(o.kind) && (o.s ?? 0) >= 50)
      .sort((a, b) => (b.s ?? 0) - (a.s ?? 0));
    const chosen = [];
    for (const o of candidates) {
      if (chosen.length >= 7) break;
      if (chosen.some(c => Math.hypot(c.x - o.x, c.y - o.y) < 205)) continue;
      chosen.push(o);
    }
    ctx.save();
    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
    for (const o of chosen) {
      const text = String(o.label || o.kind).replace(/-/g, ' ');
      const pretty = text.charAt(0).toUpperCase() + text.slice(1);
      ctx.font = `italic bold 25px ${SERIF}`;
      const y = o.y + (o.s ?? 56) * 0.54;
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(243,229,195,0.88)';
      ctx.strokeText(pretty, o.x, y);
      ctx.fillStyle = pal.ink;
      ctx.fillText(pretty, o.x, y);
    }
    ctx.restore();
  }
}

function drawCartouche(ctx, world, side, pal) {
  const plate = (world && world.plate) || {};
  const idx = plate.index ?? plate.plateIndex ?? null;
  const label = isRight(side) ? 'AS PRINTED' : 'AS SURVEYED';
  const sub = idx != null ? `PLATE ${roman(idx + 1)}` : 'PLATE';
  ctx.save();
  // Bottom-centre cartouche.
  const w = 430, h = 74, x = 500 - w / 2, y = 1000 - h - 26;
  // Palette parchment (not fixed cream) so the label stays readable on
  // the dark Nocturna plate, where ink is pale.
  ctx.globalAlpha = 0.94;
  ctx.fillStyle = pal.parchment;
  ctx.strokeStyle = pal.ink; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.fill(); ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(x + 7, y + 7, w - 14, h - 14);
  // Corner diamonds.
  ctx.fillStyle = pal.accent;
  for (const [cx, cy] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.PI / 4);
    ctx.fillRect(-7, -7, 14, 14); ctx.restore();
  }
  ctx.fillStyle = pal.ink;
  ctx.textAlign = 'center';
  ctx.font = `bold 40px ${SERIF}`;
  ctx.textBaseline = 'middle';
  // Manual letterspacing via canvas letterSpacing when available.
  try { ctx.letterSpacing = '6px'; } catch (e) { /* older canvas */ }
  ctx.fillText(label, 500, y + 30);
  try { ctx.letterSpacing = '4px'; } catch (e) { /* noop */ }
  ctx.font = `bold 19px ${SERIF}`;
  ctx.fillStyle = pal.accent;
  ctx.fillText(sub, 500, y + 59);
  try { ctx.letterSpacing = '0px'; } catch (e) { /* noop */ }
  ctx.restore();

  drawCompassRose(ctx, 108, 118, 62, pal, 0.9);

  // Scale bar, bottom-left.
  ctx.save();
  ctx.translate(46, 946);
  ctx.font = `bold 17px ${SERIF}`;
  ctx.fillStyle = pal.ink; ctx.textAlign = 'center';
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i % 2 ? pal.parchment : pal.ink;
    ctx.fillRect(i * 42, 0, 42, 11);
    ctx.strokeStyle = pal.ink; ctx.lineWidth = 1.6;
    ctx.strokeRect(i * 42, 0, 42, 11);
  }
  ctx.fillStyle = pal.ink;
  ctx.fillText('0        1        2        3 leagues', 84, 30);
  ctx.restore();
}

function drawPanelContent(ctx, world, side, view) {
  const pal = paletteOf(world);
  drawSea(ctx, world, pal);
  drawIsland(ctx, world, pal);
  drawObjects(ctx, world, side, pal, view);
  // Parchment grain + vignette (hash-based, identical on both panels).
  ctx.save();
  ctx.fillStyle = 'rgba(87,69,47,0.10)';
  for (let i = 0; i < 260; i++) {
    const x = hash2(i, 3, 97) * 1000, y = hash2(i, 5, 97) * 1000;
    ctx.fillRect(x, y, 2.2, 2.2);
  }
  const v = ctx.createRadialGradient(500, 500, 430, 500, 500, 760);
  v.addColorStop(0, 'rgba(43,33,24,0)');
  v.addColorStop(1, 'rgba(43,33,24,0.22)');
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, 1000, 1000);
  ctx.restore();
  drawCartouche(ctx, world, side, pal);
}

function drawFrame(ctx, rect, pal) {
  ctx.save();
  ctx.translate(rect.x, rect.y);
  const S = rect.size;
  // Drop shadow + outer brass/ink rules (canvas px, not panel units).
  ctx.shadowColor = 'rgba(43,33,24,0.45)';
  ctx.shadowBlur = 18; ctx.shadowOffsetY = 7;
  ctx.fillStyle = pal.parchment;
  ctx.fillRect(-7, -7, S + 14, S + 14);
  ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.strokeStyle = pal.ink; ctx.lineWidth = 3.4;
  ctx.strokeRect(-7, -7, S + 14, S + 14);
  ctx.strokeStyle = '#a9822f'; ctx.lineWidth = 1.6;
  ctx.strokeRect(-2.5, -2.5, S + 5, S + 5);
  ctx.strokeStyle = pal.ink; ctx.lineWidth = 2.2;
  ctx.strokeRect(0, 0, S, S);
  // Corner rivets.
  for (const [cx, cy] of [[-7, -7], [S + 7, -7], [-7, S + 7], [S + 7, S + 7]]) {
    const g = ctx.createRadialGradient(cx - 2, cy - 2, 1, cx, cy, 8);
    g.addColorStop(0, '#e8cf8f'); g.addColorStop(1, '#8a6b1e');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(cx, cy, 6.5, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = pal.ink; ctx.lineWidth = 1.2; ctx.stroke();
  }
  // Graticule tick labels along the top edge.
  ctx.globalAlpha = 0.75;
  ctx.fillStyle = pal.ink;
  ctx.font = `bold 11px ${SERIF}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const ticks = ['12°', '13°', '14°', '15°', '16°', '17°', '18°', '19°', '20°', '21°'];
  for (let i = 0; i < 10; i++) {
    const x = (i + 0.5) * S / 10;
    ctx.fillRect(x - 0.75, -7, 1.5, 7);
    ctx.fillText(ticks[i], x, 4);
  }
  ctx.globalAlpha = 1;
  ctx.restore();
}

/* ---------------- public: panel ----------------
   Panel content is static per (world, side, labels): sea, island, ~100
   landmarks, grain, cartouche. Redrawing it every frame saturates the
   main thread (measured ~0.65s/frame in software rendering), so each
   panel is rendered once to an offscreen canvas at 2x supersample and
   blitted; only markers/lens/particles draw per frame. The lens samples
   the same cache. Cache lives in a WeakMap keyed by the world object,
   so finished plates are garbage-collected with their charts. */

const panelCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
const CACHE_MARGIN = 24; // display px around the panel for frame + shadow
const CACHE_SS = 2;      // supersample so DPR-2 and the 2x lens stay sharp

function getPanelCache(world, side, view, rect) {
  if (!panelCache || !world || typeof document === 'undefined') return null;
  const labels = !view || !view.settings || view.settings.labels !== false;
  const key = `${isRight(side) ? 'R' : 'L'}|${rect.size}|${labels ? 1 : 0}`;
  let perWorld = panelCache.get(world);
  if (!perWorld) { perWorld = new Map(); panelCache.set(world, perWorld); }
  let entry = perWorld.get(key);
  if (entry) return entry;
  const size = rect.size, m = CACHE_MARGIN;
  const canvas = document.createElement('canvas');
  canvas.width = (size + m * 2) * CACHE_SS;
  canvas.height = (size + m * 2) * CACHE_SS;
  const cctx = canvas.getContext('2d');
  cctx.scale(CACHE_SS, CACHE_SS);
  drawFrame(cctx, { x: m, y: m, size }, paletteOf(world));
  cctx.save();
  cctx.beginPath(); cctx.rect(m, m, size, size); cctx.clip();
  cctx.translate(m, m);
  cctx.scale(size / 1000, size / 1000);
  drawPanelContent(cctx, world, side, view);
  cctx.restore();
  entry = { canvas, size, margin: m, ss: CACHE_SS };
  perWorld.set(key, entry);
  return entry;
}

export function drawPanel(ctx, world, side, view = {}) {
  const rect = rectOf(view, side);
  const cache = getPanelCache(world, side, view, rect);
  if (cache) {
    ctx.drawImage(cache.canvas,
      rect.x - cache.margin, rect.y - cache.margin,
      rect.size + cache.margin * 2, rect.size + cache.margin * 2);
  } else {
    const pal = paletteOf(world);
    drawFrame(ctx, rect, pal);
    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.size, rect.size); ctx.clip();
    ctx.translate(rect.x, rect.y);
    ctx.scale(rect.size / 1000, rect.size / 1000);
    drawPanelContent(ctx, world, side, view);
    ctx.restore();
  }
  drawMarkers(ctx, world, side, view);
}

/* ---------------- markers / lens / particles ---------------- */

function ringRadius(diff) {
  return Math.max(40, Math.min(86, (diff.r ?? 56) * 0.86));
}

function drawFoundRing(ctx, diff, pal, time, reduced, highContrast = false) {
  const r = ringRadius(diff);
  ctx.save();
  ctx.translate(diff.cx, diff.cy);
  // Parchment halo so the ring reads over any art, even at thumbnail size.
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.lineWidth = highContrast ? 23 : 17;
  ctx.strokeStyle = highContrast ? '#ffffff' : 'rgba(246,234,208,0.88)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.lineWidth = highContrast ? 13 : 10;
  ctx.strokeStyle = highContrast ? '#111111' : pal.accent; ctx.stroke();
  if (highContrast) {
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.lineWidth = 5; ctx.strokeStyle = '#ffcf3f'; ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(0, 0, r - 9, 0, Math.PI * 2);
  ctx.lineWidth = 2.6; ctx.strokeStyle = 'rgba(43,33,24,0.65)'; ctx.stroke();
  // Tick badge at upper right.
  const bx = r * 0.72, by = -r * 0.72;
  ctx.beginPath(); ctx.arc(bx, by, 21, 0, Math.PI * 2);
  ctx.fillStyle = '#a9822f'; ctx.fill();
  ctx.lineWidth = 3.4; ctx.strokeStyle = pal.ink; ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(bx - 10, by + 1); ctx.lineTo(bx - 3, by + 8); ctx.lineTo(bx + 11, by - 8);
  ctx.lineWidth = 5.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fdf6df'; ctx.stroke();
  ctx.restore();
}

function drawHintPulse(ctx, diff, pal, time, reduced) {
  const base = ringRadius(diff) + 16;
  const phase = reduced ? 0.5 : (time % 1.15) / 1.15;
  ctx.save();
  ctx.translate(diff.cx, diff.cy);
  for (let k = 0; k < 2; k++) {
    const p = (phase + k * 0.5) % 1;
    ctx.beginPath();
    ctx.arc(0, 0, base + p * 52, 0, Math.PI * 2);
    ctx.lineWidth = 8 - p * 4;
    ctx.strokeStyle = `rgba(169,130,47,${0.95 * (1 - p)})`;
    ctx.setLineDash([16, 11]);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(0, 0, base, 0, Math.PI * 2);
  ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(246,234,208,0.9)'; ctx.stroke();
  ctx.beginPath(); ctx.arc(0, 0, base, 0, Math.PI * 2);
  ctx.lineWidth = 2.6; ctx.strokeStyle = pal.accent2; ctx.stroke();
  ctx.restore();
}

function drawReticle(ctx, reticle, pal) {
  ctx.save();
  ctx.translate(reticle.x, reticle.y);
  ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(246,234,208,0.9)';
  ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 3.6; ctx.strokeStyle = pal.accent2;
  ctx.beginPath(); ctx.arc(0, 0, 44, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 4.4; ctx.lineCap = 'round';
  for (const [x1, y1, x2, y2] of [[0, -62, 0, -34], [0, 34, 0, 62], [-62, 0, -34, 0], [34, 0, 62, 0]]) {
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
  }
  ctx.beginPath(); ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = pal.accent; ctx.fill();
  ctx.restore();
}

function drawRipple(ctx, ripple, pal) {
  const t = Math.min(1, (ripple.t ?? 0) / 0.65);
  if (t >= 1) return;
  ctx.save();
  ctx.translate(ripple.x, ripple.y);
  ctx.globalAlpha = 1 - t;
  ctx.beginPath(); ctx.arc(0, 0, 16 + t * 62, 0, Math.PI * 2);
  ctx.lineWidth = 7 - t * 4; ctx.strokeStyle = pal.accent; ctx.stroke();
  ctx.lineWidth = 6; ctx.lineCap = 'round';
  const m = 15;
  ctx.beginPath();
  ctx.moveTo(-m, -m); ctx.lineTo(m, m);
  ctx.moveTo(m, -m); ctx.lineTo(-m, m);
  ctx.stroke();
  ctx.restore();
}

function drawParticles(ctx, particles, side, pal) {
  for (const p of particles || []) {
    if (p.side != null && isRight(p.side) !== isRight(side)) continue;
    const life = p.maxLife ? Math.max(0, Math.min(1, p.life / p.maxLife)) : 1;
    if (life <= 0) continue;
    const size = (p.size ?? 9) * (0.45 + life * 0.75);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha = Math.min(1, life * 1.6);
    ctx.fillStyle = p.color || (p.kind === 'ink' ? pal.ink : '#c9a24a');
    if (p.kind === 'dot' || p.kind === 'confetti-dot') {
      ctx.beginPath(); ctx.arc(0, 0, size * 0.42, 0, Math.PI * 2); ctx.fill();
    } else if (p.kind === 'confetti') {
      ctx.rotate((p.rot ?? 0) + (1 - life) * 4);
      ctx.fillRect(-size * 0.55, -size * 0.3, size * 1.1, size * 0.6);
    } else { // ink sparkle: four-point star
      ctx.rotate(p.rot ?? 0);
      ctx.beginPath();
      ctx.moveTo(0, -size);
      ctx.quadraticCurveTo(size * 0.16, -size * 0.16, size, 0);
      ctx.quadraticCurveTo(size * 0.16, size * 0.16, 0, size);
      ctx.quadraticCurveTo(-size * 0.16, size * 0.16, -size, 0);
      ctx.quadraticCurveTo(-size * 0.16, -size * 0.16, 0, -size);
      ctx.fill();
    }
    ctx.restore();
  }
}

// 2x magnifier: redraws the panel region under a brass-rimmed circular
// lens (with handle). Drawn in panel space; content is scaled about the
// lens centre so the point under the cursor stays under the cursor.
function drawLens(ctx, world, side, view, pal, rect) {
  const lens = view.lens;
  if (!lens || !(lens.on || lens.active || lens.enabled)) return;
  if (lens.side != null && isRight(lens.side) !== isRight(side)) return;
  const R = lens.radius ?? 168;
  const x = lens.x, y = lens.y;

  ctx.save();
  // Handle (behind rim), angled down-right, kept inside the panel when possible.
  const hx = x + R * 0.68, hy = y + R * 0.68;
  const ex = x + R * 1.28, ey = y + R * 1.28;
  ctx.lineCap = 'round';
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(ex, ey);
  ctx.lineWidth = 34; ctx.strokeStyle = '#5d4226'; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(ex, ey);
  ctx.lineWidth = 22; ctx.strokeStyle = '#7d5a33'; ctx.stroke();
  ctx.beginPath(); ctx.arc(ex, ey, 15, 0, Math.PI * 2);
  ctx.fillStyle = '#a9822f'; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = pal.ink; ctx.stroke();

  // Zoomed content, clipped to the glass.
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.clip();
  ctx.translate(x, y);
  const zoom = lens.zoom ?? 2;
  ctx.scale(zoom, zoom);
  ctx.translate(-x, -y);
  const cache = rect ? getPanelCache(world, side, view, rect) : null;
  if (cache) {
    // Content region of the cached panel, mapped to panel space.
    ctx.drawImage(cache.canvas,
      cache.margin * cache.ss, cache.margin * cache.ss,
      cache.size * cache.ss, cache.size * cache.ss,
      0, 0, 1000, 1000);
  } else {
    drawPanelContent(ctx, world, side, view);
  }
  // Found/hint rings magnify with the chart.
  const diffs = (world && world.differences) || [];
  const found = view.found instanceof Set ? view.found : new Set(view.found || []);
  diffs.forEach((d, i) => { if (found.has(i))
    drawFoundRing(ctx, d, pal, view.time || 0, false, !!(view.settings && view.settings.highContrastRings)); });
  if (view.hintIndex != null && diffs[view.hintIndex] && !found.has(view.hintIndex))
    drawHintPulse(ctx, diffs[view.hintIndex], pal, view.time || 0, false);
  ctx.restore();

  // Glass tint + highlight.
  ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(190,225,220,0.10)'; ctx.fill();
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.clip();
  ctx.rotate(0);
  ctx.beginPath();
  ctx.ellipse(x - R * 0.38, y - R * 0.48, R * 0.52, R * 0.20, -0.65, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.20)'; ctx.fill();
  ctx.restore();

  // Brass rim: dark edge, brass band, bright inner lip, screws.
  ctx.beginPath(); ctx.arc(x, y, R + 13, 0, Math.PI * 2);
  ctx.lineWidth = 5; ctx.strokeStyle = pal.ink; ctx.stroke();
  const rim = ctx.createLinearGradient(x - R, y - R, x + R, y + R);
  rim.addColorStop(0, '#e8cf8f'); rim.addColorStop(0.45, '#a9822f');
  rim.addColorStop(0.75, '#d9b45f'); rim.addColorStop(1, '#7d5f1c');
  ctx.beginPath(); ctx.arc(x, y, R + 6, 0, Math.PI * 2);
  ctx.lineWidth = 15; ctx.strokeStyle = rim; ctx.stroke();
  ctx.beginPath(); ctx.arc(x, y, R - 1, 0, Math.PI * 2);
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(43,33,24,0.8)'; ctx.stroke();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.26;
    const sx = x + Math.cos(a) * (R + 6), sy = y + Math.sin(a) * (R + 6);
    ctx.beginPath(); ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = '#6e5518'; ctx.fill();
    ctx.lineWidth = 1.6; ctx.strokeStyle = pal.ink; ctx.stroke();
  }
  // Centre tick.
  ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(166,58,46,0.75)'; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 15, y); ctx.lineTo(x - 5, y);
  ctx.moveTo(x + 5, y); ctx.lineTo(x + 15, y);
  ctx.moveTo(x, y - 15); ctx.lineTo(x, y - 5);
  ctx.moveTo(x, y + 5); ctx.lineTo(x, y + 15);
  ctx.stroke();
  ctx.restore();
}

export function drawMarkers(ctx, world, side, view = {}) {
  const rect = rectOf(view, side);
  const pal = paletteOf(world);
  const time = view.time || 0;
  const reduced = !!(view.settings && view.settings.reducedMotion);
  const diffs = (world && world.differences) || [];
  const found = view.found instanceof Set ? view.found : new Set(view.found || []);

  ctx.save();
  ctx.beginPath(); ctx.rect(rect.x - 16, rect.y - 16, rect.size + 32, rect.size + 32); ctx.clip();
  ctx.translate(rect.x, rect.y);
  ctx.scale(rect.size / 1000, rect.size / 1000);

  if (view.hintIndex != null && diffs[view.hintIndex] && !found.has(view.hintIndex))
    drawHintPulse(ctx, diffs[view.hintIndex], pal, time, reduced);

  diffs.forEach((d, i) => { if (found.has(i))
    drawFoundRing(ctx, d, pal, time, reduced, !!(view.settings && view.settings.highContrastRings)); });

  for (const r of view.ripples || []) {
    if (r.side != null && isRight(r.side) !== isRight(side)) continue;
    drawRipple(ctx, r, pal);
  }

  if (!view.settings || view.settings.particles !== false)
    drawParticles(ctx, view.particles, side, pal);

  if (view.reticle && view.reticle.visible !== false &&
      (view.reticle.side == null || isRight(view.reticle.side) === isRight(side)))
    drawReticle(ctx, view.reticle, pal);

  drawLens(ctx, world, side, view, pal, rect);
  ctx.restore();
}

/* ---------------- whole-board backdrop ----------------
   Parchment table + faint chart furniture behind/between the panels.
   main.js draws this each frame before the two panels. */

let backdropCache = null;

export function drawBackdrop(ctx, view = {}) {
  if (typeof document !== 'undefined') {
    if (!backdropCache) {
      backdropCache = document.createElement('canvas');
      backdropCache.width = LAYOUT.width * CACHE_SS;
      backdropCache.height = LAYOUT.height * CACHE_SS;
      const bctx = backdropCache.getContext('2d');
      bctx.scale(CACHE_SS, CACHE_SS);
      drawBackdropUncached(bctx);
    }
    ctx.drawImage(backdropCache, 0, 0, LAYOUT.width, LAYOUT.height);
    return;
  }
  drawBackdropUncached(ctx);
}

function drawBackdropUncached(ctx) {
  const W = LAYOUT.width, H = LAYOUT.height;
  const g = ctx.createRadialGradient(640, 360, 200, 640, 420, 950);
  g.addColorStop(0, '#f8eed4');
  g.addColorStop(0.6, '#f3e5c3');
  g.addColorStop(1, '#e2c892');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.fillStyle = 'rgba(87,69,47,0.10)';
  for (let i = 0; i < 700; i++) {
    ctx.fillRect(hash2(i, 9, 131) * W, hash2(i, 11, 131) * H, 2, 2);
  }
  ctx.restore();

  // Engraved double rule around the whole sheet.
  ctx.save();
  ctx.strokeStyle = 'rgba(87,69,47,0.85)';
  ctx.lineWidth = 2.6; ctx.strokeRect(12, 12, W - 24, H - 24);
  ctx.lineWidth = 1; ctx.strokeRect(19, 19, W - 38, H - 38);
  for (const [cx, cy] of [[12, 12], [W - 12, 12], [12, H - 12], [W - 12, H - 12]]) {
    ctx.save(); ctx.translate(cx, cy); ctx.rotate(Math.PI / 4);
    ctx.fillStyle = '#a63a2e'; ctx.fillRect(-6, -6, 12, 12); ctx.restore();
  }
  ctx.restore();

  // Centre gutter: divider rule + small compass rose between the panels.
  ctx.save();
  ctx.strokeStyle = 'rgba(87,69,47,0.55)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([3, 7]);
  ctx.beginPath();
  ctx.moveTo(640, LAYOUT.left.y - 4);
  ctx.lineTo(640, LAYOUT.left.y + LAYOUT.left.size + 4);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
  drawCompassRose(ctx, 640, 376, 21, DEFAULT_PALETTE, 0.95);
}
