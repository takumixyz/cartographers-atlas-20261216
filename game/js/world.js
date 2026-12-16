// world.js — plate generation for The Cartographer's Atlas.
//
// generatePlate(plateDef, seed) -> {
//   plate, seed,
//   objects:      surveyed panel  [{id, kind, label, x, y, s, rot, variant, flip}],
//   rightObjects: printed panel   (same shape; transforms applied,
//                                  removed objects absent, newcomers present),
//   differences:  [{index, type, narration, cx, cy, r, kind, zone}],
//   island:       {blobs, hatches, waves, stipple},
// }
//
// Contract notes for render/state:
// - Panel space is 0..1000 x 0..1000. Object s is its drawn box size.
// - Difference.index is the index into `objects`; newcomer index is -1 and
//   its object exists only in rightObjects. Region (cx, cy, r) is clickable
//   on BOTH panels; centres are >=130 apart and regions sit inside margin 60.
// - A flipped object carries flip:true (and rot negated): render mirrors it
//   around its centre, e.g. translate(x,y); scale(-1,1); draw at origin.
// - Recolour/pattern are variant changes. Variant is 0..5, matching
//   landmarks.js: variant%3 is the colourway (accent/accent2/roof roles),
//   floor(variant/3) is the pattern bit. Recolour rotates the colourway
//   across the warm/cool boundary (accent and roof are both warm in every
//   palette, so a roof->accent rotation can be nearly invisible; crossing
//   to or from the accent2 colourway never is). Pattern flips the
//   pattern bit, keeping the colourway. Swap changes kind at
//   near-identical size/place.
// - island.blobs are wobbly circles {x, y, r, wobble:[{k, amp, phase}]};
//   the landmass is their union. islandFillPath(ctx, world) builds the fill
//   path, islandPath(ctx, world) the true coastline arcs for stroking.
//   island.hatches are short coast ticks [{x1,y1,x2,y2}], island.waves are
//   sea marks [{x,y,s,rot,variant}], island.stipple land dots [{x,y,r}].
// - Deterministic per (plateDef.id, seed): no Date, no Math.random.

import { createRng } from './rng.js';

export const DIFF_TYPES = [
  'remove', 'recolour', 'move', 'resize', 'flip', 'swap', 'pattern', 'newcomer',
];

// Kind table: label for narration, zones it may sit in (land / sea / coast
// straddle / any), size range, swap group (swaps never stay in-group, so the
// silhouette genuinely changes), flip = silhouette is asymmetric enough that
// mirroring reads at a glance, pattern = variant visibly re-patterns it.
const KINDS = {
  lighthouse:      { label: 'lighthouse',     zones: ['coast'],                size: [56, 74], group: 'beacon',   pattern: 'stripes' },
  windmill:        { label: 'windmill',       zones: ['land'],                 size: [56, 74], group: 'building', pattern: 'sails' },
  castle:          { label: 'castle',         zones: ['land'],                 size: [64, 84], group: 'building' },
  tower:           { label: 'tower',          zones: ['land', 'coast'],        size: [54, 72], group: 'building' },
  church:          { label: 'church',         zones: ['land'],                 size: [54, 72], group: 'building' },
  cottage:         { label: 'cottage',        zones: ['land'],                 size: [44, 60], group: 'building', pattern: 'roof' },
  barn:            { label: 'barn',           zones: ['land'],                 size: [46, 62], group: 'building', pattern: 'roof' },
  bridge:          { label: 'bridge',         zones: ['coast', 'land'],        size: [58, 76], group: 'structure' },
  waterwheel:      { label: 'waterwheel',     zones: ['land', 'coast'],        size: [46, 62], group: 'structure', flip: true },
  observatory:     { label: 'observatory',    zones: ['land'],                 size: [56, 74], group: 'building', flip: true },
  pagoda:          { label: 'pagoda',         zones: ['land'],                 size: [58, 76], group: 'building', pattern: 'roofs' },
  pyramid:         { label: 'pyramid',        zones: ['land'],                 size: [56, 74], group: 'monument' },
  obelisk:         { label: 'obelisk',        zones: ['land'],                 size: [48, 64], group: 'monument' },
  statue:          { label: 'statue',         zones: ['land', 'coast'],        size: [48, 64], group: 'monument', flip: true },
  arch:            { label: 'arch',           zones: ['land', 'coast'],        size: [52, 68], group: 'monument' },
  gate:            { label: 'gate',           zones: ['land'],                 size: [52, 68], group: 'monument' },
  'harbour-crane': { label: 'harbour crane',  zones: ['coast'], shore: 'land',                size: [58, 76], group: 'harbour', flip: true },
  dock:            { label: 'dock',           zones: ['coast', 'sea'],         size: [54, 72], group: 'harbour', flip: true },
  ship:            { label: 'ship',           zones: ['sea', 'coast'],         size: [62, 82], group: 'boat', flip: true, pattern: 'sails' },
  sailboat:        { label: 'sailboat',       zones: ['sea', 'coast'],         size: [54, 72], group: 'boat', flip: true, pattern: 'sails' },
  rowboat:         { label: 'rowboat',        zones: ['sea', 'coast'],         size: [44, 60], group: 'boat', flip: true },
  whale:           { label: 'whale',          zones: ['sea'],                  size: [60, 80], group: 'creature', flip: true },
  'sea-serpent':   { label: 'sea serpent',    zones: ['sea'],                  size: [60, 82], group: 'creature', flip: true },
  octopus:         { label: 'octopus',        zones: ['sea', 'coast'],         size: [52, 70], group: 'creature', pattern: 'spots' },
  turtle:          { label: 'turtle',         zones: ['sea', 'coast'],         size: [46, 62], group: 'creature', flip: true, pattern: 'shell markings' },
  'fish-school':   { label: 'fish school',    zones: ['sea', 'coast'],         size: [46, 64], group: 'creature', flip: true, pattern: 'markings' },
  buoy:            { label: 'buoy',           zones: ['sea', 'coast'],         size: [34, 48], group: 'harbour', pattern: 'stripes' },
  anchor:          { label: 'anchor',         zones: ['sea', 'coast'],         size: [38, 52], group: 'harbour' },
  mountain:        { label: 'mountain',       zones: ['land'],                 size: [62, 84], group: 'nature' },
  volcano:         { label: 'volcano',        zones: ['land'],                 size: [62, 84], group: 'nature', pattern: 'lava runnels' },
  pine:            { label: 'pine',           zones: ['land', 'coast'],        size: [38, 54], group: 'tree' },
  oak:             { label: 'oak',            zones: ['land'],                 size: [46, 62], group: 'tree', flip: true },
  palm:            { label: 'palm',           zones: ['land', 'coast'],        size: [48, 64], group: 'tree', flip: true },
  cypress:         { label: 'cypress',        zones: ['land'],                 size: [40, 56], group: 'tree' },
  mushroom:        { label: 'mushroom',       zones: ['land', 'coast'],        size: [36, 52], group: 'nature', pattern: 'spots' },
  crystal:         { label: 'crystal',        zones: ['land', 'coast'],        size: [40, 56], group: 'nature' },
  waterfall:       { label: 'waterfall',      zones: ['land', 'coast'],        size: [52, 70], group: 'nature' },
  cave:            { label: 'cave',           zones: ['land', 'coast'],        size: [48, 64], group: 'nature' },
  tent:            { label: 'tent',           zones: ['land', 'coast'],        size: [44, 60], group: 'camp', pattern: 'canvas' },
  campfire:        { label: 'campfire',       zones: ['land', 'coast'],        size: [36, 50], group: 'camp' },
  well:            { label: 'well',           zones: ['land'],                 size: [38, 52], group: 'camp' },
  fountain:        { label: 'fountain',       zones: ['land'],                 size: [48, 64], group: 'structure' },
  'market-stall':  { label: 'market stall',   zones: ['land', 'coast'],        size: [48, 64], group: 'building', pattern: 'awning' },
  cart:            { label: 'cart',           zones: ['land'],                 size: [42, 58], group: 'camp', flip: true },
  balloon:         { label: 'balloon',        zones: ['any'],                  size: [54, 72], group: 'sky', pattern: 'panels' },
  kite:            { label: 'kite',           zones: ['any'],                  size: [40, 56], group: 'sky', flip: true, pattern: 'tail ribbons' },
  'compass-rose':  { label: 'compass rose',   zones: ['sea'],                  size: [58, 78], group: 'emblem' },
  'sun-face':      { label: 'sun face',       zones: ['sea'],                  size: [54, 72], group: 'emblem' },
  moon:            { label: 'moon',           zones: ['sea'],                  size: [44, 60], group: 'emblem', flip: true },
  'star-chart':    { label: 'star chart',     zones: ['sea'],                  size: [48, 64], group: 'emblem', pattern: 'constellations' },
  'treasure-chest': { label: 'treasure chest', zones: ['land', 'coast'],       size: [42, 58], group: 'treasure' },
  key:             { label: 'key',            zones: ['land', 'sea', 'coast'], size: [40, 54], group: 'treasure', flip: true, recolour: false },
  crown:           { label: 'crown',          zones: ['land', 'sea', 'coast'], size: [40, 54], group: 'treasure' },
  bell:            { label: 'bell',           zones: ['land'],                 size: [42, 58], group: 'emblem' },
  hourglass:       { label: 'hourglass',      zones: ['land', 'sea', 'coast'], size: [38, 52], group: 'emblem' },
  telescope:       { label: 'telescope',      zones: ['land', 'coast'],        size: [44, 60], group: 'emblem', flip: true },
  globe:           { label: 'globe',          zones: ['land'],                 size: [48, 64], group: 'emblem', pattern: 'coastlines' },
  quill:           { label: 'quill',          zones: ['land', 'sea', 'coast'], size: [40, 54], group: 'emblem', flip: true },
  scroll:          { label: 'scroll',         zones: ['land', 'sea', 'coast'], size: [42, 56], group: 'emblem', pattern: 'script' },
  cactus:          { label: 'cactus',         zones: ['land', 'coast'],        size: [40, 56], group: 'nature', flip: true },
  iceberg:         { label: 'iceberg',        zones: ['sea'],                  size: [54, 74], group: 'nature', flip: true },
  column:          { label: 'column',         zones: ['land', 'coast'],        size: [44, 60], group: 'monument' },
  lantern:         { label: 'lantern',        zones: ['coast', 'land'],        size: [38, 52], group: 'harbour', pattern: 'glow' },
  signpost:        { label: 'signpost',       zones: ['land'],                 size: [40, 54], group: 'camp', flip: true },
  beehive:         { label: 'beehive',        zones: ['land'],                 size: [38, 52], group: 'camp', pattern: 'stripes' },
};

const KIND_ENTRIES = Object.entries(KINDS);
export const LANDMARK_LABELS = Object.fromEntries(
  KIND_ENTRIES.map(([kind, def]) => [kind, def.label]),
);
export const FLIPPABLE = new Set(
  KIND_ENTRIES.filter(([, d]) => d.flip).map(([k]) => k),
);
export const PATTERNABLE = new Set(
  KIND_ENTRIES.filter(([, d]) => d.pattern).map(([k]) => k),
);
export const KIND_ZONES = Object.fromEntries(
  KIND_ENTRIES.map(([kind, def]) => [kind, def.zones.slice()]),
);

const dist = (ax, ay, bx, by) => Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Cumulative weight table for allocation-free weighted picks in hot loops.
function weightTable(pairs) {
  const values = [];
  const cum = [];
  let total = 0;
  for (const [value, weight] of pairs) {
    if (!(weight > 0)) continue;
    total += weight;
    values.push(value);
    cum.push(total);
  }
  return { values, cum, total };
}
function pickTable(rng, table) {
  const roll = rng() * table.total;
  let lo = 0;
  let hi = table.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (table.cum[mid] <= roll) lo = mid + 1;
    else hi = mid;
  }
  return table.values[lo];
}

// ---------------------------------------------------------------- island ---

function blobRadiusAt(blob, theta) {
  let m = 1;
  for (const w of blob.wobble) m += w.amp * Math.sin(w.k * theta + w.phase);
  return blob.r * m;
}

/** Signed land depth: >0 inland (units from coast), <0 out at sea. */
export function islandDepth(world, x, y) {
  const blobs = world.island ? world.island.blobs : world.blobs;
  let best = -Infinity;
  for (const blob of blobs) {
    const dx = x - blob.x;
    const dy = y - blob.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    const depth = blobRadiusAt(blob, Math.atan2(dy, dx)) - d;
    if (depth > best) best = depth;
  }
  return best;
}

export function isLand(world, x, y) {
  return islandDepth(world, x, y) > 0;
}

function makeIsland(rng, plate) {
  const params = plate.island || {};
  const blobCount = clamp(Math.round(params.blobs || 4), 2, 7);
  const coast = clamp(params.coast ?? 0.1, 0, 0.22);
  const targetLand = clamp(params.land ?? 0.45, 0.3, 0.6);

  const blobs = [];
  let cx = 500 + rng.range(-70, 70);
  let cy = 500 + rng.range(-70, 70);
  for (let i = 0; i < blobCount; i++) {
    const r = i === 0 ? rng.range(270, 330) : rng.range(140, 230);
    blobs.push({
      x: Math.round(cx),
      y: Math.round(cy),
      r: Math.round(r),
      wobble: [
        { k: 3, amp: coast * 0.55, phase: rng.range(0, Math.PI * 2) },
        { k: 5, amp: coast * 0.35, phase: rng.range(0, Math.PI * 2) },
        { k: 8, amp: coast * 0.2, phase: rng.range(0, Math.PI * 2) },
      ],
    });
    // Chain the next blob off this one so the union reads as one island
    // (with bays and peninsulas), drifting back toward the panel centre.
    const angle = rng.range(0, Math.PI * 2);
    const step = r * rng.range(0.72, 1.02);
    cx = clamp(cx + Math.cos(angle) * step + (500 - cx) * 0.35, 210, 790);
    cy = clamp(cy + Math.sin(angle) * step + (500 - cy) * 0.35, 210, 790);
  }

  // Scale radii until the sampled land fraction matches the plate's target,
  // keeping every blob's wobbly edge inside the panel with a sea margin.
  const island = { blobs };
  for (let iter = 0; iter < 5; iter++) {
    let landCells = 0;
    const N = 40;
    for (let gy = 0; gy < N; gy++) {
      for (let gx = 0; gx < N; gx++) {
        if (islandDepth(island, (gx + 0.5) * 25, (gy + 0.5) * 25) > 0) landCells++;
      }
    }
    const frac = landCells / (N * N);
    if (Math.abs(frac - targetLand) < 0.015) break;
    const scale = clamp(Math.sqrt(targetLand / Math.max(frac, 0.02)), 0.82, 1.22);
    for (const blob of blobs) {
      const room = Math.min(blob.x, 1000 - blob.x, blob.y, 1000 - blob.y) - 34;
      blob.r = Math.round(clamp(blob.r * scale, 84, Math.min(410, room / 1.12)));
    }
  }
  return island;
}

/** Closed wobbly-blob subpaths; filling them paints the landmass union. */
export function islandFillPath(ctx, world) {
  ctx.beginPath();
  for (const blob of world.island.blobs) {
    const steps = 96;
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      const r = blobRadiusAt(blob, theta);
      const x = blob.x + Math.cos(theta) * r;
      const y = blob.y + Math.sin(theta) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}

/** True coastline only (boundary arcs not buried inside a neighbouring
 *  blob) as open subpaths, ready for ctx.stroke(). */
export function islandPath(ctx, world) {
  ctx.beginPath();
  for (const blob of world.island.blobs) {
    const steps = 180;
    let pen = false;
    for (let i = 0; i <= steps; i++) {
      const theta = (i / steps) * Math.PI * 2;
      const r = blobRadiusAt(blob, theta);
      const x = blob.x + Math.cos(theta) * r;
      const y = blob.y + Math.sin(theta) * r;
      // On the outer coast unless another blob swallows this point.
      if (islandDepth(world, x, y) >= -1.5) {
        if (!pen) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        pen = true;
      } else {
        pen = false;
      }
    }
  }
}

function coastHatches(rng, island) {
  const hatches = [];
  const hatchCells = new Set();
  for (const blob of island.blobs) {
    const steps = 110;
    for (let i = 0; i < steps; i++) {
      const theta = (i / steps) * Math.PI * 2 + rng.range(-0.02, 0.02);
      const r = blobRadiusAt(blob, theta);
      const x = blob.x + Math.cos(theta) * r;
      const y = blob.y + Math.sin(theta) * r;
      if (islandDepth(island, x, y) < -1.5) continue; // buried arc
      const cellKey = `${Math.round(x / 30)},${Math.round(y / 30)}`;
      if (hatchCells.has(cellKey)) continue;
      hatchCells.add(cellKey);
      const inner = 9 + rng.range(0, 5);
      const outer = inner + 11 + rng.range(0, 7);
      hatches.push({
        x1: Math.round(x + Math.cos(theta) * inner),
        y1: Math.round(y + Math.sin(theta) * inner),
        x2: Math.round(x + Math.cos(theta) * outer),
        y2: Math.round(y + Math.sin(theta) * outer),
      });
      if (hatches.length >= 170) return hatches;
    }
  }
  return hatches;
}

// ------------------------------------------------------------- placement ---

function fitsAt(island, kind, x, y, s) {
  const def = KINDS[kind];
  const zones = def.zones;
  if (zones.includes('any')) return true;
  const depth = islandDepth(island, x, y);
  if (zones.includes('land') && depth >= s * 0.16) return true;
  if (zones.includes('sea') && depth <= -s * 0.16) return true;
  if (zones.includes('coast')) {
    // Shore bias: sea kinds may touch the beach but not sit inland, land
    // kinds may lean over the water but not stand in it; true coast kinds
    // (lighthouse, dock, bridge) may straddle the line.
    const shore = def.shore || (zones[0] === 'coast' ? 'either' : zones[0]);
    if (shore === 'sea' && depth <= s * 0.12 && depth >= -s * 0.55) return true;
    if (shore === 'land' && depth >= -s * 0.12 && depth <= s * 0.55) return true;
    if (shore === 'either' && Math.abs(depth) <= s * 0.4) return true;
  }
  return false;
}

function zoneAt(island, x, y) {
  const depth = islandDepth(island, x, y);
  if (depth > 34) return 'land';
  if (depth < -34) return 'sea';
  return 'coast';
}

function makeObject(rng, kind, x, y, s) {
  return {
    id: -1,
    kind,
    label: KINDS[kind].label,
    x: Math.round(x),
    y: Math.round(y),
    s: Math.round(s),
    rot: Math.round(rng.range(-0.12, 0.12) * 1000) / 1000,
    variant: rng.int(0, 5),
    flip: false,
  };
}

/**
 * Pick a kind that can sit at (x, y) and satisfies `predicate`, preferring
 * the plate's vocabulary weights; falls back to the full kind table so a
 * restrictive vocab can never make a difference type impossible.
 */
function pickKindAt(rng, vocab, island, x, y, predicate = () => true) {
  for (const useVocab of [true, false]) {
    const candidates = [];
    for (const [kind, def] of KIND_ENTRIES) {
      if (!predicate(kind, def)) continue;
      const weight = vocab[kind] || 0;
      if (useVocab && weight <= 0) continue;
      if (!fitsAt(island, kind, x, y, def.size[0])) continue;
      candidates.push([kind, useVocab ? weight : 0.6]);
    }
    if (candidates.length) return pickTable(rng, weightTable(candidates));
  }
  return null;
}

function sizeFor(rng, kind) {
  const [lo, hi] = KINDS[kind].size;
  return rng.range(lo, hi);
}

// Difference anchors: a jittered, relaxed 5x5 lattice. Starting from the
// lattice guarantees 19 anchors can keep >=146 spacing inside the margin;
// jitter + relaxation stops the layout reading as a grid.
function makeAnchors(rng, count) {
  const lattice = [];
  for (const y of [150, 320, 490, 660, 830]) {
    for (const x of [150, 320, 490, 660, 830]) lattice.push({ x, y });
  }
  // Maximin selection with noise: spread over the whole panel, not clustered.
  const chosen = [lattice.splice(rng.int(0, lattice.length - 1), 1)[0]];
  while (chosen.length < count && lattice.length) {
    let bestIdx = 0;
    let bestScore = -Infinity;
    for (let i = 0; i < lattice.length; i++) {
      const minD = Math.min(...chosen.map((c) => dist(c.x, c.y, lattice[i].x, lattice[i].y)));
      const score = minD + rng.range(0, 95);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    chosen.push(lattice.splice(bestIdx, 1)[0]);
  }

  for (let attempt = 0; attempt < 24; attempt++) {
    const jitter = 36 * Math.pow(0.82, attempt);
    const pts = chosen.map((p) => ({
      x: clamp(p.x + rng.range(-jitter, jitter), 126, 874),
      y: clamp(p.y + rng.range(-jitter, jitter), 126, 874),
    }));
    for (let iter = 0; iter < 260; iter++) {
      let worst = Infinity;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = dist(pts[i].x, pts[i].y, pts[j].x, pts[j].y);
          if (d < worst) worst = d;
          if (d < 148 && d > 0.01) {
            const push = ((148 - d) / 2) * 0.72;
            const ux = (pts[j].x - pts[i].x) / d;
            const uy = (pts[j].y - pts[i].y) / d;
            pts[i].x = clamp(pts[i].x - ux * push, 126, 874);
            pts[i].y = clamp(pts[i].y - uy * push, 126, 874);
            pts[j].x = clamp(pts[j].x + ux * push, 126, 874);
            pts[j].y = clamp(pts[j].y + uy * push, 126, 874);
          }
        }
      }
      if (worst >= 147) break;
    }
    let minD = Infinity;
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        minD = Math.min(minD, dist(pts[i].x, pts[i].y, pts[j].x, pts[j].y));
      }
    }
    if (minD >= 142) {
      return pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
    }
  }
  // Lattice points themselves (spacing 170) always satisfy the contract.
  return chosen.map((p) => ({ x: p.x, y: p.y }));
}

// Balanced type bag: every type appears at least once (diffs >= 8 on all
// plates), extras dealt round-robin in a shuffled order.
function makeTypeBag(rng, count) {
  const bag = DIFF_TYPES.slice();
  const order = rng.shuffle(DIFF_TYPES);
  let i = 0;
  while (bag.length < count) bag.push(order[i++ % order.length]);
  return rng.shuffle(bag.slice(0, count));
}

function samplePosition(rng, island, kind, blobTables) {
  const zones = KINDS[kind].zones;
  const roll = rng();
  if (zones.includes('coast') && (zones.length === 1 || roll < 0.45)) {
    const blob = pickTable(rng, blobTables.byRadius);
    const theta = rng.range(0, Math.PI * 2);
    const r = blobRadiusAt(blob, theta) + rng.range(-20, 20);
    return { x: blob.x + Math.cos(theta) * r, y: blob.y + Math.sin(theta) * r };
  }
  if (zones.includes('land') && !zones.includes('sea')) {
    const blob = pickTable(rng, blobTables.byArea);
    const theta = rng.range(0, Math.PI * 2);
    const r = blob.r * Math.sqrt(rng()) * 0.98;
    return { x: blob.x + Math.cos(theta) * r, y: blob.y + Math.sin(theta) * r };
  }
  return { x: rng.range(56, 944), y: rng.range(56, 944) };
}

function placeFillers(rng, plate, island, objects, newcomerAnchors, target, blobTables) {
  const vocabTable = weightTable(Object.entries(plate.vocab || {}));
  const kindCounts = {};
  for (const o of objects) kindCounts[o.kind] = (kindCounts[o.kind] || 0) + 1;
  const kindCap = Math.max(7, Math.round(target * 0.15));
  // Spatial grid (cell > max spacing reach) for neighbour checks.
  const grid = new Map();
  const gridAdd = (o) => {
    const key = `${Math.floor(o.x / 110)},${Math.floor(o.y / 110)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(o);
  };
  for (const o of objects) gridAdd(o);
  let attempts = 0;
  while (objects.length < target && attempts < 14000) {
    attempts++;
    const spacing = attempts < 2600 ? 0.6 : attempts < 6000 ? 0.54 : 0.48;
    let kind = pickTable(rng, vocabTable);
    for (let repick = 0; repick < 6 && (kindCounts[kind] || 0) >= kindCap; repick++) {
      kind = pickTable(rng, vocabTable);
    }
    if (!KINDS[kind]) continue;
    const s = sizeFor(rng, kind);
    const { x, y } = samplePosition(rng, island, kind, blobTables);
    if (x < 52 || x > 948 || y < 52 || y > 948) continue;
    if (!fitsAt(island, kind, x, y, s)) continue;
    // Keep newcomer spots empty-ish on the surveyed panel so the arrival
    // reads clearly on the printed one.
    if (newcomerAnchors.some((a) => dist(a.x, a.y, x, y) < 84)) continue;
    let clear = true;
    const gx = Math.floor(x / 110);
    const gy = Math.floor(y / 110);
    for (let cx = gx - 1; cx <= gx + 1 && clear; cx++) {
      for (let cy = gy - 1; cy <= gy + 1 && clear; cy++) {
        const cell = grid.get(`${cx},${cy}`);
        if (!cell) continue;
        for (const o of cell) {
          if (dist(o.x, o.y, x, y) < (o.s + s) * spacing) {
            clear = false;
            break;
          }
        }
      }
    }
    if (!clear) continue;
    const placed = makeObject(rng, kind, x, y, s);
    objects.push(placed);
    gridAdd(placed);
    kindCounts[kind] = (kindCounts[kind] || 0) + 1;
  }
  return objects.length >= Math.min(target, 72);
}

// ------------------------------------------------------------- narration ---

function compassWord(dx, dy) {
  const angle = Math.atan2(-dy, dx); // y grows downward; north is -y
  const sectors = ['east', 'northeast', 'north', 'northwest',
    'west', 'southwest', 'south', 'southeast'];
  const idx = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
  return sectors[idx];
}

function article(label) {
  return /^[aeiou]/i.test(label) ? 'an' : 'a';
}

function narrate(rng, type, ctx) {
  const { label, newLabel, x, y, zone, moveDx, moveDy, grew, kind } = ctx;
  const dir = compassWord(x - 500, y - 500);
  const where = zone === 'sea'
    ? `in the ${dir} waters`
    : zone === 'coast'
      ? `on the ${dir} shore`
      : `inland to the ${dir}`;
  const zoneNoun = zone === 'sea' ? 'waters' : zone === 'coast' ? 'shore' : 'hills';
  const verb = zone === 'sea' ? 'floats' : 'stands';

  switch (type) {
    case 'remove':
      return rng.pick([
        `the ${label} ${where} was left off the printed chart`,
        `no ${label} marks the ${dir} ${zoneNoun} now`,
        `the engraver dropped the ${label} ${where}`,
      ]);
    case 'newcomer':
      if (kind === 'whale') return `a whale surfaced off the ${dir} shoal`;
      if (kind === 'sea-serpent') return `a sea serpent reared up in the ${dir} waters`;
      return rng.pick([
        `${article(label)} ${label} appeared ${where}`,
        `the printed chart gains ${article(label)} ${label} ${where}`,
        `${article(label)} ${label} ${verb} ${where} that no surveyor saw`,
      ]);
    case 'recolour':
      return rng.pick([
        `the ${label} ${where} was repainted in fresh colours`,
        `the ${label} wears new colours in print`,
      ]);
    case 'pattern': {
      const noun = KINDS[kind].pattern || 'pattern';
      const losable = ['stripes', 'spots', 'sails', 'panels', 'constellations',
        'lava runnels', 'shell markings', 'tail ribbons'].includes(noun);
      return rng.pick([
        ...(losable ? [`the ${label} lost its ${noun}`] : []),
        `the ${label}'s ${noun} changed in the printing`,
        `the ${label} ${where} was re-patterned`,
      ]);
    }
    case 'move': {
      const moveDir = compassWord(moveDx, moveDy);
      return rng.pick([
        `the ${label} drifted ${moveDir} from its surveyed place`,
        `the ${label} ${where} sits ${moveDir} of where it was surveyed`,
      ]);
    }
    case 'resize':
      return grew
        ? rng.pick([
            `the ${label} ${where} looms larger than any surveyor drew it`,
            `the ${label} grew in the printing`,
          ])
        : rng.pick([
            `the ${label} ${where} shrank in the printing`,
            `the ${label} is smaller than surveyed`,
          ]);
    case 'flip':
      return rng.pick([
        `the ${label} ${where} faces the other way`,
        `the ${label} was printed mirror-wise`,
      ]);
    case 'swap':
      return rng.pick([
        `${article(newLabel)} ${newLabel} ${verb} where the ${label} was surveyed`,
        `the ${label} ${where} became ${article(newLabel)} ${newLabel} in print`,
      ]);
    default:
      return `the ${label} ${where} changed in the printing`;
  }
}

// -------------------------------------------------------------- generate ---

function generateAttempt(rng, plate, seed) {
  const vocab = plate.vocab || {};
  const island = makeIsland(rng.fork('island'), plate);
  const blobTables = {
    byRadius: weightTable(island.blobs.map((b) => [b, b.r])),
    byArea: weightTable(island.blobs.map((b) => [b, b.r * b.r])),
  };
  const diffCount = plate.diffs;
  const anchors = makeAnchors(rng.fork('anchors'), diffCount);
  const types = makeTypeBag(rng.fork('types'), diffCount);

  // Difference targets sit on anchors; newcomers reserve an empty anchor.
  const targetRng = rng.fork('targets');
  const targetKindCounts = {};
  const plans = anchors.map((anchor, i) => {
    const type = types[i];
    const typeOk = type === 'flip'
      ? (kind) => FLIPPABLE.has(kind)
      : type === 'pattern'
        ? (kind) => PATTERNABLE.has(kind)
        : type === 'recolour'
          ? (kind) => KINDS[kind].recolour !== false
          : () => true;
    const predicate = (kind) => typeOk(kind) && (targetKindCounts[kind] || 0) < 2;
    const kind = pickKindAt(targetRng, vocab, island, anchor.x, anchor.y, predicate)
      || pickKindAt(targetRng, vocab, island, anchor.x, anchor.y);
    if (!kind) return null;
    let s = sizeFor(targetRng, kind);
    // Shrink toward the kind's floor until the silhouette sits in its zone.
    while (s > KINDS[kind].size[0] && !fitsAt(island, kind, anchor.x, anchor.y, s)) {
      s -= 3;
    }
    targetKindCounts[kind] = (targetKindCounts[kind] || 0) + 1;
    const object = makeObject(targetRng, kind, anchor.x, anchor.y, s);
    return { anchor, type, kind, object, zone: zoneAt(island, anchor.x, anchor.y) };
  });
  if (plans.some((p) => !p)) return null;
  // A flip/pattern plan whose kind fell back to an ineligible kind would be
  // an invisible difference; reject the attempt rather than ship it.
  for (const plan of plans) {
    if (plan.type === 'flip' && !FLIPPABLE.has(plan.kind)) return null;
    if (plan.type === 'pattern' && !PATTERNABLE.has(plan.kind)) return null;
    if (plan.type === 'recolour' && KINDS[plan.kind].recolour === false) return null;
  }

  const newcomerAnchors = plans.filter((p) => p.type === 'newcomer').map((p) => p.anchor);
  const objects = plans.filter((p) => p.type !== 'newcomer').map((p) => p.object);
  const density = clamp(Math.round((plate.island && plate.island.density) || 88), 76, 104);
  const target = clamp(density + rng.int(-4, 4), 74, 106);
  if (!placeFillers(rng.fork('fillers'), plate, island, objects, newcomerAnchors, target, blobTables)) {
    return null;
  }

  // Shuffle so difference targets are not simply the first objects, then
  // assign stable ids (rightObjects copies keep the surveyed id).
  const shuffled = rng.fork('order').shuffle(objects);
  shuffled.forEach((o, i) => { o.id = i; });
  const indexOf = new Map(shuffled.map((o, i) => [o, i]));

  // Apply transforms to build the printed panel.
  const diffRng = rng.fork('transforms');
  const rightById = new Map(shuffled.map((o) => [o.id, { ...o }]));
  const differences = [];
  const fixedCentres = []; // region centres already committed (moves check these)
  let newcomerOrdinal = 0;

  // Non-move plans first so move candidates can check against final centres.
  const orderedPlans = [
    ...plans.filter((p) => p.type !== 'move'),
    ...plans.filter((p) => p.type === 'move'),
  ];

  for (const plan of orderedPlans) {
    const { anchor, type, kind, zone } = plan;
    const base = plan.object;
    const right = type === 'newcomer' ? { ...base } : rightById.get(base.id);
    let cx = anchor.x;
    let cy = anchor.y;
    let r = clamp(Math.round(base.s * 0.78), 52, 68);
    let narrationCtx = { label: base.label, x: anchor.x, y: anchor.y, zone, kind };

    switch (type) {
      case 'remove':
        rightById.delete(base.id);
        break;
      case 'newcomer':
        right.id = shuffled.length + newcomerOrdinal++;
        rightById.set(right.id, right);
        break;
      case 'recolour': {
        const cyc = base.variant % 3;
        const patBit = base.variant - cyc;
        const nextCyc = cyc === 1 ? (diffRng.chance(0.5) ? 0 : 2) : 1;
        right.variant = patBit + nextCyc;
        break;
      }
      case 'pattern':
        right.variant = (base.variant + 3) % 6;
        break;
      case 'flip':
        right.flip = true;
        right.rot = -base.rot;
        break;
      case 'resize': {
        const grew = base.s >= 64 ? false : base.s <= 50 ? true : diffRng.chance(0.5);
        right.s = Math.round(base.s * (grew ? 1.35 : 0.7));
        r = clamp(Math.round(Math.max(base.s, right.s) * 0.78), 52, 68);
        narrationCtx = { ...narrationCtx, grew };
        break;
      }
      case 'swap': {
        const swapKind = pickKindAt(diffRng, vocab, island, anchor.x, anchor.y,
          (k, def) => k !== kind && def.group !== KINDS[kind].group);
        if (!swapKind) return null;
        right.kind = swapKind;
        right.label = KINDS[swapKind].label;
        right.s = clamp(Math.round(base.s * diffRng.range(0.92, 1.08)), 36, 88);
        right.variant = diffRng.int(0, 5);
        narrationCtx = { ...narrationCtx, newLabel: right.label };
        break;
      }
      case 'move': {
        let placed = null;
        for (let tries = 0; tries < 90 && !placed; tries++) {
          // Bias half the tries toward the panel centre: margin-safe moves.
          const toCentre = Math.atan2(500 - anchor.y, 500 - anchor.x);
          const angle = tries % 2 === 0
            ? toCentre + diffRng.range(-1.15, 1.15)
            : diffRng.range(0, Math.PI * 2);
          const travel = diffRng.range(58, 86);
          const nx = anchor.x + Math.cos(angle) * travel;
          const ny = anchor.y + Math.sin(angle) * travel;
          if (nx < 64 || nx > 936 || ny < 64 || ny > 936) continue;
          if (!fitsAt(island, kind, nx, ny, base.s)) continue;
          if (newcomerAnchors.some((a) => dist(a.x, a.y, nx, ny) < 78)) continue;
          let clear = true;
          for (const o of shuffled) {
            if (o === base) continue;
            if (dist(o.x, o.y, nx, ny) < (o.s + base.s) * 0.52) { clear = false; break; }
          }
          if (!clear) continue;
          const mcx = (anchor.x + nx) / 2;
          const mcy = (anchor.y + ny) / 2;
          const mr = clamp(Math.ceil(travel / 2 + base.s * 0.55), 54, 82);
          if (mcx - mr < 62 || mcx + mr > 938 || mcy - mr < 62 || mcy + mr > 938) continue;
          // Centre spacing against committed centres and untouched anchors;
          // later moves re-check against this centre, so all pairs hold.
          const others = [
            ...fixedCentres,
            ...plans.filter((p) => p !== plan).map((p) => p.anchor),
          ];
          if (others.some((c) => dist(c.x, c.y, mcx, mcy) < 134)) continue;
          placed = { nx, ny, mcx, mcy, mr };
        }
        if (!placed) return null;
        right.x = Math.round(placed.nx);
        right.y = Math.round(placed.ny);
        cx = Math.round(placed.mcx);
        cy = Math.round(placed.mcy);
        r = placed.mr;
        narrationCtx = {
          ...narrationCtx,
          moveDx: placed.nx - anchor.x,
          moveDy: placed.ny - anchor.y,
        };
        break;
      }
      default:
        return null;
    }

    fixedCentres.push({ x: cx, y: cy });
    differences.push({
      index: type === 'newcomer' ? -1 : indexOf.get(base),
      type,
      narration: narrate(diffRng, type, narrationCtx),
      cx,
      cy,
      r,
      kind: type === 'swap' ? right.kind : kind,
      zone,
    });
  }

  const rightObjects = [...rightById.values()];

  // Sea/land decoration, kept clear of objects so it never reads as a diff.
  const decorRng = rng.fork('decor');
  island.hatches = coastHatches(decorRng, island);
  island.waves = [];
  for (let tries = 0; tries < 900 && island.waves.length < 34; tries++) {
    const x = decorRng.range(46, 954);
    const y = decorRng.range(46, 954);
    if (islandDepth(island, x, y) > -42) continue;
    if (shuffled.some((o) => dist(o.x, o.y, x, y) < 56)) continue;
    if (island.waves.some((w) => dist(w.x, w.y, x, y) < 68)) continue;
    island.waves.push({
      x: Math.round(x), y: Math.round(y),
      s: Math.round(decorRng.range(26, 44)),
      rot: Math.round(decorRng.range(-0.14, 0.14) * 1000) / 1000,
      variant: decorRng.int(0, 3),
    });
  }
  island.stipple = [];
  for (let tries = 0; tries < 900 && island.stipple.length < 64; tries++) {
    const blob = pickTable(decorRng, blobTables.byArea);
    const theta = decorRng.range(0, Math.PI * 2);
    const rr = blob.r * Math.sqrt(decorRng()) * 0.94;
    const x = blob.x + Math.cos(theta) * rr;
    const y = blob.y + Math.sin(theta) * rr;
    if (islandDepth(island, x, y) < 26) continue;
    if (shuffled.some((o) => dist(o.x, o.y, x, y) < 40)) continue;
    if (island.stipple.some((d) => dist(d.x, d.y, x, y) < 44)) continue;
    island.stipple.push({
      x: Math.round(x), y: Math.round(y),
      r: Math.round(decorRng.range(2, 4.5) * 10) / 10,
    });
  }

  const world = {
    plate,
    seed,
    objects: shuffled,
    rightObjects,
    differences,
    island,
  };
  return validateWorld(world, plate) ? world : null;
}

function validateWorld(world, plate) {
  const { objects, rightObjects, differences } = world;
  if (objects.length < 70 || objects.length > 110) return false;
  if (rightObjects.length < 70 || rightObjects.length > 110) return false;
  if (differences.length !== plate.diffs) return false;
  const removes = differences.filter((d) => d.type === 'remove').length;
  const newcomers = differences.filter((d) => d.type === 'newcomer').length;
  if (rightObjects.length !== objects.length - removes + newcomers) return false;
  for (const d of differences) {
    if (d.r < 46) return false;
    if (d.cx - d.r < 60 || d.cx + d.r > 940) return false;
    if (d.cy - d.r < 60 || d.cy + d.r > 940) return false;
    if (d.type !== 'newcomer' && (d.index < 0 || d.index >= objects.length)) return false;
    if (!d.narration) return false;
  }
  for (let i = 0; i < differences.length; i++) {
    for (let j = i + 1; j < differences.length; j++) {
      const a = differences[i];
      const b = differences[j];
      if (dist(a.cx, a.cy, b.cx, b.cy) < 130) return false;
    }
  }
  return true;
}

/**
 * Generate one plate. Deterministic per (plateDef.id, seed). Internally
 * retries with derived sub-seeds if a layout breaks a contract rule (move
 * spacing, filler density), so callers always get a valid world.
 */
export function generatePlate(plateDef, seed) {
  const base = createRng(`${plateDef.id}:${seed}`);
  for (let attempt = 0; attempt < 80; attempt++) {
    const world = generateAttempt(base.fork(`attempt-${attempt}`), plateDef, seed);
    if (world) return world;
  }
  throw new Error(`generatePlate: no valid layout for ${plateDef.id} seed ${seed}`);
}

/** Object list for one panel: 'left'/'surveyed' or 'right'/'printed'. */
export function applySide(world, side) {
  return side === 'right' || side === 'printed' || side === 1
    ? world.rightObjects
    : world.objects;
}

export default generatePlate;
