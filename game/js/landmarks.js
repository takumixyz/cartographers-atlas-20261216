// landmarks.js — The Cartographer's Atlas landmark art library.
// Flat-vector canvas illustrations in a parchment-map style: ink outlines,
// flat fills, bold silhouettes readable at ~22px on screen.
//
// Contract (SPEC.md): drawLandmark(ctx, kind, x, y, s, rot, pal, variant)
// draws centred at (x, y) in a roughly s x s box. pal fields:
//   parchment, sea, seaDeep, land, landEdge, ink, accent, accent2, roof,
//   foliage.
// variant semantics (differences rely on these being clearly visible):
//   variant % 3        -> colourway: rotates accent / accent2 / roof through
//                         the primary, secondary and roof roles, and tints
//                         foliage toward accent / accent2. So variant+1 is a
//                         full recolour of every landmark.
//   floor(variant/3)%2 -> pattern flip: stripes<->plain, spots<->stripes,
//                         band counts, awning/balloon/sail patterns, etc.
//                         So variant+3 keeps the colourway, flips pattern.
// Pure canvas 2D, no imports, no network. ctx state is saved/restored.

export const LANDMARK_KINDS = [
  'lighthouse', 'windmill', 'castle', 'tower', 'church', 'cottage', 'barn',
  'bridge', 'waterwheel', 'observatory', 'pagoda', 'pyramid', 'obelisk',
  'statue', 'arch', 'gate', 'harbour-crane', 'dock', 'ship', 'sailboat',
  'rowboat', 'whale', 'sea-serpent', 'octopus', 'turtle', 'fish-school',
  'buoy', 'anchor', 'mountain', 'volcano', 'pine', 'oak', 'palm', 'cypress',
  'mushroom', 'crystal', 'waterfall', 'cave', 'tent', 'campfire', 'well',
  'fountain', 'market-stall', 'cart', 'balloon', 'kite', 'compass-rose',
  'sun-face', 'moon', 'treasure-chest', 'crown', 'bell', 'telescope',
  'globe', 'scroll', 'hourglass', 'key', 'star-chart', 'quill', 'cactus',
  'iceberg', 'column', 'lantern', 'signpost', 'beehive',
];

export const LANDMARK_LABELS = {
  'lighthouse': 'the lighthouse',
  'windmill': 'the windmill',
  'castle': 'the castle',
  'tower': 'the watchtower',
  'church': 'the church',
  'cottage': 'the cottage',
  'barn': 'the barn',
  'bridge': 'the bridge',
  'waterwheel': 'the waterwheel',
  'observatory': 'the observatory',
  'pagoda': 'the pagoda',
  'pyramid': 'the pyramid',
  'obelisk': 'the obelisk',
  'statue': 'the statue',
  'arch': 'the triumphal arch',
  'gate': 'the iron gate',
  'harbour-crane': 'the harbour crane',
  'dock': 'the dock',
  'ship': 'the tall ship',
  'sailboat': 'the sailboat',
  'rowboat': 'the rowboat',
  'whale': 'the whale',
  'sea-serpent': 'the sea serpent',
  'octopus': 'the octopus',
  'turtle': 'the turtle',
  'fish-school': 'the school of fish',
  'buoy': 'the buoy',
  'anchor': 'the anchor',
  'mountain': 'the mountain',
  'volcano': 'the volcano',
  'pine': 'the pine tree',
  'oak': 'the oak tree',
  'palm': 'the palm tree',
  'cypress': 'the cypress',
  'mushroom': 'the mushroom',
  'crystal': 'the crystal cluster',
  'waterfall': 'the waterfall',
  'cave': 'the cave',
  'tent': 'the tent',
  'campfire': 'the campfire',
  'well': 'the well',
  'fountain': 'the fountain',
  'market-stall': 'the market stall',
  'cart': 'the cart',
  'balloon': 'the balloon',
  'kite': 'the kite',
  'compass-rose': 'the compass rose',
  'sun-face': 'the sun',
  'moon': 'the moon',
  'treasure-chest': 'the treasure chest',
  'crown': 'the crown',
  'bell': 'the bell',
  'telescope': 'the telescope',
  'globe': 'the globe',
  'scroll': 'the scroll',
  'hourglass': 'the hourglass',
  'key': 'the key',
  'star-chart': 'the star chart',
  'quill': 'the quill',
  'cactus': 'the cactus',
  'iceberg': 'the iceberg',
  'column': 'the column',
  'lantern': 'the lantern',
  'signpost': 'the signpost',
  'beehive': 'the beehive',
};

// ---------------------------------------------------------------- colour ---

// Blend two #rgb/#rrggbb colours; non-hex input is returned unchanged so an
// unusual palette can never break drawing.
function mix(a, b, t) {
  const pa = parseHex(a), pb = parseHex(b);
  if (!pa || !pb) return a;
  const c = pa.map((v, i) => Math.round(v + (pb[i] - v) * t));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}
function parseHex(s) {
  if (typeof s !== 'string') return null;
  let h = s.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(h)) h = h.split('').map((ch) => ch + ch).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}

// ------------------------------------------------------------------- pen ---
// A pen draws in unit space: the landmark occupies roughly -0.5..0.5 on both
// axes. Outline width 0.045 unit = s*0.045 px once scaled, per the spec.

const LW = 0.045;   // main ink outline
const DW = 0.028;   // detail lines

function makePen(ctx, pal, variant) {
  const v = Number.isFinite(variant) ? Math.trunc(variant) : 0;
  const cyc = ((v % 3) + 3) % 3;
  const pat = Math.floor((((v % 6) + 6) % 6) / 3) === 1;
  const cols = [pal.accent, pal.accent2, pal.roof];
  const p = {
    ctx, pal, cyc, pat,
    ink: pal.ink, parch: pal.parchment, sea: pal.sea, seaD: pal.seaDeep,
    land: pal.land, landE: pal.landEdge,
    pri: cols[cyc],                 // primary colourway colour
    sec: cols[(cyc + 1) % 3],       // secondary
    ter: cols[(cyc + 2) % 3],       // tertiary
    roof: cols[(cyc + 2) % 3],      // roof role (rotates with colourway)
    fol: [pal.foliage,
          mix(pal.foliage, pal.accent, 0.45),
          mix(pal.foliage, pal.accent2, 0.45)][cyc],
  };
  p.stone  = mix(p.parch, p.land, 0.45);
  p.stoneD = mix(p.land, p.landE, 0.55);
  p.wood   = mix(pal.roof, p.landE, 0.45);
  p.woodD  = mix(p.wood, p.ink, 0.3);
  p.sand   = mix(p.parch, pal.accent2, 0.35);
  p.gold   = mix(pal.accent2, p.parch, 0.12);
  p.light  = mix(p.parch, '#ffffff', 0.55);
  p.dark   = mix(p.ink, p.seaD, 0.22);        // openings, interiors
  p.folL   = mix(p.fol, p.parch, 0.28);       // lit foliage
  p.folD   = mix(p.fol, p.ink, 0.22);         // shaded foliage
  p.priD   = mix(p.pri, p.ink, 0.18);
  p.priL   = mix(p.pri, p.parch, 0.3);

  // Fill + ink-stroke the current path. fill=null -> stroke only.
  p.paint = (fill, stroke = true, lw = LW) => {
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) {
      ctx.strokeStyle = p.ink; ctx.lineWidth = lw;
      ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
    }
  };
  // Arbitrary path: fn(ctx) issues moveTo/lineTo/curves, then paint.
  p.shape = (fill, fn, stroke = true, lw = LW) => {
    ctx.beginPath(); fn(ctx); ctx.closePath(); p.paint(fill, stroke, lw);
  };
  // Open path (no close), stroke only unless fill given.
  p.path = (fn, color = p.ink, lw = DW) => {
    ctx.beginPath(); fn(ctx);
    ctx.strokeStyle = color; ctx.lineWidth = lw;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
  };
  p.poly = (pts, fill, stroke = true, lw = LW) => p.shape(fill, (c) => {
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
  }, stroke, lw);
  p.rect = (x, y, w, h, fill, stroke = true, lw = LW) =>
    p.shape(fill, (c) => c.rect(x, y, w, h), stroke, lw);
  p.rrect = (x, y, w, h, r, fill, stroke = true) => p.shape(fill, (c) => {
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
  }, stroke);
  p.circ = (x, y, r, fill, stroke = true, lw = LW) =>
    p.shape(fill, (c) => c.arc(x, y, r, 0, Math.PI * 2), stroke, lw);
  p.ell = (x, y, rx, ry, fill, rot = 0, stroke = true) =>
    p.shape(fill, (c) => c.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2), stroke);
  p.dot = (x, y, r, fill) => p.circ(x, y, r, fill, false);
  p.line = (x1, y1, x2, y2, color = p.ink, lw = DW) =>
    p.path((c) => { c.moveTo(x1, y1); c.lineTo(x2, y2); }, color, lw);
  // Thick outlined stroke through points (tentacles, trunks, ropes, arms):
  // an ink underlay wider than the colour core gives a clean outline.
  p.tube = (pts, color, w) => {
    const trace = (c) => {
      c.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2;
        const my = (pts[i][1] + pts[i + 1][1]) / 2;
        c.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      c.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    };
    p.path(trace, p.ink, w + LW * 1.7);
    p.path(trace, color, w);
  };
  p.tubeQ = (a, ctrl, b, color, w) => p.tube([a, ctrl, b], color, w);
  // Scalloped water line centred at (x, y).
  p.wave = (x, y, w, color = p.seaD, lw = 0.034) => {
    const n = 4, seg = w / n;
    p.path((c) => {
      c.moveTo(x - w / 2, y);
      for (let i = 0; i < n; i++) {
        const sx = x - w / 2 + seg * i;
        c.quadraticCurveTo(sx + seg / 2, y - 0.055, sx + seg, y);
      }
    }, color, lw);
  };
  p.waves = (y = 0.4, w = 0.84) => { p.wave(0, y, w); p.wave(0, y + 0.09, w * 0.72); };
  // Four-point sparkle star.
  p.spark = (x, y, r, fill) => p.poly([
    [x, y - r], [x + r * 0.28, y - r * 0.28], [x + r, y], [x + r * 0.28, y + r * 0.28],
    [x, y + r], [x - r * 0.28, y + r * 0.28], [x - r, y], [x - r * 0.28, y - r * 0.28],
  ], fill, false);
  // Flag on a pole; pole top at (x, y), flag flies toward dir (+1/-1).
  p.flag = (x, y, dir, fill, h = 0.2) => {
    p.line(x, y, x, y + h, p.ink, 0.032);
    p.poly([[x, y], [x + dir * 0.17, y + 0.045], [x, y + 0.095]], fill);
  };
  // Arched door/window centred at (x, y).
  p.arch = (x, y, w, h, fill, stroke = true) => p.shape(fill, (c) => {
    c.moveTo(x - w / 2, y + h / 2);
    c.lineTo(x - w / 2, y - h / 2 + w / 2);
    c.arc(x, y - h / 2 + w / 2, w / 2, Math.PI, 0);
    c.lineTo(x + w / 2, y + h / 2);
  }, stroke);
  p.win = (x, y, w = 0.11, h = 0.16, fill = p.gold) => {
    p.arch(x, y, w, h, fill);
    p.line(x, y - h / 2 + 0.02, x, y + h / 2 - 0.01, p.ink, 0.02);
  };
  // Crenellated wall top: rectangle x..x+w, y..y+h with merlons along the top.
  p.battlement = (x, y, w, h, fill) => {
    const n = Math.max(3, Math.round(w / 0.13));
    const mw = w / (n * 2 - 1), mh = Math.min(0.09, h * 0.45);
    const pts = [[x, y + h], [x, y]];
    for (let i = 0; i < n; i++) {
      const mx = x + i * 2 * mw;
      pts.push([mx + mw, y]);
      if (i < n - 1) pts.push([mx + mw, y + mh], [mx + 2 * mw, y + mh], [mx + 2 * mw, y]);
    }
    pts.push([x + w, y + h]);
    p.poly(pts, fill);
  };
  // Grassy mound along the bottom.
  p.mound = (y = 0.42, w = 0.86, fill = p.fol) => p.shape(fill, (c) => {
    c.moveTo(-w / 2, y + 0.06);
    c.quadraticCurveTo(0, y - 0.13, w / 2, y + 0.06);
    c.lineTo(w / 2, y + 0.08); c.lineTo(-w / 2, y + 0.08);
  });
  p.grass = (x, y, color = p.folD) => {
    for (const dx of [-0.035, 0, 0.035])
      p.path((c) => { c.moveTo(x + dx, y); c.quadraticCurveTo(x + dx * 1.6, y - 0.05, x + dx * 2.2, y - 0.085); }, color, 0.024);
  };
  return p;
}

// ------------------------------------------------------------- landmarks ---
// Each painter receives the pen and draws inside -0.5..0.5. p.pri / p.sec /
// p.roof / p.fol carry the colourway; p.pat flips the pattern.

const DRAW = {

  lighthouse(p) {
    // light rays
    p.ctx.globalAlpha = 0.5;
    p.line(-0.16, -0.36, -0.46, -0.46, p.pri, 0.05);
    p.line(-0.16, -0.32, -0.46, -0.22, p.pri, 0.05);
    p.line(0.16, -0.36, 0.46, -0.46, p.pri, 0.05);
    p.line(0.16, -0.32, 0.46, -0.22, p.pri, 0.05);
    p.ctx.globalAlpha = 1;
    // tapered tower with bands (pattern: 2 fat bands vs 3 slim)
    const tower = [[-0.17, 0.42], [0.17, 0.42], [0.11, -0.18], [-0.11, -0.18]];
    p.poly(tower, p.light);
    const halfAt = (y) => 0.11 + ((y + 0.18) / 0.6) * 0.06;
    const bands = p.pat ? [[-0.04, 0.13], [0.25, 0.42]]
                        : [[-0.15, -0.04], [0.07, 0.18], [0.29, 0.42]];
    for (const [y0, y1] of bands)
      p.poly([[-halfAt(y1), y1], [halfAt(y1), y1], [halfAt(y0), y0], [-halfAt(y0), y0]], p.pri, false);
    p.poly(tower, null);
    p.win(0, -0.1, 0.09, 0.13, p.dark);
    p.arch(0, 0.33, 0.13, 0.2, p.woodD);
    // gallery + lamp + dome
    p.rect(-0.19, -0.27, 0.38, 0.09, p.ink);
    p.rect(-0.125, -0.43, 0.25, 0.16, p.gold);
    p.line(-0.042, -0.43, -0.042, -0.27, p.ink, 0.026);
    p.line(0.042, -0.43, 0.042, -0.27, p.ink, 0.026);
    p.shape(p.roof, (c) => { c.moveTo(-0.16, -0.43); c.quadraticCurveTo(0, -0.58, 0.16, -0.43); });
    p.dot(0, -0.5, 0.032, p.pri);
    // rocks + surf
    p.poly([[-0.44, 0.48], [-0.3, 0.36], [-0.12, 0.44], [0.05, 0.37], [0.24, 0.45], [0.42, 0.38], [0.46, 0.48]], p.stoneD);
    p.wave(0, 0.5, 0.9);
  },

  windmill(p) {
    p.mound(0.44, 0.8);
    // tower
    p.poly([[-0.2, 0.44], [0.2, 0.44], [0.13, -0.1], [-0.13, -0.1]], p.stone);
    p.shape(p.roof, (c) => { c.moveTo(-0.17, -0.08); c.quadraticCurveTo(0, -0.34, 0.17, -0.08); });
    p.poly([[-0.175, 0.24], [0.175, 0.24], [0.19, 0.36], [-0.19, 0.36]], p.pri, false);
    p.arch(0, 0.34, 0.14, 0.22, p.woodD);
    p.win(0, 0.08, 0.1, 0.14);
    // four sails in an X (pattern: coloured sails vs parchment sails)
    const hub = [0, -0.17];
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + (i * Math.PI) / 2 + (p.pat ? 0.35 : 0);
      const d = [Math.cos(a), Math.sin(a)], q = [-d[1], d[0]];
      const root = [hub[0] + d[0] * 0.07, hub[1] + d[1] * 0.07];
      const tip = [hub[0] + d[0] * 0.42, hub[1] + d[1] * 0.42];
      p.poly([root, tip,
              [tip[0] + q[0] * 0.13, tip[1] + q[1] * 0.13],
              [root[0] + q[0] * 0.13, root[1] + q[1] * 0.13]],
             p.pat ? p.pri : mix(p.light, p.pri, 0.4));
      p.line(hub[0], hub[1], hub[0] + d[0] * 0.46, hub[1] + d[1] * 0.46, p.ink, 0.034);
    }
    p.circ(hub[0], hub[1], 0.055, p.pri);
  },

  castle(p) {
    // side towers with conical roofs
    for (const sx of [-0.31, 0.31]) {
      p.rect(sx - 0.12, -0.14, 0.24, 0.58, p.stone);
      p.poly([[sx - 0.17, -0.12], [sx + 0.17, -0.12], [sx, -0.42]], p.pat ? p.sec : p.roof);
      p.flag(sx, -0.56, sx < 0 ? -1 : 1, p.pri, 0.15);
      p.win(sx, 0.02, 0.09, 0.13, p.dark);
    }
    // keep
    p.rect(-0.21, -0.02, 0.42, 0.46, p.stone);
    p.battlement(-0.24, -0.14, 0.48, 0.14, p.stone);
    p.win(-0.1, 0.1, 0.09, 0.13); p.win(0.1, 0.1, 0.09, 0.13);
    p.arch(0, 0.32, 0.19, 0.26, p.dark);
    p.line(0, 0.21, 0, 0.44, p.pri, 0.03);
    // curtain wall + path
    p.rect(-0.46, 0.34, 0.13, 0.1, p.stoneD);
    p.rect(0.33, 0.34, 0.13, 0.1, p.stoneD);
    p.poly([[-0.09, 0.44], [0.09, 0.44], [0.15, 0.52], [-0.15, 0.52]], p.sand, false);
    if (p.pat) for (const sx of [-0.31, 0.31]) p.dot(sx, 0.24, 0.04, p.sec);
  },

  tower(p) {
    p.mound(0.45, 0.62);
    p.poly([[-0.16, 0.45], [0.16, 0.45], [0.14, -0.26], [-0.14, -0.26]], p.stone);
    p.battlement(-0.2, -0.38, 0.4, 0.14, p.pat ? p.pri : p.stoneD);
    p.flag(0, -0.58, 1, p.pri, 0.2);
    p.win(0, -0.12, 0.1, 0.15);
    p.win(0, 0.08, 0.1, 0.15, p.dark);
    p.arch(0, 0.36, 0.14, 0.2, p.woodD);
    // ivy up one side (pattern: ivy flowers)
    for (const [x, y, r] of [[-0.15, 0.3, 0.07], [-0.17, 0.16, 0.06], [-0.14, 0.03, 0.05]])
      p.circ(x, y, r, p.fol, false);
    if (p.pat) for (const [x, y] of [[-0.15, 0.3], [-0.17, 0.16], [-0.14, 0.03]])
      p.dot(x, y, 0.026, p.sec);
    p.line(-0.15, 0.22, 0.15, 0.22, p.stoneD, 0.03);
  },

  church(p) {
    // nave + steep roof
    p.rect(-0.12, 0.04, 0.5, 0.4, p.light);
    p.poly([[-0.18, 0.06], [0.44, 0.06], [0.13, -0.24]], p.pat ? p.sec : p.roof);
    p.win(0.13, 0.18, 0.16, 0.26, p.pri);
    p.line(0.05, 0.18, 0.21, 0.18, p.ink, 0.022);
    // steeple
    p.rect(-0.38, -0.14, 0.24, 0.58, p.stone);
    p.poly([[-0.43, -0.12], [-0.09, -0.12], [-0.26, -0.44]], p.roof);
    p.line(-0.26, -0.44, -0.26, -0.56, p.ink, 0.034);
    p.line(-0.32, -0.5, -0.2, -0.5, p.ink, 0.034);
    p.circ(-0.26, 0.0, 0.075, p.light);
    p.line(-0.26, 0.0, -0.26, -0.05, p.ink, 0.026);
    p.line(-0.26, 0.0, -0.215, 0.02, p.ink, 0.026);
    p.arch(-0.26, 0.33, 0.14, 0.22, p.woodD);
    // bushes (pattern: blossom)
    for (const x of [-0.42, 0.4]) p.circ(x, 0.42, 0.08, p.fol, false);
    if (p.pat) for (const x of [-0.44, -0.38, 0.38, 0.44]) p.dot(x, 0.4, 0.028, p.sec);
  },

  cottage(p) {
    p.mound(0.45, 0.9);
    p.rect(-0.32, 0.04, 0.64, 0.4, p.light);
    // chimney + smoke
    p.rect(0.18, -0.34, 0.13, 0.26, p.stoneD);
    p.circ(0.28, -0.42, 0.055, p.light, false);
    p.circ(0.36, -0.5, 0.04, p.light, false);
    // thatched roof with curved eaves
    p.shape(p.roof, (c) => {
      c.moveTo(-0.44, 0.08);
      c.quadraticCurveTo(-0.2, -0.3, 0, -0.32);
      c.quadraticCurveTo(0.2, -0.3, 0.44, 0.08);
      c.quadraticCurveTo(0, -0.04, -0.44, 0.08);
    });
    if (p.pat) { // thatch stripes
      p.path((c) => { c.moveTo(-0.3, -0.02); c.quadraticCurveTo(-0.16, -0.22, -0.02, -0.26); }, p.pri, 0.04);
      p.path((c) => { c.moveTo(0.3, -0.02); c.quadraticCurveTo(0.16, -0.22, 0.02, -0.26); }, p.pri, 0.04);
    }
    p.arch(-0.14, 0.28, 0.16, 0.3, p.pri);
    p.dot(-0.085, 0.3, 0.022, p.gold);
    p.circ(0.16, 0.2, 0.085, p.gold);
    p.line(0.075, 0.2, 0.245, 0.2, p.ink, 0.022);
    p.line(0.16, 0.115, 0.16, 0.285, p.ink, 0.022);
    for (const x of [-0.36, 0.38]) p.circ(x, 0.42, 0.075, p.fol, false);
    p.grass(-0.44, 0.5); p.grass(0.46, 0.5);
  },

  barn(p) {
    // silo behind
    p.rect(-0.47, -0.2, 0.18, 0.64, p.stone);
    p.shape(p.stoneD, (c) => { c.moveTo(-0.49, -0.18); c.quadraticCurveTo(-0.38, -0.42, -0.27, -0.18); });
    p.line(-0.47, 0.05, -0.29, 0.05, p.stoneD, 0.03);
    p.line(-0.47, 0.28, -0.29, 0.28, p.stoneD, 0.03);
    // body + gambrel roof
    p.rect(-0.28, 0.0, 0.68, 0.44, p.pri);
    p.poly([[-0.36, 0.02], [-0.2, -0.24], [0.32, -0.24], [0.48, 0.02]], p.pat ? p.sec : p.roof);
    if (p.pat) for (const x of [-0.08, 0.06, 0.2])
      p.line(x, -0.23, x - 0.05, 0.01, p.light, 0.035);
    // big cross-braced doors
    p.rect(-0.1, 0.1, 0.32, 0.34, p.priD);
    p.line(-0.1, 0.1, 0.22, 0.44, p.light, 0.04);
    p.line(0.22, 0.1, -0.1, 0.44, p.light, 0.04);
    p.line(0.06, 0.1, 0.06, 0.44, p.light, 0.03);
    p.win(0.06, -0.08, 0.12, 0.15, p.gold);
    // hay bale
    p.circ(0.42, 0.4, 0.09, p.gold);
    p.circ(0.42, 0.4, 0.045, null, true, DW);
  },

  bridge(p) {
    p.waves(0.42, 0.9);
    // piers
    p.rect(-0.42, 0.02, 0.14, 0.4, p.stoneD);
    p.rect(0.28, 0.02, 0.14, 0.4, p.stoneD);
    // arched deck
    p.shape(p.stone, (c) => {
      c.moveTo(-0.5, -0.04);
      c.quadraticCurveTo(0, -0.34, 0.5, -0.04);
      c.lineTo(0.5, 0.1);
      c.quadraticCurveTo(0, -0.18, -0.5, 0.1);
    });
    // central arch opening
    p.shape(mix(p.sea, p.parch, 0.35), (c) => {
      c.moveTo(-0.17, 0.42); c.lineTo(-0.17, 0.12);
      c.arc(0, 0.12, 0.17, Math.PI, 0);
      c.lineTo(0.17, 0.42);
    });
    // railing posts following the deck curve + top rail
    const deckY = (x) => -0.04 - 0.15 * (1 - (x / 0.5) ** 2);
    for (const x of [-0.42, -0.28, -0.14, 0, 0.14, 0.28, 0.42])
      p.line(x, deckY(x), x, deckY(x) - 0.11, p.ink, 0.03);
    p.path((c) => { c.moveTo(-0.49, -0.01); c.quadraticCurveTo(0, -0.3, 0.49, -0.01); }, p.pri, 0.065);
    p.path((c) => { c.moveTo(-0.48, -0.15); c.quadraticCurveTo(0, -0.45, 0.48, -0.15); }, p.ink, 0.038);
    // lamps (pattern: lit globes vs pennants)
    for (const x of [-0.42, 0.42]) {
      if (p.pat) p.flag(x, deckY(x) - 0.3, x < 0 ? -1 : 1, p.pri, 0.19);
      else { p.line(x, deckY(x) - 0.11, x, deckY(x) - 0.2, p.ink, 0.03);
             p.circ(x, deckY(x) - 0.26, 0.06, p.pri);
             p.dot(x, deckY(x) - 0.26, 0.028, p.gold); }
    }
  },

  waterwheel(p) {
    // mill house behind
    p.rect(0.14, -0.06, 0.34, 0.4, p.light);
    p.poly([[0.08, -0.04], [0.54, -0.04], [0.31, -0.3]], p.roof);
    p.win(0.31, 0.1, 0.11, 0.15);
    // support frame
    p.tube([[-0.34, 0.44], [-0.12, 0.02]], p.wood, 0.05);
    p.tube([[0.1, 0.44], [-0.12, 0.02]], p.wood, 0.05);
    // wheel
    const cx = -0.12, cy = -0.04, r = 0.34;
    p.circ(cx, cy, r, mix(p.sea, p.parch, 0.45), true, 0.06);
    p.circ(cx, cy, r * 0.68, null, true, DW);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + (p.pat ? Math.PI / 8 : 0);
      p.line(cx, cy, cx + Math.cos(a) * r, cy + Math.sin(a) * r, p.woodD, 0.034);
      const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
      p.rect(px - 0.05, py - 0.035, 0.1, 0.07, p.pri);
    }
    p.circ(cx, cy, 0.07, p.woodD);
    p.waves(0.44, 0.9);
  },

  observatory(p) {
    p.spark(-0.42, -0.4, 0.06, p.sec);
    p.spark(0.44, -0.28, 0.05, p.pri);
    p.dot(-0.36, -0.18, 0.025, p.sec); p.dot(0.4, -0.46, 0.025, p.pri);
    // base building
    p.rect(-0.36, 0.1, 0.72, 0.34, p.stone);
    p.arch(-0.18, 0.32, 0.15, 0.24, p.woodD);
    p.win(0.16, 0.26, 0.12, 0.17);
    // dome with slit
    p.shape(p.pri, (c) => { c.moveTo(-0.36, 0.12); c.arc(0, 0.12, 0.36, Math.PI, 0); });
    p.poly([[0.02, 0.1], [0.3, -0.2], [0.18, -0.3], [-0.08, 0.02]], p.dark, false);
    // telescope poking out of the slit
    p.poly([[0.1, -0.08], [0.42, -0.4], [0.32, -0.48], [0.0, -0.16]], p.sec);
    p.poly([[0.36, -0.34], [0.42, -0.4], [0.32, -0.48], [0.27, -0.42]], p.gold);
    if (p.pat) p.circ(0, 0.12, 0.36, null, true, DW); // dome ribs hint
    p.mound(0.46, 0.84);
  },

  pagoda(p) {
    const tiers = [
      { w: 0.56, y: 0.44, h: 0.26 },
      { w: 0.44, y: 0.14, h: 0.24 },
      { w: 0.32, y: -0.14, h: 0.22 },
    ];
    tiers.forEach((t, i) => {
      p.rect(-t.w / 2, t.y - t.h, t.w, t.h, i % 2 ? p.light : p.stone);
      const rw = t.w / 2 + 0.15, ry = t.y - t.h;
      // upturned eaves
      p.shape(p.pat ? p.sec : p.roof, (c) => {
        c.moveTo(-rw, ry - 0.07);
        c.quadraticCurveTo(-rw * 0.55, ry + 0.03, 0, ry + 0.02);
        c.quadraticCurveTo(rw * 0.55, ry + 0.03, rw, ry - 0.07);
        c.quadraticCurveTo(rw * 0.6, ry - 0.16, 0, ry - 0.17);
        c.quadraticCurveTo(-rw * 0.6, ry - 0.16, -rw, ry - 0.07);
      });
      // hanging lanterns at eave tips
      p.dot(-rw + 0.02, ry - 0.01, 0.032, p.pri);
      p.dot(rw - 0.02, ry - 0.01, 0.032, p.pri);
    });
    p.arch(0, 0.33, 0.16, 0.24, p.pri);
    p.win(0, 0.02, 0.11, 0.15);
    p.win(0, -0.25, 0.1, 0.13, p.dark);
    // finial
    p.line(0, -0.48, 0, -0.58, p.ink, 0.03);
    p.circ(0, -0.52, 0.04, p.gold);
    p.mound(0.47, 0.8);
  },

  pyramid(p) {
    p.circ(0.38, -0.38, 0.1, p.pri);
    // faces
    p.poly([[0, -0.42], [0.48, 0.44], [0.02, 0.44]], mix(p.land, p.pri, 0.45));
    p.poly([[0, -0.42], [0.02, 0.44], [-0.48, 0.44]], p.land);
    // capstone
    p.poly([[0, -0.42], [0.1, -0.24], [-0.1, -0.24]], p.pri);
    if (p.pat) for (const [y, w] of [[-0.08, 0.3], [0.1, 0.4], [0.28, 0.47]])
      p.line(-w, y, 0.01, y, p.landE, 0.03);
    // entrance passage
    p.poly([[-0.09, 0.44], [0.09, 0.44], [0, 0.2]], p.dark);
    p.line(-0.52, 0.46, 0.52, 0.46, p.landE, 0.04);
    for (const x of [-0.42, 0.4]) p.poly([[x - 0.05, 0.46], [x + 0.05, 0.46], [x, 0.36]], p.stoneD);
  },

  obelisk(p) {
    p.circ(0, -0.44, 0.13, null, true, 0.04); // sun disc behind tip
    p.dot(0, -0.44, 0.045, p.gold);
    // shaft
    p.poly([[-0.13, 0.32], [0.13, 0.32], [0.09, -0.3], [-0.09, -0.3]], p.stone);
    p.poly([[-0.09, -0.3], [0.09, -0.3], [0, -0.46]], p.pri);
    // hieroglyph column (pattern: eye + waves vs dots + bars)
    if (p.pat) {
      p.ell(0, -0.14, 0.055, 0.035, p.light);
      p.dot(0, -0.14, 0.02, p.ink);
      p.wave(0, 0.02, 0.14, p.pri, 0.03);
      p.wave(0, 0.12, 0.14, p.pri, 0.03);
      p.spark(0, 0.24, 0.045, p.sec);
    } else {
      for (const y of [-0.18, -0.04, 0.1]) p.dot(0, y, 0.032, p.pri);
      for (const y of [-0.11, 0.03, 0.17]) p.line(-0.05, y, 0.05, y, p.ink, 0.03);
      p.dot(0, 0.25, 0.032, p.sec);
    }
    // stepped base
    p.rect(-0.2, 0.32, 0.4, 0.09, p.pri);
    p.rect(-0.27, 0.41, 0.54, 0.09, p.stone);
  },

  statue(p) {
    // pedestal
    p.rect(-0.24, 0.28, 0.48, 0.1, p.stoneD);
    p.rect(-0.3, 0.38, 0.6, 0.1, p.stone);
    p.rect(-0.13, 0.3, 0.26, 0.06, p.pri, false);
    // robe + torso
    p.poly([[-0.17, 0.28], [0.17, 0.28], [0.1, -0.14], [-0.1, -0.14]], p.stone);
    p.poly([[-0.1, -0.02], [0.13, -0.14], [0.16, 0.02], [-0.07, 0.14]], p.pri, false); // sash
    // raised arm with torch
    p.tube([[0.08, -0.1], [0.26, -0.26], [0.32, -0.36]], p.stone, 0.075);
    p.line(0.32, -0.34, 0.32, -0.42, p.woodD, 0.05);
    p.shape(p.sec, (c) => {
      c.moveTo(0.32, -0.58);
      c.quadraticCurveTo(0.42, -0.46, 0.32, -0.4);
      c.quadraticCurveTo(0.22, -0.46, 0.32, -0.58);
    });
    p.dot(0.32, -0.46, 0.028, p.gold);
    // lowered arm holding a scroll
    p.tube([[-0.08, -0.1], [-0.24, 0.04]], p.stone, 0.075);
    p.rrect(-0.33, 0.02, 0.16, 0.09, 0.04, p.light);
    // head + laurel
    p.circ(0, -0.26, 0.11, p.sand);
    for (const a of [-0.9, -0.45, 0, 0.45, 0.9])
      p.dot(Math.sin(a) * 0.11, -0.26 - Math.cos(a) * 0.11, 0.032, p.fol);
    if (p.pat) p.circ(0, -0.26, 0.145, null, true, 0.03); // halo ring
  },

  arch(p) {
    // pillars + entablature
    p.rect(-0.44, -0.16, 0.2, 0.6, p.stone);
    p.rect(0.24, -0.16, 0.2, 0.6, p.stone);
    p.rect(-0.48, -0.38, 0.96, 0.22, p.stone);
    p.rect(-0.48, -0.38, 0.96, 0.07, p.pri, false);
    // arch opening
    p.shape(mix(p.sea, p.parch, 0.4), (c) => {
      c.moveTo(-0.2, 0.44); c.lineTo(-0.2, -0.02);
      c.arc(0, -0.02, 0.2, Math.PI, 0);
      c.lineTo(0.2, 0.44);
    });
    p.path((c) => c.arc(0, -0.02, 0.26, Math.PI, 0), p.pri, 0.045);
    // keystone + medallions (pattern: stars vs discs)
    p.poly([[-0.055, -0.3], [0.055, -0.3], [0.04, -0.14], [-0.04, -0.14]], p.sec);
    for (const x of [-0.34, 0.34]) {
      if (p.pat) p.spark(x, 0.08, 0.075, p.pri);
      else p.circ(x, 0.08, 0.07, p.pri);
      p.line(x - 0.07, 0.26, x + 0.07, 0.26, p.stoneD, 0.03);
    }
    p.rect(-0.5, 0.44, 1.0, 0.07, p.stoneD);
  },

  gate(p) {
    // stone posts with ball finials
    for (const sx of [-0.4, 0.4]) {
      p.rect(sx - 0.08, -0.26, 0.16, 0.7, p.stone);
      p.rect(sx - 0.11, -0.32, 0.22, 0.08, p.stoneD);
      p.circ(sx, -0.42, 0.075, p.pri);
    }
    // double iron doors (pattern: solid panels vs open bars)
    for (const dir of [-1, 1]) {
      const x0 = dir * 0.03, x1 = dir * 0.31;
      if (p.pat) {
        p.poly([[x0, 0.44], [x1, 0.44], [x1, -0.12], [x0, -0.24]], p.pri);
        p.circ((x0 + x1) / 2, 0.12, 0.06, p.gold);
      } else {
        p.poly([[x0, 0.44], [x1, 0.44], [x1, -0.12], [x0, -0.24]], mix(p.pri, p.parch, 0.22));
        for (let i = 1; i <= 3; i++) {
          const x = x0 + ((x1 - x0) * i) / 4;
          p.line(x, 0.44, x, -0.24 + Math.abs(x) * 0.35, p.ink, 0.03);
        }
        p.line(x0, 0.16, x1, 0.16, p.ink, 0.034);
      }
      // spikes along the top
      for (let i = 0; i < 4; i++) {
        const x = x0 + ((x1 - x0) * (i + 0.5)) / 4;
        const y = -0.24 + Math.abs(x) * 0.35;
        p.poly([[x - 0.03, y + 0.02], [x + 0.03, y + 0.02], [x, y - 0.09]], p.ink, false);
      }
    }
    p.circ(0, 0.14, 0.045, p.gold); // lock
    p.poly([[-0.12, 0.44], [0.12, 0.44], [0.18, 0.52], [-0.18, 0.52]], p.sand, false);
  },

  'harbour-crane'(p) {
    p.waves(0.46, 0.9);
    p.rect(-0.48, 0.34, 0.96, 0.1, p.wood);
    // mast + jib + ties
    p.tube([[-0.28, 0.36], [-0.28, -0.34]], mix(p.wood, p.pri, 0.55), 0.07);
    p.tube([[-0.28, -0.3], [0.44, -0.44]], mix(p.wood, p.pri, 0.55), 0.055);
    p.tube([[-0.28, -0.3], [-0.46, -0.14]], p.wood, 0.045);
    p.line(-0.28, -0.42, 0.42, -0.44, p.ink, 0.026);
    p.line(-0.28, -0.42, -0.46, -0.16, p.ink, 0.026);
    p.line(-0.28, 0.34, 0.05, -0.36, p.ink, 0.026); // brace
    // cab + counterweight
    p.rect(-0.42, -0.16, 0.24, 0.2, p.pri);
    p.rect(-0.38, -0.12, 0.16, 0.1, p.gold);
    p.rect(-0.5, -0.12, 0.13, 0.16, p.stoneD);
    // hanging crate (pattern: barrel instead)
    p.line(0.4, -0.43, 0.4, -0.08, p.ink, 0.028);
    p.circ(0.4, -0.44, 0.04, p.sec);
    if (p.pat) {
      p.shape(p.wood, (c) => {
        c.moveTo(0.28, -0.06); c.quadraticCurveTo(0.24, 0.1, 0.28, 0.24);
        c.lineTo(0.52, 0.24); c.quadraticCurveTo(0.56, 0.1, 0.52, -0.06);
      });
      p.line(0.26, 0.03, 0.54, 0.03, p.pri, 0.04);
      p.line(0.26, 0.16, 0.54, 0.16, p.pri, 0.04);
    } else {
      p.rect(0.26, -0.06, 0.28, 0.28, p.wood);
      p.line(0.26, -0.06, 0.54, 0.22, p.woodD, 0.04);
      p.line(0.54, -0.06, 0.26, 0.22, p.woodD, 0.04);
    }
    p.rect(-0.14, 0.16, 0.2, 0.18, p.wood); // crate on dock
  },

  dock(p) {
    p.waves(0.4, 0.92);
    // piles
    for (const x of [-0.4, -0.14, 0.14, 0.4]) p.rect(x - 0.04, 0.1, 0.08, 0.32, p.woodD);
    // plank platform
    p.rect(-0.5, -0.02, 1.0, 0.14, p.wood);
    for (const x of [-0.3, -0.1, 0.1, 0.3]) p.line(x, -0.02, x, 0.12, p.woodD, 0.03);
    // mooring posts + rope swag
    for (const x of [-0.44, 0.44]) {
      p.rect(x - 0.035, -0.24, 0.07, 0.24, p.woodD);
      p.circ(x, -0.27, 0.045, p.pri);
    }
    p.path((c) => { c.moveTo(-0.44, -0.18); c.quadraticCurveTo(0, 0.02, 0.44, -0.18); }, p.ink, 0.03);
    // cargo: crate + barrel (pattern swaps their sides)
    const cx = p.pat ? 0.2 : -0.32, bx = p.pat ? -0.3 : 0.24;
    p.rect(cx, -0.24, 0.22, 0.22, p.wood);
    p.line(cx, -0.24, cx + 0.22, -0.02, p.woodD, 0.035);
    p.line(cx + 0.22, -0.24, cx, -0.02, p.woodD, 0.035);
    p.shape(p.sec, (c) => {
      c.moveTo(bx, -0.24); c.quadraticCurveTo(bx - 0.04, -0.13, bx, -0.02);
      c.lineTo(bx + 0.18, -0.02); c.quadraticCurveTo(bx + 0.22, -0.13, bx + 0.18, -0.24);
    });
    p.line(bx - 0.02, -0.17, bx + 0.2, -0.17, p.ink, 0.03);
  },

  ship(p) {
    // masts + square sails
    const sail = (x, y, w, h, fill) => {
      p.poly([[x - w / 2, y], [x + w / 2, y], [x + w * 0.38, y + h], [x - w * 0.38, y + h]], fill);
      if (p.pat) p.line(x - w * 0.44, y + h / 2, x + w * 0.44, y + h / 2, p.pri, 0.05);
      p.line(x - w / 2 - 0.04, y, x + w / 2 + 0.04, y, p.ink, 0.034);
    };
    p.line(-0.2, 0.16, -0.2, -0.42, p.ink, 0.04);
    p.line(0.16, 0.16, 0.16, -0.48, p.ink, 0.04);
    sail(-0.2, -0.4, 0.34, 0.24, p.light);
    sail(-0.2, -0.12, 0.4, 0.26, p.pat ? p.light : p.pri);
    sail(0.16, -0.46, 0.36, 0.26, p.pat ? p.pri : p.light);
    sail(0.16, -0.16, 0.42, 0.28, p.light);
    p.flag(0.16, -0.58, 1, p.sec, 0.11);
    p.flag(-0.2, -0.52, -1, p.pri, 0.11);
    // hull
    p.shape(p.wood, (c) => {
      c.moveTo(-0.46, 0.14); c.lineTo(0.44, 0.14);
      c.quadraticCurveTo(0.4, 0.36, 0.22, 0.4);
      c.lineTo(-0.24, 0.4);
      c.quadraticCurveTo(-0.42, 0.34, -0.46, 0.14);
    });
    p.rect(-0.46, 0.14, 0.9, 0.07, p.pri, false);
    p.line(0.44, 0.14, 0.56, -0.02, p.ink, 0.036); // bowsprit
    for (const x of [-0.28, -0.08, 0.12, 0.3]) p.dot(x, 0.3, 0.032, p.gold);
    p.waves(0.46, 0.9);
  },

  sailboat(p) {
    p.line(0, 0.18, 0, -0.46, p.ink, 0.04);
    // main sail (pattern: striped) + jib
    p.poly([[0.03, -0.44], [0.03, 0.14], [0.38, 0.14]], p.pri);
    if (p.pat) {
      p.line(0.03, -0.26, 0.2, -0.26, p.light, 0.055);
      p.line(0.03, -0.04, 0.3, -0.04, p.light, 0.055);
    }
    p.poly([[-0.03, -0.4], [-0.03, 0.14], [-0.34, 0.14]], p.light);
    p.line(-0.34, 0.14, 0, -0.44, p.ink, 0.024);
    p.flag(0, -0.58, 1, p.sec, 0.13);
    // hull
    p.shape(p.wood, (c) => {
      c.moveTo(-0.44, 0.16); c.lineTo(0.46, 0.16);
      c.quadraticCurveTo(0.36, 0.38, 0.14, 0.4);
      c.lineTo(-0.2, 0.4);
      c.quadraticCurveTo(-0.38, 0.36, -0.44, 0.16);
    });
    p.line(-0.44, 0.24, 0.45, 0.24, p.sec, 0.045);
    p.circ(-0.14, 0.08, 0.055, p.sand); // sailor
    p.waves(0.46, 0.88);
  },

  rowboat(p) {
    // oars first (behind hull)
    for (const dir of [-1, 1]) {
      p.tube([[dir * 0.08, 0.02], [dir * 0.42, -0.16]], p.wood, 0.04);
      p.ell(dir * 0.47, -0.19, 0.09, 0.045, p.pri, dir * -0.45);
    }
    // crescent hull
    p.shape(p.wood, (c) => {
      c.moveTo(-0.48, -0.06);
      c.quadraticCurveTo(0, 0.14, 0.48, -0.06);
      c.quadraticCurveTo(0.34, 0.36, 0, 0.38);
      c.quadraticCurveTo(-0.34, 0.36, -0.48, -0.06);
    });
    p.path((c) => { c.moveTo(-0.46, 0.04); c.quadraticCurveTo(0, 0.24, 0.46, 0.04); }, p.pri, 0.07);
    p.path((c) => { c.moveTo(-0.44, 0.02); c.quadraticCurveTo(0, 0.2, 0.44, 0.02); }, p.woodD, 0.035);
    // bench seats (pattern: one bench + cargo crate)
    p.rect(-0.24, 0.06, 0.14, 0.07, p.sand);
    if (p.pat) { p.rect(0.12, -0.04, 0.18, 0.16, p.sec);
                 p.line(0.12, -0.04, 0.3, 0.12, p.ink, 0.03); }
    else p.rect(0.12, 0.06, 0.14, 0.07, p.sand);
    // bow lantern
    p.line(0.44, -0.04, 0.44, -0.2, p.ink, 0.03);
    p.circ(0.44, -0.26, 0.055, p.gold);
    p.waves(0.46, 0.9);
  },

  whale(p) {
    // spout
    for (const dx of [-0.09, 0, 0.09]) {
      p.path((c) => { c.moveTo(-0.24, -0.24);
        c.quadraticCurveTo(-0.24 + dx * 1.6, -0.44, -0.24 + dx * 2.1, -0.36); }, p.seaD, 0.034);
      p.dot(-0.24 + dx * 2.1, -0.38, 0.03, p.seaD);
    }
    // body: blunt head left, tail fluke raised right
    p.shape(mix(p.seaD, p.pri, 0.48), (c) => {
      c.moveTo(-0.46, 0.08);
      c.quadraticCurveTo(-0.48, -0.22, -0.16, -0.26);
      c.quadraticCurveTo(0.16, -0.28, 0.3, -0.12);
      c.lineTo(0.44, -0.34);            // up to fluke
      c.quadraticCurveTo(0.5, -0.16, 0.42, -0.06);
      c.quadraticCurveTo(0.5, 0.02, 0.4, 0.08);
      c.quadraticCurveTo(0.2, 0.3, -0.12, 0.3);
      c.quadraticCurveTo(-0.42, 0.28, -0.46, 0.08);
    });
    // belly grooves
    for (const y of [0.12, 0.2])
      p.path((c) => { c.moveTo(-0.4, y); c.quadraticCurveTo(-0.05, y + 0.09, 0.28, y - 0.02); }, p.light, 0.03);
    p.dot(-0.32, -0.06, 0.035, p.ink);
    p.path((c) => { c.moveTo(-0.44, 0.06); c.quadraticCurveTo(-0.32, 0.13, -0.2, 0.09); }, p.ink, 0.032);
    // flipper (pattern: spots on the back)
    p.ell(-0.02, 0.26, 0.13, 0.055, p.pri, 0.5);
    if (p.pat) for (const [x, y] of [[-0.1, -0.16], [0.06, -0.18], [0.2, -0.1]])
      p.dot(x, y, 0.04, p.light);
    p.waves(0.42, 0.9);
  },

  'sea-serpent'(p) {
    const body = mix(mix(p.fol, p.seaD, 0.35), p.pri, 0.3);
    // S-curved body rising from the waves
    p.tube([[-0.44, 0.36], [-0.33, 0.15], [-0.2, 0.02], [-0.08, 0.18], [0.0, 0.32],
            [0.08, 0.13], [0.14, -0.04], [0.21, -0.16], [0.28, -0.26]], body, 0.17);
    // back fins
    for (const [x, y, a] of [[-0.3, 0.1, -0.7], [-0.06, 0.22, 0.4], [0.1, 0.08, -0.5]])
      p.poly([[x - 0.06, y], [x + 0.08, y - 0.02], [x + Math.sin(a) * 0.07, y - 0.18]], p.pat ? p.sec : p.pri);
    if (p.pat) for (const [x, y] of [[-0.36, 0.26], [-0.12, 0.14], [0.06, 0.2], [0.18, -0.12]])
      p.dot(x, y, 0.035, p.gold);
    // head with horn, eye and tongue
    p.ell(0.34, -0.32, 0.15, 0.11, body, -0.35);
    p.poly([[0.24, -0.4], [0.16, -0.56], [0.33, -0.44]], p.sec);
    p.dot(0.38, -0.36, 0.032, p.ink);
    p.path((c) => { c.moveTo(0.46, -0.26); c.quadraticCurveTo(0.54, -0.22, 0.52, -0.14); }, p.pri, 0.032);
    p.poly([[-0.44, 0.36], [-0.56, 0.2], [-0.34, 0.22]], p.pri); // tail fin
    p.waves(0.44, 0.92);
  },

  octopus(p) {
    // tentacles
    const tent = [[-0.3, 0.14, -0.48, 0.4], [-0.16, 0.2, -0.24, 0.48],
                  [0, 0.22, 0.02, 0.5], [0.16, 0.2, 0.26, 0.48], [0.3, 0.14, 0.48, 0.38]];
    for (const [x0, y0, x1, y1] of tent)
      p.tubeQ([x0, y0], [(x0 + x1) / 2 + (x1 - x0) * 0.4, (y0 + y1) / 2], [x1, y1], p.priD, 0.085);
    // domed head
    p.shape(p.pri, (c) => {
      c.moveTo(-0.34, 0.18);
      c.quadraticCurveTo(-0.36, -0.34, 0, -0.4);
      c.quadraticCurveTo(0.36, -0.34, 0.34, 0.18);
      c.quadraticCurveTo(0.17, 0.08, 0, 0.18);
      c.quadraticCurveTo(-0.17, 0.08, -0.34, 0.18);
    });
    if (p.pat) for (const [x, y, r] of [[-0.18, -0.24, 0.055], [0.1, -0.3, 0.045], [0.22, -0.12, 0.04], [-0.26, -0.05, 0.04]])
      p.dot(x, y, r, p.light);
    else p.path((c) => { c.moveTo(-0.2, -0.28); c.quadraticCurveTo(0, -0.38, 0.2, -0.28); }, p.priL, 0.05);
    // eyes + smile + cheeks
    for (const x of [-0.13, 0.13]) { p.circ(x, -0.06, 0.065, p.light); p.dot(x, -0.05, 0.032, p.ink); }
    p.path((c) => { c.moveTo(-0.07, 0.06); c.quadraticCurveTo(0, 0.12, 0.07, 0.06); }, p.ink, 0.034);
    p.dot(-0.24, 0.04, 0.04, p.sec); p.dot(0.24, 0.04, 0.04, p.sec);
    // bubbles
    p.circ(-0.44, -0.3, 0.05, null, true, DW);
    p.circ(0.45, -0.42, 0.04, null, true, DW);
    p.circ(0.4, -0.24, 0.03, null, true, DW);
  },

  turtle(p) {
    // flippers + tail
    p.ell(-0.34, 0.3, 0.13, 0.06, p.folD, 0.6);
    p.ell(0.3, 0.32, 0.13, 0.06, p.folD, -0.6);
    p.poly([[-0.42, 0.12], [-0.54, 0.2], [-0.4, 0.24]], p.folD);
    // head
    p.circ(0.42, 0.02, 0.11, p.folL);
    p.dot(0.46, -0.02, 0.028, p.ink);
    p.path((c) => { c.moveTo(0.46, 0.06); c.quadraticCurveTo(0.52, 0.08, 0.5, 0.11); }, p.ink, 0.028);
    // shell dome
    p.shape(p.fol, (c) => {
      c.moveTo(-0.44, 0.22);
      c.quadraticCurveTo(-0.42, -0.3, 0, -0.34);
      c.quadraticCurveTo(0.4, -0.3, 0.38, 0.22);
      c.quadraticCurveTo(0, 0.32, -0.44, 0.22);
    });
    if (p.pat) {
      for (const [x, y, r] of [[-0.2, -0.12, 0.07], [0.08, -0.18, 0.08], [0.22, 0.02, 0.06], [-0.08, 0.08, 0.06]])
        p.dot(x, y, r, p.pri);
    } else {
      // shell plates
      p.ell(-0.02, -0.04, 0.2, 0.17, null);
      p.line(-0.4, 0.1, -0.2, 0.02, p.folD, 0.034);
      p.line(0.36, 0.1, 0.16, 0.0, p.folD, 0.034);
      p.line(-0.02, -0.32, -0.02, -0.2, p.folD, 0.034);
      p.dot(-0.02, -0.04, 0.045, p.pri);
    }
    p.wave(0, 0.46, 0.88);
  },

  'fish-school'(p) {
    const fish = (x, y, s, fill, flip = 1) => {
      p.shape(fill, (c) => {
        c.moveTo(x - flip * s, y);
        c.quadraticCurveTo(x - flip * s * 0.2, y - s * 0.62, x + flip * s * 0.55, y - s * 0.3);
        c.quadraticCurveTo(x + flip * s, y, x + flip * s * 0.55, y + s * 0.3);
        c.quadraticCurveTo(x - flip * s * 0.2, y + s * 0.62, x - flip * s, y);
      });
      p.poly([[x - flip * s * 0.85, y], [x - flip * s * 1.35, y - s * 0.55],
              [x - flip * s * 1.35, y + s * 0.55]], fill);
      p.dot(x + flip * s * 0.55, y - s * 0.08, s * 0.11, p.ink);
      if (p.pat) p.line(x + flip * s * 0.15, y - s * 0.42, x + flip * s * 0.15, y + s * 0.42, p.light, 0.04);
    };
    fish(-0.08, -0.22, 0.24, p.pri);
    fish(0.14, 0.1, 0.2, p.sec);
    fish(-0.24, 0.22, 0.17, p.fol);
    fish(0.3, -0.34, 0.13, mix(p.seaD, p.pri, 0.35));
    fish(-0.36, -0.02, 0.12, p.gold, -1);
    for (const [x, y, r] of [[0.42, 0.3, 0.04], [0.34, 0.42, 0.03], [-0.44, 0.42, 0.035]])
      p.circ(x, y, r, null, true, DW);
  },

  buoy(p) {
    // chain below
    for (let i = 0; i < 3; i++) p.circ(0, 0.34 + i * 0.09, 0.032, null, true, DW);
    // conical body with bands (pattern: chevron)
    p.poly([[-0.26, 0.3], [0.26, 0.3], [0.15, -0.14], [-0.15, -0.14]], p.pri);
    p.poly([[-0.21, 0.08], [0.21, 0.08], [0.235, 0.2], [-0.235, 0.2]], p.light, false);
    if (p.pat) p.poly([[-0.225, 0.16], [0, 0.02], [0.225, 0.16], [0.2, 0.26], [0, 0.12], [-0.2, 0.26]], p.sec, false);
    p.poly([[-0.26, 0.3], [0.26, 0.3], [0.15, -0.14], [-0.15, -0.14]], null);
    // mast + topmark + lamp
    p.line(0, -0.14, 0, -0.34, p.ink, 0.04);
    p.poly([[-0.13, -0.34], [0.13, -0.34], [0, -0.52]], p.sec);
    p.circ(0, -0.2, 0.055, p.gold);
    p.ell(0, 0.32, 0.34, 0.07, mix(p.sea, p.parch, 0.3));
    p.waves(0.44, 0.86);
  },

  anchor(p) {
    const metal = mix(p.ink, p.pri, 0.35);
    // rope from the ring
    p.path((c) => { c.moveTo(0.05, -0.42);
      c.quadraticCurveTo(0.34, -0.5, 0.4, -0.28);
      c.quadraticCurveTo(0.44, -0.12, 0.34, -0.06); }, p.sec, 0.045);
    // ring + shank + stock
    p.circ(0, -0.36, 0.11, null, true, 0.07);
    p.tube([[0, -0.28], [0, 0.34]], metal, 0.075);
    p.tube([[-0.26, -0.14], [0.26, -0.14]], p.wood, 0.065);
    p.dot(-0.28, -0.14, 0.045, p.woodD); p.dot(0.28, -0.14, 0.045, p.woodD);
    // arms + flukes
    p.tube([[-0.38, 0.08], [-0.3, 0.36], [0, 0.44], [0.3, 0.36], [0.38, 0.08]], metal, 0.075);
    p.poly([[-0.48, 0.16], [-0.3, 0.02], [-0.26, 0.2]], p.pri);
    p.poly([[0.48, 0.16], [0.3, 0.02], [0.26, 0.2]], p.pri);
    if (p.pat) p.circ(0, 0.02, 0.07, p.gold); // medallion on the shank
  },

  mountain(p) {
    // far peak
    p.poly([[0.02, 0.44], [0.34, -0.3], [0.54, 0.44]], p.stoneD);
    p.poly([[0.34, -0.3], [0.43, -0.12], [0.36, -0.16], [0.3, -0.1], [0.25, -0.14]], p.light);
    // near peak, two faces (colourway tints the lit face)
    p.poly([[-0.52, 0.44], [-0.14, -0.42], [-0.02, 0.44]], p.land);
    p.poly([[-0.14, -0.42], [0.24, 0.44], [-0.02, 0.44]], mix(p.land, p.pri, 0.45));
    p.flag(-0.14, -0.56, 1, p.pri, 0.15);
    p.poly([[-0.32, 0.16], [0.1, 0.16], [0.17, 0.29], [-0.39, 0.29]], mix(p.pri, p.land, 0.2), false);
    p.poly([[-0.14, -0.42], [-0.02, -0.18], [-0.1, -0.22], [-0.16, -0.14], [-0.24, -0.2]], p.light);
    // ridge shading (pattern: contour lines)
    if (p.pat) for (const [y, x0, x1] of [[0.02, -0.3, 0.08], [0.2, -0.38, 0.16]])
      p.path((c) => { c.moveTo(x0, y); c.quadraticCurveTo(-0.05, y + 0.07, x1, y); }, p.landE, 0.03);
    else p.line(-0.14, -0.1, -0.06, 0.3, p.landE, 0.03);
    // pines at the foot + cloud
    for (const x of [-0.42, 0.36, 0.46]) {
      p.poly([[x - 0.06, 0.46], [x + 0.06, 0.46], [x, 0.28]], p.fol);
    }
    p.ell(-0.36, -0.38, 0.13, 0.06, p.light, 0, false);
    p.ell(-0.26, -0.42, 0.09, 0.055, p.light, 0, false);
  },

  volcano(p) {
    // smoke
    p.circ(-0.08, -0.46, 0.09, p.stone, false);
    p.circ(0.08, -0.52, 0.07, p.stone, false);
    p.circ(0.2, -0.44, 0.05, p.stone, false);
    // cone, two faces
    p.poly([[-0.5, 0.46], [-0.14, -0.24], [0.02, 0.46]], p.landE);
    p.poly([[0.02, 0.46], [0.16, -0.24], [0.5, 0.46]], mix(p.landE, p.pri, 0.25));
    // crater + lava
    p.ell(0.01, -0.26, 0.17, 0.07, p.dark);
    p.ell(0.01, -0.27, 0.11, 0.045, p.pri, 0, false);
    p.shape(p.pri, (c) => {
      c.moveTo(-0.03, -0.22);
      c.quadraticCurveTo(-0.1, 0.05, -0.05, 0.3);
      c.quadraticCurveTo(-0.02, 0.42, 0.05, 0.44);
      c.quadraticCurveTo(0.03, 0.2, 0.07, -0.05);
      c.quadraticCurveTo(0.08, -0.16, 0.05, -0.22);
    }, false);
    p.dot(-0.16, 0.34, 0.04, p.sec); p.dot(0.2, 0.4, 0.035, p.pri);
    if (p.pat) for (const [x, y] of [[-0.24, -0.36], [0.3, -0.3], [0.36, -0.44], [-0.34, -0.22]])
      p.spark(x, y, 0.045, p.sec); // erupted sparks
    else for (const [x, y] of [[-0.3, 0.3], [0.34, 0.26]])
      p.poly([[x - 0.07, 0.46], [x + 0.07, 0.46], [x, y]], p.stoneD);
  },

  pine(p) {
    p.mound(0.46, 0.66);
    p.rect(-0.045, 0.24, 0.09, 0.24, p.wood);
    // tiered triangles, darkest at the bottom
    const tiers = [[0.42, 0.34, p.folD], [0.34, 0.1, p.fol], [0.26, -0.12, p.fol], [0.17, -0.32, p.folL]];
    for (const [w, y, fill] of tiers)
      p.poly([[-w, y], [w, y], [0, y - 0.34]], fill);
    if (p.pat) for (const [x, y] of [[-0.2, 0.16], [0.16, 0.2], [-0.12, -0.06], [0.1, -0.16], [0, -0.34]])
      p.dot(x, y, 0.04, p.pri); // cones / baubles
    else p.spark(0, -0.52, 0.055, p.gold);
    p.grass(-0.36, 0.52); p.grass(0.36, 0.52);
  },

  oak(p) {
    p.mound(0.46, 0.88);
    // trunk + branches
    p.tube([[0, 0.48], [-0.02, 0.14]], p.wood, 0.13);
    p.tube([[-0.02, 0.2], [-0.24, -0.02]], p.wood, 0.07);
    p.tube([[0, 0.18], [0.26, -0.04]], p.wood, 0.07);
    // swing from the right branch
    p.line(0.3, -0.02, 0.3, 0.26, p.ink, 0.026);
    p.rect(0.2, 0.26, 0.2, 0.045, p.pri);
    // canopy cloud
    for (const [x, y, r] of [[-0.26, -0.14, 0.2], [0.24, -0.16, 0.21], [0, -0.3, 0.24],
                              [-0.12, -0.05, 0.19], [0.14, -0.04, 0.18]])
      p.circ(x, y, r, p.fol);
    for (const [x, y, r] of [[-0.18, -0.24, 0.11], [0.16, -0.28, 0.1], [0, -0.12, 0.1]])
      p.circ(x, y, r, p.folL, false);
    // acorns (pattern: many; plain: few)
    const acorns = p.pat
      ? [[-0.3, -0.06], [-0.1, -0.34], [0.12, -0.4], [0.32, -0.1], [0.02, -0.2], [-0.22, -0.28]]
      : [[-0.28, -0.1], [0.3, -0.14]];
    for (const [x, y] of acorns) p.dot(x, y, 0.038, p.pri);
    p.grass(-0.4, 0.52); p.grass(0.44, 0.52);
  },

  palm(p) {
    p.waves(0.44, 0.92);
    p.ell(0, 0.42, 0.34, 0.09, p.sand);
    // curved trunk with rings
    p.tube([[0, 0.42], [0.06, 0.05], [0.16, -0.24]], p.wood, 0.085);
    for (const [x, y] of [[0.02, 0.28], [0.05, 0.12], [0.1, -0.04]])
      p.line(x - 0.045, y, x + 0.045, y - 0.02, p.woodD, 0.028);
    // fronds
    const top = [0.16, -0.26];
    for (const [cx, cy, ex, ey] of [
      [-0.28, -0.52, -0.48, -0.3], [-0.1, -0.58, -0.34, -0.44],
      [0.16, -0.6, 0.02, -0.5], [0.44, -0.56, 0.52, -0.34],
      [0.52, -0.4, 0.56, -0.14], [-0.34, -0.36, -0.52, -0.12],
    ]) p.tubeQ(top, [cx, cy], [ex, ey], p.pat ? mix(p.fol, p.sec, 0.55) : p.fol, 0.055);
    // coconuts (pattern: golden fruit cluster)
    p.circ(0.1, -0.18, 0.055, p.pri);
    p.circ(0.22, -0.17, 0.055, p.sec);
    if (p.pat) p.circ(0.16, -0.1, 0.045, p.gold);
  },

  cypress(p) {
    p.mound(0.46, 0.6);
    p.rect(-0.04, 0.3, 0.08, 0.18, p.wood);
    // tall flame teardrop
    p.shape(p.folD, (c) => {
      c.moveTo(0, -0.52);
      c.quadraticCurveTo(0.2, -0.2, 0.17, 0.12);
      c.quadraticCurveTo(0.15, 0.34, 0, 0.38);
      c.quadraticCurveTo(-0.15, 0.34, -0.17, 0.12);
      c.quadraticCurveTo(-0.2, -0.2, 0, -0.52);
    });
    // inner swirls
    p.path((c) => { c.moveTo(-0.07, 0.28); c.quadraticCurveTo(0.08, 0.05, -0.03, -0.24); }, p.folL, 0.04);
    p.path((c) => { c.moveTo(0.08, 0.3); c.quadraticCurveTo(-0.02, 0.12, 0.05, -0.08); }, p.fol, 0.035);
    if (p.pat) for (const [x, y] of [[-0.08, -0.3], [0.09, -0.12], [-0.1, 0.08], [0.07, 0.24]])
      p.dot(x, y, 0.052, p.pri);
    else for (const [x, y] of [[-0.09, -0.18], [0.08, 0.16]]) p.dot(x, y, 0.04, p.pri);
    for (const x of [-0.3, 0.3]) p.poly([[x - 0.07, 0.5], [x + 0.07, 0.5], [x, 0.4]], p.stoneD);
  },

  mushroom(p) {
    p.mound(0.46, 0.84);
    // stem
    p.poly([[-0.11, 0.46], [0.11, 0.46], [0.08, 0.08], [-0.08, 0.08]], p.light);
    // cap
    p.shape(p.pri, (c) => {
      c.moveTo(-0.42, 0.1);
      c.quadraticCurveTo(-0.4, -0.34, 0, -0.38);
      c.quadraticCurveTo(0.4, -0.34, 0.42, 0.1);
      c.quadraticCurveTo(0, 0.0, -0.42, 0.1);
    });
    if (p.pat) { // stripes instead of spots
      for (const x of [-0.22, 0, 0.22])
        p.path((c) => { c.moveTo(x, -0.34 + Math.abs(x) * 0.5);
          c.quadraticCurveTo(x * 1.25, -0.14, x * 1.35, 0.04); }, p.light, 0.055);
    } else {
      for (const [x, y, r] of [[-0.2, -0.16, 0.07], [0.12, -0.24, 0.06], [0.26, -0.04, 0.05], [-0.05, -0.05, 0.045]])
        p.dot(x, y, r, p.light);
    }
    // gills
    for (const x of [-0.24, -0.12, 0, 0.12, 0.24])
      p.line(x, 0.06, x * 0.6, 0.14, p.sand, 0.03);
    // little companions
    for (const [x, s, fill] of [[-0.38, 0.55, p.sec], [0.4, 0.42, p.fol]]) {
      p.rect(x - 0.035 * s * 2, 0.46 - 0.16 * s, 0.07 * s * 2, 0.16 * s, p.light);
      p.shape(fill, (c) => {
        c.moveTo(x - 0.16 * s * 1.4, 0.46 - 0.14 * s);
        c.quadraticCurveTo(x, 0.46 - 0.52 * s, x + 0.16 * s * 1.4, 0.46 - 0.14 * s);
        c.quadraticCurveTo(x, 0.46 - 0.2 * s, x - 0.16 * s * 1.4, 0.46 - 0.14 * s);
      });
    }
    p.grass(-0.48, 0.52); p.grass(0.5, 0.52);
  },

  crystal(p) {
    const shard = (pts, fill) => {
      p.poly(pts, fill);
      p.line(pts[0][0], pts[0][1], (pts[1][0] + pts[3][0]) / 2, (pts[1][1] + pts[3][1]) / 2, p.light, 0.03);
    };
    shard([[-0.34, 0.4], [-0.2, 0.42], [-0.3, -0.06], [-0.44, 0.02]], mix(p.sea, p.sec, 0.4));
    shard([[0.36, 0.4], [0.2, 0.42], [0.28, -0.14], [0.44, -0.04]], mix(p.sea, p.fol, 0.35));
    shard([[0, -0.48], [0.16, 0.42], [-0.16, 0.42], [-0.1, -0.2]], mix(p.sea, p.pri, 0.45));
    if (p.pat) p.poly([[0, -0.48], [0.16, 0.42], [0.02, 0.42], [0.03, -0.2]], p.priL, false);
    // base rocks + sparkles
    p.poly([[-0.48, 0.5], [-0.36, 0.38], [-0.14, 0.46], [0.08, 0.38], [0.3, 0.46], [0.46, 0.4], [0.5, 0.5]], p.stoneD);
    p.spark(-0.36, -0.3, 0.06, p.pri);
    p.spark(0.4, -0.36, 0.05, p.sec);
    p.spark(0.24, -0.44, 0.04, p.gold);
  },

  waterfall(p) {
    // rainbow arcs behind (pattern: double rainbow)
    p.path((c) => c.arc(0, -0.02, 0.46, Math.PI, 0), p.pri, 0.045);
    if (p.pat) p.path((c) => c.arc(0, -0.02, 0.37, Math.PI, 0), p.sec, 0.045);
    // cliffs
    p.poly([[-0.5, 0.42], [-0.5, -0.2], [-0.16, -0.26], [-0.14, 0.42]], p.landE);
    p.poly([[0.5, 0.42], [0.5, -0.2], [0.16, -0.26], [0.14, 0.42]], mix(p.landE, p.pri, 0.2));
    p.ell(-0.33, -0.24, 0.19, 0.07, p.fol, 0, false);
    p.ell(0.33, -0.24, 0.19, 0.07, p.fol, 0, false);
    // falls
    p.rect(-0.15, -0.26, 0.3, 0.62, mix(p.sea, p.parch, 0.4));
    for (const x of [-0.08, 0, 0.08])
      p.path((c) => { c.moveTo(x, -0.24); c.quadraticCurveTo(x + 0.03, 0.05, x, 0.34); }, p.light, 0.04);
    p.line(0, -0.26, 0, 0.36, p.seaD, 0.03);
    // pool + mist
    p.ell(0, 0.42, 0.42, 0.1, p.sea);
    p.circ(-0.14, 0.34, 0.07, p.light, false);
    p.circ(0.12, 0.33, 0.06, p.light, false);
    p.wave(0, 0.44, 0.6, p.seaD, 0.03);
  },

  cave(p) {
    // rock mound
    p.shape(p.landE, (c) => {
      c.moveTo(-0.5, 0.46);
      c.quadraticCurveTo(-0.48, -0.24, -0.12, -0.38);
      c.quadraticCurveTo(0.28, -0.46, 0.44, -0.1);
      c.quadraticCurveTo(0.52, 0.16, 0.5, 0.46);
    });
    p.path((c) => { c.moveTo(-0.36, -0.12); c.quadraticCurveTo(-0.2, -0.3, 0.02, -0.34); }, mix(p.landE, p.parch, 0.4), 0.04);
    // dark opening
    p.arch(0, 0.16, 0.46, 0.62, p.dark);
    p.path((c) => c.arc(0, -0.08, 0.27, Math.PI, 0), p.pri, 0.055);
    // stalactites
    for (const [x, len] of [[-0.14, 0.16], [0, 0.22], [0.14, 0.14]])
      p.poly([[x - 0.05, -0.1], [x + 0.05, -0.1], [x, -0.1 + len]], p.stone, false);
    // glowing crystals inside (pattern: a treasure glow instead)
    if (p.pat) {
      p.circ(0, 0.36, 0.11, p.gold);
      p.spark(0, 0.36, 0.16, p.sec);
    } else {
      p.poly([[-0.15, 0.46], [-0.03, 0.46], [-0.09, 0.2]], p.pri);
      p.poly([[0.01, 0.46], [0.15, 0.46], [0.08, 0.26]], p.sec);
      p.spark(-0.08, 0.2, 0.045, p.pri);
    }
    // grass cap + stones
    for (const x of [-0.3, -0.05, 0.22]) p.grass(x, -0.36 + Math.abs(x) * 0.25);
    for (const x of [-0.42, 0.42]) p.ell(x, 0.46, 0.09, 0.05, p.stoneD);
  },

  tent(p) {
    p.mound(0.46, 0.92);
    // guy ropes + stakes
    p.line(-0.3, 0.1, -0.5, 0.44, p.ink, 0.026);
    p.line(0.3, 0.1, 0.5, 0.44, p.ink, 0.026);
    // tent body
    p.poly([[-0.42, 0.46], [0.42, 0.46], [0, -0.38]], p.pri);
    if (p.pat) { // horizontal stripes following the slope
      p.poly([[-0.27, 0.16], [0.27, 0.16], [0.19, 0.0], [-0.19, 0.0]], p.light, false);
      p.poly([[-0.13, -0.12], [0.13, -0.12], [0.06, -0.26], [-0.06, -0.26]], p.light, false);
      p.poly([[-0.42, 0.46], [0.42, 0.46], [0, -0.38]], null);
    }
    // door flap
    p.poly([[-0.15, 0.46], [0.15, 0.46], [0, 0.02]], p.dark);
    p.poly([[0.15, 0.46], [0.3, 0.46], [0, 0.02]], p.priL);
    p.flag(0, -0.56, 1, p.sec, 0.19);
    p.grass(-0.46, 0.52); p.grass(0.46, 0.52);
  },

  campfire(p) {
    // smoke curl
    p.path((c) => { c.moveTo(0.02, -0.42);
      c.quadraticCurveTo(-0.1, -0.5, 0.0, -0.56); }, p.stoneD, 0.035);
    // flames, layered (pattern: blue-heart flame)
    const flame = (x, y, w, h, fill) => p.shape(fill, (c) => {
      c.moveTo(x, y - h);
      c.quadraticCurveTo(x + w, y - h * 0.35, x + w * 0.55, y);
      c.quadraticCurveTo(x, y + h * 0.12, x - w * 0.55, y);
      c.quadraticCurveTo(x - w, y - h * 0.35, x, y - h);
    }, false);
    flame(0, 0.24, 0.24, 0.62, p.pri);
    flame(-0.13, 0.26, 0.15, 0.44, p.sec);
    flame(0.14, 0.26, 0.14, 0.4, p.sec);
    flame(0, 0.26, 0.12, 0.36, p.pat ? mix(p.sea, p.pri, 0.3) : p.gold);
    // sparks
    for (const [x, y] of [[-0.28, -0.2], [0.3, -0.28], [0.22, -0.02], [-0.34, 0.02]])
      p.spark(x, y, 0.04, p.gold);
    // crossed logs
    p.tube([[-0.34, 0.42], [0.3, 0.24]], p.wood, 0.085);
    p.tube([[0.34, 0.42], [-0.3, 0.24]], p.woodD, 0.085);
    p.circ(-0.36, 0.43, 0.055, p.sand);
    p.circ(0.36, 0.43, 0.055, p.sand);
    // stone ring
    for (const x of [-0.42, -0.22, 0, 0.22, 0.42])
      p.ell(x, 0.48, 0.09, 0.055, p.stoneD);
  },

  well(p) {
    p.mound(0.47, 0.8);
    // posts + roof
    p.rect(-0.3, -0.28, 0.07, 0.52, p.wood);
    p.rect(0.23, -0.28, 0.07, 0.52, p.wood);
    p.poly([[-0.44, -0.24], [0.44, -0.24], [0, -0.52]], p.roof);
    if (p.pat) p.line(-0.3, -0.24, 0, -0.46, p.light, 0.04),
               p.line(0.3, -0.24, 0, -0.46, p.light, 0.04);
    // windlass + rope + bucket
    p.rect(-0.26, -0.2, 0.52, 0.08, p.woodD);
    p.line(0.3, -0.16, 0.42, -0.16, p.ink, 0.035);
    p.line(0.42, -0.16, 0.42, -0.05, p.ink, 0.035);
    p.line(0, -0.12, 0, 0.08, p.ink, 0.028);
    p.poly([[-0.09, 0.08], [0.09, 0.08], [0.07, 0.22], [-0.07, 0.22]], p.sec);
    p.line(-0.085, 0.14, 0.085, 0.14, p.ink, 0.028);
    // stone drum
    p.rect(-0.34, 0.24, 0.68, 0.24, p.stone);
    p.ell(0, 0.24, 0.34, 0.09, p.dark);
    p.ell(0, 0.24, 0.34, 0.09, null);
    for (const x of [-0.17, 0, 0.17]) p.line(x, 0.3, x, 0.48, p.stoneD, 0.03);
    p.grass(-0.44, 0.52); p.grass(0.44, 0.52);
  },

  fountain(p) {
    // falling water arcs
    for (const dir of [-1, 1]) {
      p.path((c) => { c.moveTo(dir * 0.06, -0.3);
        c.quadraticCurveTo(dir * 0.34, -0.26, dir * 0.36, 0.14); }, p.seaD, 0.04);
      p.path((c) => { c.moveTo(dir * 0.16, -0.02);
        c.quadraticCurveTo(dir * 0.4, 0.02, dir * 0.42, 0.2); }, p.seaD, 0.034);
      p.dot(dir * 0.37, 0.2, 0.03, p.seaD);
    }
    // central pillar + upper bowl + finial
    p.poly([[-0.07, 0.24], [0.07, 0.24], [0.05, -0.08], [-0.05, -0.08]], p.stone);
    p.shape(mix(p.stone, p.pri, 0.45), (c) => {
      c.moveTo(-0.24, -0.1);
      c.quadraticCurveTo(0, 0.06, 0.24, -0.1);
      c.quadraticCurveTo(0, -0.18, -0.24, -0.1);
    });
    p.ell(0, -0.12, 0.24, 0.055, p.sea);
    p.rect(-0.035, -0.3, 0.07, 0.16, p.stone);
    p.circ(0, -0.36, 0.065, p.pri);
    if (p.pat) p.spark(0, -0.36, 0.11, p.gold);
    // basin
    p.poly([[-0.46, 0.2], [0.46, 0.2], [0.36, 0.44], [-0.36, 0.44]], p.stone);
    p.poly([[-0.425, 0.3], [0.425, 0.3], [0.4, 0.39], [-0.4, 0.39]], p.pri, false);
    p.ell(0, 0.2, 0.46, 0.1, p.pat ? p.sec : p.sea);
    p.ell(0, 0.2, 0.46, 0.1, null);
    p.wave(0, 0.21, 0.6, p.seaD, 0.03);
    p.rect(-0.42, 0.44, 0.84, 0.07, p.stoneD);
  },

  'market-stall'(p) {
    // posts + counter
    p.rect(-0.42, -0.2, 0.06, 0.64, p.wood);
    p.rect(0.36, -0.2, 0.06, 0.64, p.wood);
    p.rect(-0.44, 0.16, 0.88, 0.28, p.wood);
    p.line(-0.44, 0.3, 0.44, 0.3, p.woodD, 0.035);
    // striped awning with scalloped edge (pattern: secondary stripes)
    const stripe = p.pat ? p.sec : p.pri;
    for (let i = 0; i < 6; i++) {
      const x0 = -0.5 + i * (1 / 6), x1 = x0 + 1 / 6;
      p.poly([[x0, -0.14], [x1, -0.14], [x1 - 0.03, -0.4], [x0 + 0.03, -0.4]],
             i % 2 ? p.light : stripe, false);
      p.circ((x0 + x1) / 2, -0.13, 1 / 12, i % 2 ? p.light : stripe, false);
    }
    p.poly([[-0.5, -0.14], [0.5, -0.14], [0.41, -0.4], [-0.41, -0.4]], null);
    // goods on the counter
    const goods = [[-0.3, p.pri], [-0.18, p.sec], [-0.06, p.gold], [0.08, p.fol], [0.2, p.pri], [0.32, p.sec]];
    for (const [x, fill] of goods) p.circ(x, 0.1, 0.065, fill);
    for (const [x, fill] of [[-0.24, p.gold], [0.02, p.pri], [0.26, p.fol]])
      p.circ(x, 0.0, 0.06, fill);
    // hanging lantern + crate below
    p.line(0.42, -0.14, 0.42, -0.02, p.ink, 0.026);
    p.circ(0.42, 0.04, 0.05, p.gold);
    p.rect(-0.38, 0.32, 0.2, 0.14, p.woodD, false);
  },

  cart(p) {
    // shafts / handles
    p.tube([[0.3, 0.08], [0.52, 0.3]], p.wood, 0.045);
    p.tube([[0.3, 0.2], [0.52, 0.42]], p.wood, 0.045);
    // load: sacks + barrel (pattern: hay mound)
    if (p.pat) {
      p.shape(p.gold, (c) => {
        c.moveTo(-0.42, 0.02);
        c.quadraticCurveTo(-0.3, -0.34, 0.0, -0.36);
        c.quadraticCurveTo(0.3, -0.34, 0.36, 0.02);
      });
      for (const x of [-0.2, 0, 0.18])
        p.path((c) => { c.moveTo(x, -0.3); c.quadraticCurveTo(x + 0.05, -0.16, x, -0.04); }, p.sec, 0.035);
    } else {
      p.ell(-0.24, -0.1, 0.17, 0.14, p.sand);
      p.ell(0.04, -0.14, 0.16, 0.15, mix(p.sand, p.pri, 0.35));
      p.shape(p.sec, (c) => {
        c.moveTo(0.2, 0.02); c.quadraticCurveTo(0.16, -0.14, 0.2, -0.28);
        c.lineTo(0.38, -0.28); c.quadraticCurveTo(0.42, -0.14, 0.38, 0.02);
      });
      p.line(0.18, -0.13, 0.4, -0.13, p.ink, 0.03);
    }
    // bed
    p.poly([[-0.46, 0.02], [0.42, 0.02], [0.36, 0.22], [-0.4, 0.22]], p.wood);
    p.line(-0.44, 0.12, 0.4, 0.12, p.woodD, 0.035);
    // big spoked wheels
    for (const [x, r] of [[-0.28, 0.17], [0.22, 0.14]]) {
      p.circ(x, 0.48 - r, r, mix(p.parch, p.wood, 0.25), true, 0.055);
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 4;
        p.line(x - Math.cos(a) * r, 0.48 - r - Math.sin(a) * r,
               x + Math.cos(a) * r, 0.48 - r + Math.sin(a) * r, p.woodD, 0.03);
      }
      p.circ(x, 0.48 - r, 0.045, p.pri);
    }
    p.line(-0.5, 0.5, 0.5, 0.5, p.landE, 0.035);
  },

  balloon(p) {
    // envelope
    p.shape(p.pri, (c) => {
      c.moveTo(0, 0.14);
      c.quadraticCurveTo(-0.42, 0.02, -0.4, -0.24);
      c.quadraticCurveTo(-0.38, -0.52, 0, -0.52);
      c.quadraticCurveTo(0.38, -0.52, 0.4, -0.24);
      c.quadraticCurveTo(0.42, 0.02, 0, 0.14);
    });
    if (p.pat) { // horizontal bands
      p.path((c) => { c.moveTo(-0.4, -0.3); c.quadraticCurveTo(0, -0.2, 0.4, -0.3); }, p.light, 0.09);
      p.path((c) => { c.moveTo(-0.34, -0.02); c.quadraticCurveTo(0, 0.06, 0.34, -0.02); }, p.sec, 0.09);
    } else {     // vertical gores
      for (const dir of [-1, 1]) {
        p.path((c) => { c.moveTo(dir * 0.13, -0.5);
          c.quadraticCurveTo(dir * 0.3, -0.2, dir * 0.08, 0.1); }, p.light, 0.085);
        p.path((c) => { c.moveTo(dir * 0.28, -0.44);
          c.quadraticCurveTo(dir * 0.4, -0.18, dir * 0.16, 0.08); }, p.sec, 0.06);
      }
    }
    p.shape(null, (c) => {
      c.moveTo(0, 0.14);
      c.quadraticCurveTo(-0.42, 0.02, -0.4, -0.24);
      c.quadraticCurveTo(-0.38, -0.52, 0, -0.52);
      c.quadraticCurveTo(0.38, -0.52, 0.4, -0.24);
      c.quadraticCurveTo(0.42, 0.02, 0, 0.14);
    });
    // rigging + basket + sandbags
    p.line(-0.14, 0.1, -0.13, 0.3, p.ink, 0.028);
    p.line(0.14, 0.1, 0.13, 0.3, p.ink, 0.028);
    p.dot(0, 0.2, 0.035, p.sec); // burner flame
    p.poly([[-0.16, 0.3], [0.16, 0.3], [0.12, 0.5], [-0.12, 0.5]], p.wood);
    p.line(-0.15, 0.4, 0.15, 0.4, p.woodD, 0.035);
    p.ell(-0.2, 0.42, 0.055, 0.08, p.sand);
    p.ell(0.2, 0.42, 0.055, 0.08, p.sand);
  },

  kite(p) {
    p.ell(-0.38, 0.42, 0.14, 0.06, p.light, 0, false);
    p.ell(0.4, -0.44, 0.12, 0.055, p.light, 0, false);
    // diamond, quadrant colours (pattern: all primary + stripe)
    const top = [0.02, -0.5], right = [0.34, -0.14], bot = [0.02, 0.3], left = [-0.3, -0.14];
    const ctr = [0.02, -0.14];
    if (p.pat) {
      p.poly([top, right, bot, left], p.pri);
      p.poly([left, right, [0.2, 0.02], [-0.16, 0.02]], p.light, false);
      p.poly([top, right, bot, left], null);
    } else {
      p.poly([top, right, ctr], p.pri);
      p.poly([right, bot, ctr], p.sec);
      p.poly([bot, left, ctr], p.fol);
      p.poly([left, top, ctr], p.gold);
    }
    p.line(top[0], top[1], bot[0], bot[1], p.ink, 0.028);
    p.line(left[0], left[1], right[0], right[1], p.ink, 0.028);
    // tail with bows + string
    p.path((c) => { c.moveTo(0.02, 0.3);
      c.quadraticCurveTo(-0.16, 0.44, -0.34, 0.4); }, p.ink, 0.028);
    for (const [x, y, fill] of [[-0.08, 0.4, p.sec], [-0.22, 0.43, p.pri], [-0.36, 0.4, p.gold]]) {
      p.poly([[x, y], [x - 0.07, y - 0.045], [x - 0.07, y + 0.045]], fill);
      p.poly([[x, y], [x + 0.07, y - 0.045], [x + 0.07, y + 0.045]], fill);
    }
    p.path((c) => { c.moveTo(0.02, -0.05);
      c.quadraticCurveTo(0.3, 0.2, 0.44, 0.48); }, p.ink, 0.024);
  },

  'compass-rose'(p) {
    p.circ(0, 0, 0.48, null, true, 0.035);
    p.circ(0, 0, 0.4, null, true, DW);
    // 8 points: long cardinals, short diagonals, split light/dark halves
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 - Math.PI / 2;
      const len = i % 2 === 0 ? 0.47 : 0.32;
      const wid = i % 2 === 0 ? 0.085 : 0.06;
      const tip = [Math.cos(a) * len, Math.sin(a) * len];
      const q = [-Math.sin(a), Math.cos(a)];
      const fillA = i % 2 === 0 ? (i % 4 === 0 ? p.pri : p.sec) : p.ink;
      p.poly([[0, 0], tip, [q[0] * wid, q[1] * wid]], fillA, false);
      p.poly([[0, 0], [-q[0] * wid, -q[1] * wid], tip],
             p.pat ? p.light : mix(p.parch, p.pri, 0.35), false);
      p.poly([[0, 0], tip, [q[0] * wid, q[1] * wid]], null, true, DW);
      p.poly([[0, 0], [-q[0] * wid, -q[1] * wid], tip], null, true, DW);
    }
    p.circ(0, 0, 0.075, p.gold);
    p.dot(0, 0, 0.03, p.pri);
  },

  'sun-face'(p) {
    // rays (pattern: wavy rays instead of triangles)
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      const d = [Math.cos(a), Math.sin(a)], q = [-d[1], d[0]];
      if (p.pat) {
        p.path((c) => {
          c.moveTo(d[0] * 0.34, d[1] * 0.34);
          c.quadraticCurveTo(d[0] * 0.42 + q[0] * 0.05, d[1] * 0.42 + q[1] * 0.05,
                             d[0] * 0.5, d[1] * 0.5);
        }, i % 2 ? p.sec : p.pri, 0.055);
      } else {
        p.poly([[d[0] * 0.33 + q[0] * 0.055, d[1] * 0.33 + q[1] * 0.055],
                [d[0] * 0.33 - q[0] * 0.055, d[1] * 0.33 - q[1] * 0.055],
                [d[0] * 0.52, d[1] * 0.52]], i % 2 ? p.sec : p.pri);
      }
    }
    p.circ(0, 0, 0.33, p.gold);
    p.circ(0, 0, 0.27, null, true, DW);
    // serene face: closed eyes, nose, smile, cheeks
    for (const x of [-0.12, 0.12])
      p.path((c) => { c.moveTo(x - 0.055, -0.06); c.quadraticCurveTo(x, -0.01, x + 0.055, -0.06); }, p.ink, 0.036);
    p.path((c) => { c.moveTo(0.01, -0.04); c.quadraticCurveTo(-0.03, 0.05, 0.02, 0.08); }, p.ink, 0.032);
    p.path((c) => { c.moveTo(-0.1, 0.13); c.quadraticCurveTo(0, 0.21, 0.1, 0.13); }, p.ink, 0.036);
    p.dot(-0.19, 0.07, 0.045, p.pri);
    p.dot(0.19, 0.07, 0.045, p.pri);
  },

  moon(p) {
    // crescent as a single closed path (no background masking needed)
    p.shape(mix(p.gold, p.pri, 0.45), (c) => {
      c.arc(-0.06, 0, 0.42, Math.PI * 0.42, Math.PI * 1.58, false);
      c.quadraticCurveTo(-0.2, 0, -0.06 + Math.cos(Math.PI * 0.42) * 0.42,
                             Math.sin(Math.PI * 0.42) * 0.42);
    });
    // craters along the lit limb
    for (const [x, y, r] of [[-0.34, -0.16, 0.05], [-0.4, 0.08, 0.04], [-0.28, 0.26, 0.045]])
      p.circ(x, y, r, mix(p.gold, p.ink, 0.18), false);
    // sleeping profile face
    p.path((c) => { c.moveTo(-0.24, -0.08); c.quadraticCurveTo(-0.17, -0.03, -0.1, -0.08); }, p.ink, 0.036);
    p.path((c) => { c.moveTo(-0.3, 0.12); c.quadraticCurveTo(-0.23, 0.17, -0.17, 0.12); }, p.ink, 0.034);
    p.dot(-0.34, 0.05, 0.04, p.pri);
    // stars (pattern: ring of stars)
    if (p.pat) for (const [x, y] of [[0.3, -0.38], [0.44, -0.12], [0.4, 0.18], [0.24, 0.4]])
      p.spark(x, y, 0.06, p.pri);
    else {
      p.spark(0.34, -0.34, 0.085, p.pri);
      p.spark(0.42, 0.08, 0.06, p.sec);
      p.dot(0.26, 0.36, 0.032, p.pri);
      p.dot(0.14, -0.44, 0.028, p.sec);
    }
    p.ell(-0.2, 0.46, 0.18, 0.06, p.light, 0, false);
  },

  'treasure-chest'(p) {
    // coins + gems spilling over the lid line
    for (const [x, y] of [[-0.26, -0.2], [-0.1, -0.26], [0.08, -0.27], [0.24, -0.21]])
      p.circ(x, y, 0.065, p.gold);
    p.poly([[0, -0.38], [0.055, -0.3], [0, -0.22], [-0.055, -0.3]], p.pri);
    p.poly([[-0.34, -0.3], [-0.29, -0.24], [-0.34, -0.18], [-0.39, -0.24]], p.fol);
    // lid (pattern: striped lid)
    p.shape(p.wood, (c) => {
      c.moveTo(-0.44, -0.08);
      c.quadraticCurveTo(-0.42, -0.36, 0, -0.38);
      c.quadraticCurveTo(0.42, -0.36, 0.44, -0.08);
    });
    if (p.pat) for (const x of [-0.24, 0, 0.24])
      p.path((c) => { c.moveTo(x, -0.36 + Math.abs(x) * 0.35);
        c.quadraticCurveTo(x * 1.15, -0.2, x * 1.2, -0.08); }, p.sec, 0.095);
    // body + bands
    p.rect(-0.44, -0.08, 0.88, 0.5, p.wood);
    p.line(-0.44, 0.1, 0.44, 0.1, p.woodD, 0.035);
    p.line(-0.44, 0.28, 0.44, 0.28, p.woodD, 0.035);
    for (const x of [-0.3, 0.3]) p.rect(x - 0.045, -0.3, 0.09, 0.72, p.priD, false);
    // lock plate
    p.rrect(-0.1, -0.16, 0.2, 0.24, 0.04, p.pri);
    p.circ(0, -0.05, 0.045, p.dark, false);
    p.rect(-0.02, -0.05, 0.04, 0.09, p.dark, false);
    // side handles + spilled coins
    p.path((c) => c.arc(-0.46, 0.14, 0.07, Math.PI * 0.5, Math.PI * 1.5), p.ink, 0.04);
    p.path((c) => c.arc(0.46, 0.14, 0.07, -Math.PI * 0.5, Math.PI * 0.5), p.ink, 0.04);
    p.circ(-0.3, 0.48, 0.05, p.gold);
    p.circ(0.34, 0.48, 0.05, p.gold);
  },

  crown(p) {
    p.spark(-0.44, -0.34, 0.06, p.pri);
    p.spark(0.44, -0.2, 0.05, p.sec);
    // points with orb finials
    p.poly([[-0.42, 0.3], [-0.46, -0.22], [-0.2, 0.02], [0, -0.34],
            [0.2, 0.02], [0.46, -0.22], [0.42, 0.3]], p.gold);
    p.circ(-0.46, -0.3, 0.065, p.pri);
    p.circ(0, -0.43, 0.075, p.sec);
    p.circ(0.46, -0.3, 0.065, p.fol);
    // inner shading (pattern: ermine spots)
    if (p.pat) for (const [x, y] of [[-0.28, 0.14], [0, 0.02], [0.28, 0.14], [-0.13, -0.06], [0.13, -0.06]])
      p.dot(x, y, 0.04, p.ink);
    else {
      p.poly([[-0.2, 0.02], [0, -0.34], [0.02, 0.3], [-0.16, 0.3]], mix(p.gold, p.pri, 0.3), false);
      p.poly([[0.2, 0.02], [0.46, -0.22], [0.42, 0.3], [0.18, 0.3]], mix(p.gold, p.sec, 0.3), false);
    }
    // jewelled band
    p.rect(-0.44, 0.3, 0.88, 0.17, p.pri);
    p.circ(0, 0.385, 0.06, p.sec);
    p.circ(-0.26, 0.385, 0.05, p.fol);
    p.circ(0.26, 0.385, 0.05, p.gold);
    p.dot(-0.4, 0.385, 0.03, p.light); p.dot(0.4, 0.385, 0.03, p.light);
  },

  bell(p) {
    // sound arcs
    for (const dir of [-1, 1]) {
      p.path((c) => c.arc(dir * 0.18, 0.02, 0.3, dir > 0 ? -0.7 : Math.PI - 0.7,
                                              dir > 0 ? 0.7 : Math.PI + 0.7), p.seaD, 0.04);
      p.path((c) => c.arc(dir * 0.18, 0.02, 0.42, dir > 0 ? -0.55 : Math.PI - 0.55,
                                              dir > 0 ? 0.55 : Math.PI + 0.55), p.sec, 0.04);
    }
    // yoke beam + rope
    p.rect(-0.34, -0.46, 0.68, 0.11, p.wood);
    p.path((c) => { c.moveTo(0.3, -0.35); c.quadraticCurveTo(0.42, -0.1, 0.36, 0.14); }, p.ink, 0.032);
    p.circ(0, -0.3, 0.06, p.woodD);
    // bell body
    p.shape(p.pri, (c) => {
      c.moveTo(-0.13, -0.28);
      c.quadraticCurveTo(-0.26, -0.2, -0.27, 0.08);
      c.quadraticCurveTo(-0.28, 0.24, -0.38, 0.3);
      c.lineTo(0.38, 0.3);
      c.quadraticCurveTo(0.28, 0.24, 0.27, 0.08);
      c.quadraticCurveTo(0.26, -0.2, 0.13, -0.28);
      c.quadraticCurveTo(0, -0.34, -0.13, -0.28);
    });
    p.path((c) => { c.moveTo(-0.16, -0.16); c.quadraticCurveTo(-0.2, 0.06, -0.24, 0.24); }, p.priL, 0.055);
    if (p.pat) p.line(-0.3, 0.12, 0.3, 0.12, p.light, 0.05); // engraved band
    p.rect(-0.38, 0.3, 0.76, 0.09, p.sec);
    p.circ(0, 0.46, 0.065, p.ink); // clapper
  },

  telescope(p) {
    p.spark(0.44, -0.46, 0.07, p.gold);
    p.dot(0.28, -0.52, 0.03, p.pri);
    p.spark(-0.42, -0.34, 0.05, p.sec);
    // tripod
    p.tube([[0, 0.08], [-0.34, 0.48]], p.wood, 0.055);
    p.tube([[0, 0.08], [0.34, 0.48]], p.wood, 0.055);
    p.tube([[0, 0.08], [0.02, 0.48]], p.woodD, 0.05);
    // tube, angled up-right, in banded sections
    const a = -0.72; // direction angle
    const d = [Math.cos(a), Math.sin(a)], q = [-d[1], d[0]];
    const seg = (t0, t1, w0, w1, fill) => {
      const P = (t, w) => [d[0] * t + q[0] * w, 0.02 + d[1] * t + q[1] * w];
      p.poly([P(t0, -w0), P(t1, -w1), P(t1, w1), P(t0, w0)], fill);
    };
    seg(-0.34, -0.16, 0.045, 0.06, p.woodD);          // eyepiece
    seg(-0.16, 0.14, 0.085, 0.105, p.pri);            // main barrel
    seg(0.14, 0.3, 0.115, 0.13, p.gold);              // collar
    seg(0.3, 0.52, 0.12, 0.145, p.pat ? p.sec : p.priD); // objective bell
    const lens = [d[0] * 0.52, 0.02 + d[1] * 0.52];
    p.ell(lens[0], lens[1], 0.05, 0.145, mix(p.sea, p.parch, 0.45), a);
    p.circ(0, 0.06, 0.075, p.ink); // mount
    p.dot(0, 0.06, 0.032, p.gold);
  },

  globe(p) {
    // meridian ring + axis
    p.ell(0, -0.08, 0.42, 0.42, null, 0, true);
    p.line(-0.3, -0.44, 0.3, 0.28, p.ink, 0.035);
    // sphere
    p.circ(0, -0.08, 0.37, p.sea);
    // continents (pattern: one big continent vs scattered islands)
    const landFill = p.pat ? p.pri : p.fol;
    if (p.pat) {
      for (const [x, y, r] of [[-0.14, -0.22, 0.16], [0.06, -0.12, 0.15], [-0.02, 0.06, 0.13], [0.16, -0.28, 0.1]])
        p.circ(x, y, r, landFill, false);
    } else {
      for (const [x, y, r] of [[-0.18, -0.24, 0.12], [0.14, -0.3, 0.09], [0.2, -0.02, 0.11],
                                [-0.08, 0.1, 0.1], [-0.28, 0.02, 0.07]])
        p.circ(x, y, r, landFill, false);
    }
    p.circ(0, -0.08, 0.37, null);
    // graticule
    p.ell(0, -0.08, 0.16, 0.37, null, 0, true);
    p.path((c) => { c.moveTo(-0.37, -0.08); c.quadraticCurveTo(0, 0.02, 0.37, -0.08); }, p.ink, DW);
    p.dot(-0.32, -0.42, 0.04, p.pri); // axis finial
    // stand
    p.poly([[-0.07, 0.3], [0.07, 0.3], [0.05, 0.42], [-0.05, 0.42]], p.wood);
    p.rect(-0.24, 0.42, 0.48, 0.08, p.woodD);
  },

  scroll(p) {
    // parchment sheet
    p.shape(p.light, (c) => {
      c.moveTo(-0.36, -0.3);
      c.quadraticCurveTo(0, -0.38, 0.36, -0.3);
      c.lineTo(0.36, 0.3);
      c.quadraticCurveTo(0, 0.38, -0.36, 0.3);
    });
    // rolled ends
    for (const dir of [-1, 1]) {
      p.rrect(dir * 0.36 - 0.055, -0.36, 0.11, 0.72, 0.05, p.sand);
      p.ell(dir * 0.36, -0.36, 0.055, 0.035, p.parch);
      p.dot(dir * 0.36, -0.36, 0.02, p.woodD);
    }
    // treasure route: dashed path to an X (pattern: route to a circled isle)
    p.ctx.save();
    if (p.ctx.setLineDash) p.ctx.setLineDash([0.055, 0.045]);
    p.path((c) => { c.moveTo(-0.26, 0.22);
      c.quadraticCurveTo(-0.1, -0.05, 0.05, 0.05);
      c.quadraticCurveTo(0.16, 0.12, 0.22, -0.12); }, p.pri, 0.04);
    p.ctx.restore();
    p.circ(-0.26, 0.22, 0.04, p.sec);
    if (p.pat) { p.circ(0.22, -0.14, 0.085, null, true, 0.04); p.dot(0.22, -0.14, 0.035, p.fol); }
    else {
      p.line(0.15, -0.21, 0.29, -0.07, p.pri, 0.05);
      p.line(0.29, -0.21, 0.15, -0.07, p.pri, 0.05);
    }
    // coast squiggles + seal
    p.path((c) => { c.moveTo(-0.28, -0.2); c.quadraticCurveTo(-0.16, -0.28, -0.05, -0.2); }, p.seaD, 0.032);
    p.circ(0.24, 0.24, 0.06, p.sec);
    p.dot(0.24, 0.24, 0.028, p.gold);
  },

  hourglass(p) {
    // caps + pillars
    p.rect(-0.3, -0.5, 0.6, 0.1, p.wood);
    p.rect(-0.3, 0.4, 0.6, 0.1, p.wood);
    p.rect(-0.34, -0.54, 0.68, 0.06, p.pri, false);
    p.rect(-0.34, 0.48, 0.68, 0.06, p.pri, false);
    for (const x of [-0.26, 0.26]) {
      p.rect(x - 0.035, -0.4, 0.07, 0.8, p.woodD);
      p.dot(x, 0, 0.045, p.gold);
    }
    // glass bulbs
    p.shape(mix(p.sea, p.parch, 0.55), (c) => {
      c.moveTo(-0.18, -0.4); c.lineTo(0.18, -0.4);
      c.quadraticCurveTo(0.16, -0.14, 0.035, -0.02);
      c.quadraticCurveTo(0.16, 0.14, 0.18, 0.4);
      c.lineTo(-0.18, 0.4);
      c.quadraticCurveTo(-0.16, 0.14, -0.035, -0.02);
      c.quadraticCurveTo(-0.16, -0.14, -0.18, -0.4);
    });
    // sand: top reservoir (pattern: nearly empty vs full), stream, pile
    if (p.pat) p.poly([[-0.1, -0.14], [0.1, -0.14], [0, -0.03]], p.sec, false);
    else p.shape(p.sec, (c) => {
      c.moveTo(-0.16, -0.38); c.lineTo(0.16, -0.38);
      c.quadraticCurveTo(0.1, -0.16, 0, -0.05);
      c.quadraticCurveTo(-0.1, -0.16, -0.16, -0.38);
    }, false);
    p.line(0, -0.02, 0, 0.3, p.sec, 0.03);
    p.poly([[-0.15, 0.4], [0.15, 0.4], [0, 0.24]], p.sec, false);
    p.spark(0.38, -0.3, 0.05, p.gold);
    p.spark(-0.4, 0.24, 0.045, p.pri);
  },

  key(p) {
    // shaft + collar + teeth (drawn first, bow overlaps)
    const keyMetal = mix(p.gold, p.pri, 0.42); // body carries the colourway
    p.tube([[-0.08, 0.02], [0.4, 0.34]], keyMetal, 0.085);
    p.poly([[0.26, 0.22], [0.35, 0.29], [0.28, 0.42], [0.19, 0.35]], keyMetal);
    p.poly([[0.1, 0.13], [0.19, 0.2], [0.13, 0.32], [0.04, 0.25]], keyMetal);
    p.circ(0.02, 0.06, 0.075, p.pri);
    // bow ring with gem
    p.circ(-0.24, -0.18, 0.21, null, true, 0.1);
    p.circ(-0.24, -0.18, 0.21, null, true, DW);
    if (p.pat) { // heart-shaped bow insert: small diamond gem
      p.poly([[-0.24, -0.3], [-0.13, -0.18], [-0.24, -0.06], [-0.35, -0.18]], p.pri);
      p.dot(-0.24, -0.18, 0.035, p.light);
    } else {
      p.circ(-0.24, -0.18, 0.075, p.sec);
      p.dot(-0.27, -0.21, 0.028, p.light);
    }
    p.spark(0.42, -0.28, 0.065, p.pri);
    p.spark(-0.46, 0.3, 0.05, p.sec);
    p.dot(0.14, -0.4, 0.03, p.gold);
  },

  'star-chart'(p) {
    p.rect(-0.44, -0.36, 0.88, 0.72, p.dark);
    p.rect(-0.44, -0.36, 0.88, 0.72, null);
    p.rect(-0.38, -0.3, 0.76, 0.6, null, true, DW);
    // orbit rings
    p.circ(0.08, 0.02, 0.24, null, true, DW);
    p.circ(0.08, 0.02, 0.14, null, true, DW);
    p.dot(0.08, 0.02, 0.04, p.gold);
    p.dot(0.3, -0.08, 0.045, p.pri);
    // constellation (pattern: a different asterism)
    const stars = p.pat
      ? [[-0.32, 0.2], [-0.2, 0.02], [-0.26, -0.18], [-0.08, -0.24], [0.02, -0.08]]
      : [[-0.34, -0.2], [-0.22, -0.05], [-0.3, 0.14], [-0.12, 0.22], [-0.04, 0.06]];
    p.path((c) => { c.moveTo(stars[0][0], stars[0][1]);
      for (let i = 1; i < stars.length; i++) c.lineTo(stars[i][0], stars[i][1]); },
      mix(p.parch, p.pri, 0.5), 0.028);
    for (const [x, y] of stars) p.spark(x, y, 0.05, p.gold);
    // crescent + scattered stars + corner pins
    p.shape(p.sec, (c) => {
      c.arc(0.3, 0.22, 0.09, Math.PI * 0.4, Math.PI * 1.6, false);
      c.quadraticCurveTo(0.36, 0.22, 0.3 + Math.cos(Math.PI * 0.4) * 0.09,
                             0.22 + Math.sin(Math.PI * 0.4) * 0.09);
    }, false);
    for (const [x, y] of [[-0.36, -0.26], [0.36, -0.26], [-0.36, 0.26], [0.36, 0.26]])
      p.dot(x, y, 0.03, p.pri);
    p.dot(-0.16, -0.26, 0.025, p.light);
    p.dot(0.2, 0.26, 0.025, p.light);
  },

  quill(p) {
    // ink pot
    p.poly([[-0.42, 0.3], [-0.14, 0.3], [-0.18, 0.5], [-0.38, 0.5]], p.dark);
    p.ell(-0.28, 0.3, 0.14, 0.045, p.seaD);
    p.rect(-0.34, 0.22, 0.12, 0.08, p.pri);
    // feather vane
    p.shape(p.light, (c) => {
      c.moveTo(-0.24, 0.34);
      c.quadraticCurveTo(-0.3, -0.18, 0.14, -0.44);
      c.quadraticCurveTo(0.34, -0.54, 0.42, -0.5);
      c.quadraticCurveTo(0.36, -0.12, 0.02, 0.12);
      c.quadraticCurveTo(-0.12, 0.24, -0.24, 0.34);
    });
    // coloured tip (pattern: banded feather)
    if (p.pat) {
      p.path((c) => { c.moveTo(-0.05, -0.3); c.quadraticCurveTo(0.14, -0.22, 0.24, -0.3); }, p.pri, 0.07);
      p.path((c) => { c.moveTo(-0.16, -0.1); c.quadraticCurveTo(0.02, -0.02, 0.12, -0.1); }, p.sec, 0.07);
    } else {
      p.shape(p.pri, (c) => {
        c.moveTo(0.14, -0.44);
        c.quadraticCurveTo(0.34, -0.54, 0.42, -0.5);
        c.quadraticCurveTo(0.4, -0.3, 0.3, -0.16);
        c.quadraticCurveTo(0.18, -0.28, 0.14, -0.44);
      }, false);
    }
    // shaft + barbs
    p.path((c) => { c.moveTo(-0.26, 0.38);
      c.quadraticCurveTo(-0.05, -0.05, 0.36, -0.46); }, p.woodD, 0.04);
    for (const [x0, y0, x1, y1] of [[-0.12, 0.12, -0.26, 0.02], [0.0, -0.06, -0.16, -0.16],
                                    [0.12, -0.22, -0.02, -0.32], [0.06, 0.02, 0.2, -0.06],
                                    [0.18, -0.16, 0.3, -0.22]])
      p.line(x0, y0, x1, y1, mix(p.ink, p.parch, 0.35), 0.024);
    p.dot(0.3, 0.36, 0.04, p.pri); // ink drop
    p.path((c) => { c.moveTo(0.06, 0.44); c.quadraticCurveTo(0.2, 0.38, 0.36, 0.44); }, p.pri, 0.035);
  },

  cactus(p) {
    p.ell(0, 0.44, 0.42, 0.09, p.sand);
    // arms (thick outlined tubes)
    p.tube([[-0.1, 0.05], [-0.32, 0.05], [-0.34, -0.22]], p.fol, 0.13);
    p.tube([[0.1, -0.08], [0.32, -0.08], [0.34, -0.32]], p.fol, 0.13);
    // main column
    p.rrect(-0.14, -0.44, 0.28, 0.9, 0.14, p.fol);
    for (const x of [-0.07, 0, 0.07])
      p.line(x, -0.36, x, 0.4, p.folD, 0.028);
    // spines
    for (const [x, y] of [[-0.1, -0.2], [0.1, -0.28], [-0.34, -0.1], [0.34, -0.2], [0.09, 0.12], [-0.09, 0.24]])
      p.dot(x, y, 0.022, p.light);
    // flower crown (pattern: fruit instead of flower)
    if (p.pat) {
      p.circ(-0.07, -0.48, 0.055, p.pri);
      p.circ(0.07, -0.48, 0.055, p.sec);
      p.circ(0, -0.54, 0.055, p.gold);
    } else {
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        p.ell(Math.cos(a) * 0.07, -0.48 + Math.sin(a) * 0.045, 0.055, 0.04, p.pri, a);
      }
      p.dot(0, -0.48, 0.04, p.gold);
    }
    for (const x of [-0.38, 0.4]) p.poly([[x - 0.07, 0.48], [x + 0.07, 0.48], [x, 0.38]], p.stoneD);
    p.dot(-0.3, 0.4, 0.035, p.sec);
  },

  iceberg(p) {
    // below-water bulk
    p.poly([[-0.4, 0.16], [0.4, 0.16], [0.16, 0.48], [-0.12, 0.52]], mix(p.sea, p.pri, 0.3));
    p.line(-0.2, 0.3, 0.05, 0.44, p.seaD, 0.03);
    // jagged peak above water
    p.poly([[-0.46, 0.16], [-0.34, -0.12], [-0.2, -0.04], [-0.08, -0.42],
            [0.06, -0.18], [0.2, -0.34], [0.32, -0.08], [0.46, 0.16]], p.light);
    p.poly([[-0.08, -0.42], [0.06, -0.18], [0.02, 0.16], [-0.16, 0.16], [-0.2, -0.04]],
           mix(p.sea, p.parch, 0.45), false);
    p.poly([[0.2, -0.34], [0.32, -0.08], [0.46, 0.16], [0.26, 0.16]],
           mix(p.sea, p.pat ? p.sec : p.pri, 0.55), false);
    p.flag(-0.08, -0.58, 1, p.pat ? p.sec : p.pri, 0.17); // explorer's flag
    if (p.pat) { p.spark(0.38, -0.4, 0.06, p.pri); p.spark(0.44, -0.2, 0.045, p.gold); }
    p.wave(0, 0.18, 0.96);
    p.wave(0, 0.52, 0.7);
  },

  column(p) {
    // capital with volutes
    p.rect(-0.3, -0.46, 0.6, 0.09, p.pri);
    p.circ(-0.22, -0.3, 0.085, p.pri);
    p.circ(0.22, -0.3, 0.085, p.pri);
    p.dot(-0.22, -0.3, 0.035, p.light); p.dot(0.22, -0.3, 0.035, p.light);
    p.rect(-0.24, -0.38, 0.48, 0.16, p.stone);
    // fluted shaft (pattern: cracked / broken shaft)
    p.poly([[-0.19, 0.34], [0.19, 0.34], [0.16, -0.22], [-0.16, -0.22]], p.stone);
    for (const x of [-0.1, -0.035, 0.035, 0.1])
      p.line(x, -0.2, x * 1.15, 0.32, p.stoneD, 0.028);
    if (p.pat) {
      p.path((c) => { c.moveTo(-0.16, 0.02); c.lineTo(-0.04, 0.1);
        c.lineTo(0.06, 0.04); c.lineTo(0.17, 0.14); }, p.ink, 0.04);
      p.poly([[0.28, 0.48], [0.48, 0.48], [0.44, 0.3], [0.3, 0.34]], p.stone); // fallen chunk
    } else {
      // climbing vine
      p.path((c) => { c.moveTo(-0.2, 0.34);
        c.quadraticCurveTo(0.14, 0.18, -0.14, -0.02);
        c.quadraticCurveTo(-0.26, -0.14, -0.18, -0.24); }, p.folD, 0.04);
      for (const [x, y] of [[-0.05, 0.24], [0.02, 0.08], [-0.16, -0.1]])
        p.dot(x, y, 0.045, p.fol);
      p.dot(0.02, 0.08, 0.028, p.sec);
    }
    // base steps
    p.rect(-0.26, 0.34, 0.52, 0.08, p.stoneD);
    p.rect(-0.34, 0.42, 0.68, 0.09, p.stone);
  },

  lantern(p) {
    // glow rays
    p.ctx.globalAlpha = 0.55;
    for (const a of [-0.9, -0.45, 0, 0.45, 0.9, Math.PI - 0.45, Math.PI + 0.45]) {
      const d = [Math.sin(a), -Math.cos(a)];
      p.line(d[0] * 0.34, 0.02 + d[1] * 0.34, d[0] * 0.48, 0.02 + d[1] * 0.48, p.sec, 0.045);
    }
    p.ctx.globalAlpha = 1;
    // handle + cap
    p.path((c) => c.arc(0, -0.3, 0.13, Math.PI, 0), p.ink, 0.04);
    p.poly([[-0.24, -0.18], [0.24, -0.18], [0.1, -0.34], [-0.1, -0.34]], p.pri);
    p.dot(0, -0.38, 0.04, p.sec);
    // glass body (pattern: striped glass)
    p.poly([[-0.2, -0.18], [0.2, -0.18], [0.26, 0.3], [-0.26, 0.3]], p.gold);
    if (p.pat) for (const x of [-0.12, 0, 0.12])
      p.line(x, -0.18, x * 1.3, 0.3, p.pri, 0.05);
    else {
      // flame inside
      p.shape(p.sec, (c) => {
        c.moveTo(0, -0.08);
        c.quadraticCurveTo(0.1, 0.08, 0.05, 0.2);
        c.quadraticCurveTo(0, 0.26, -0.05, 0.2);
        c.quadraticCurveTo(-0.1, 0.08, 0, -0.08);
      }, false);
      p.dot(0, 0.14, 0.035, p.light);
    }
    p.line(-0.2, -0.18, -0.26, 0.3, p.ink, 0.04);
    p.line(0.2, -0.18, 0.26, 0.3, p.ink, 0.04);
    p.rect(-0.28, 0.3, 0.56, 0.1, p.pri);
    p.rect(-0.2, 0.4, 0.4, 0.07, p.priD);
  },

  signpost(p) {
    p.mound(0.46, 0.7);
    p.rect(-0.045, -0.42, 0.09, 0.9, p.wood);
    // arrow boards (pattern: boards swap sides)
    const boards = p.pat
      ? [[-1, -0.3, p.pri], [1, -0.08, p.sec], [-1, 0.14, p.gold]]
      : [[1, -0.3, p.pri], [-1, -0.08, p.sec], [1, 0.14, p.gold]];
    for (const [dir, y, fill] of boards) {
      p.poly([[0, y], [dir * 0.34, y], [dir * 0.46, y + 0.075],
              [dir * 0.34, y + 0.15], [0, y + 0.15]], fill);
      p.dot(dir * 0.08, y + 0.075, 0.025, p.ink);
      p.line(dir * 0.16, y + 0.075, dir * 0.3, y + 0.075, p.ink, 0.03);
    }
    // little bird on top
    p.ell(0.06, -0.48, 0.09, 0.065, mix(p.seaD, p.pri, 0.3), -0.3);
    p.circ(0.13, -0.54, 0.05, mix(p.seaD, p.pri, 0.3));
    p.poly([[0.17, -0.55], [0.25, -0.52], [0.17, -0.49]], p.sec);
    p.dot(0.14, -0.55, 0.018, p.ink);
    p.poly([[-0.02, -0.46], [-0.14, -0.38], [-0.04, -0.38]], p.sec);
    p.grass(-0.36, 0.52); p.grass(0.36, 0.52);
  },

  beehive(p) {
    // bees (pattern: a whole swarm)
    const bee = (x, y) => {
      p.ell(x - 0.03, y - 0.045, 0.04, 0.025, p.light, -0.6, false);
      p.ell(x + 0.03, y - 0.045, 0.04, 0.025, p.light, 0.6, false);
      p.ell(x, y, 0.055, 0.042, p.gold, 0.3);
      p.line(x - 0.015, y - 0.04, x + 0.005, y + 0.04, p.ink, 0.03);
    };
    bee(-0.38, -0.3); bee(0.4, -0.18);
    if (p.pat) { bee(0.34, -0.42); bee(-0.44, -0.02); bee(0.46, 0.14); }
    // stacked skep tiers
    const tiers = [[0.4, 0.44], [0.36, 0.24], [0.3, 0.05], [0.22, -0.13], [0.13, -0.29]];
    tiers.forEach(([w, y], i) => {
      p.shape(i % 2 ? p.gold : mix(p.gold, p.sec, 0.35), (c) => {
        c.moveTo(-w, y);
        c.quadraticCurveTo(-w, y - 0.2, 0, y - 0.2);
        c.quadraticCurveTo(w, y - 0.2, w, y);
        c.quadraticCurveTo(0, y + 0.05, -w, y);
      });
    });
    p.dot(0, -0.52, 0.045, p.pri); // top knob
    // entrance + honey drip
    p.arch(0, 0.32, 0.17, 0.22, p.dark);
    p.path((c) => { c.moveTo(0.12, 0.3); c.quadraticCurveTo(0.15, 0.4, 0.12, 0.46); }, p.pri, 0.04);
    // flowers at the foot
    p.mound(0.48, 0.88);
    for (const [x, fill] of [[-0.36, p.pri], [0.38, p.sec], [-0.2, p.gold]]) {
      p.line(x, 0.52, x, 0.42, p.folD, 0.028);
      p.circ(x, 0.4, 0.045, fill);
      p.dot(x, 0.4, 0.02, p.light);
    }
  },
};

// Fallback for an unknown kind: a survey flag on a mound, never a blank.
function drawFallback(p) {
  p.mound(0.44, 0.8);
  p.flag(0, -0.44, 1, p.pri, 0.88);
  p.circ(0, 0.18, 0.09, p.sec);
}

// ------------------------------------------------------------------ entry ---

export function drawLandmark(ctx, kind, x, y, s, rot, pal, variant) {
  const draw = DRAW[kind] || drawFallback;
  ctx.save();
  ctx.translate(x, y);
  if (rot) ctx.rotate(rot);
  ctx.scale(s, s);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  draw(makePen(ctx, pal, variant));
  ctx.restore();
}
