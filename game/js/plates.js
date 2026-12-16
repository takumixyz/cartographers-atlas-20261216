// plates.js — the twelve chart plates of The Cartographer's Atlas (data only).
//
// Each plate is a fictional island surveyed in a different ink-and-wash
// mood. Differences escalate 8 -> 19 (162 across the atlas); the clock
// grows with them but slightly slower, so later plates are tighter hunts.
// `vocab` weights bias which landmarks the generator draws (sea kinds vs
// land kinds set each island's character); `island` seeds the landmass:
//   blobs   number of overlapping land blobs
//   coast   coastline wobble amplitude (fraction of blob radius)
//   land    target land fraction of the panel (0..1)
//   density target object count per panel (generator clamps to 70..110)
//
// Palette keys (passed to drawLandmark as `pal`):
//   parchment panel ground · sea / seaDeep water washes · land / landEdge
//   island fill and coast stroke · ink outline · accent / accent2 colourways
//   roof / foliage material colours.

const CORE_VOCAB = {
  // Open water
  ship: 3, sailboat: 4, rowboat: 3, whale: 2, 'sea-serpent': 1.2,
  octopus: 1.5, turtle: 2, 'fish-school': 3, buoy: 3, anchor: 2,
  // Coastline
  lighthouse: 3, dock: 3, 'harbour-crane': 2, bridge: 1.5, palm: 3,
  waterfall: 1.2, cave: 1.5,
  // Settlements and structures
  cottage: 4, barn: 2.5, church: 2, tower: 2, castle: 1.5, windmill: 2,
  observatory: 1, pagoda: 1, pyramid: 0.8, obelisk: 1.2, statue: 1.2,
  arch: 1.5, gate: 1.5, waterwheel: 1.2, fountain: 1.5,
  'market-stall': 2.5, well: 2, tent: 2, campfire: 2, cart: 2,
  'treasure-chest': 1,
  // Wild land
  mountain: 2.5, volcano: 0.8, pine: 5, oak: 4, cypress: 3,
  mushroom: 2.5, crystal: 1.5,
  // Sky and chart emblems
  balloon: 1.2, kite: 1.5, 'compass-rose': 0.7, 'sun-face': 0.7,
  moon: 0.7, 'star-chart': 0.8, crown: 0.6, key: 0.8, bell: 1,
  hourglass: 0.6, telescope: 1, globe: 0.8, quill: 0.6, scroll: 0.8,
  cactus: 0.7, iceberg: 0.7, column: 1, lantern: 1.2, signpost: 1.2,
  beehive: 1,
};

// Build a plate vocabulary: core weights, theme multipliers, hard exclusions
// (an island with no pagodas should never grow one).
function vocab(multipliers = {}, exclude = []) {
  const out = { ...CORE_VOCAB };
  for (const [kind, mult] of Object.entries(multipliers)) {
    out[kind] = Math.round((out[kind] ?? 1) * mult * 100) / 100;
  }
  for (const kind of exclude) delete out[kind];
  return out;
}

export const PLATES = [
  {
    id: 'plate-01-bruma',
    name: 'Plate I — Isla Bruma',
    subtitle: 'the fog harbour at dawn',
    diffs: 8,
    time: 150,
    palette: {
      parchment: '#f3e2c2', sea: '#b8cdd0', seaDeep: '#7fa3a8',
      land: '#e8d29a', landEdge: '#a9803f', ink: '#4a3620',
      accent: '#c8553d', accent2: '#588157', roof: '#9c4a2f',
      foliage: '#6a994e',
    },
    vocab: vocab(
      { lighthouse: 2.2, ship: 1.8, dock: 2, buoy: 1.8, 'harbour-crane': 1.8, lantern: 2,
        whale: 1.5, cottage: 1.4, church: 1.4, palm: 0.3, pyramid: 0.2 },
      ['pagoda', 'volcano', 'crystal', 'sun-face'],
    ),
    island: { blobs: 3, coast: 0.06, land: 0.44, density: 80 },
  },
  {
    id: 'plate-02-verde',
    name: 'Plate II — Isla Verde',
    subtitle: 'the verdigris lagoon',
    diffs: 9,
    time: 160,
    palette: {
      parchment: '#eef0d8', sea: '#a8d5ba', seaDeep: '#5da271',
      land: '#d9e6a3', landEdge: '#5f7d3a', ink: '#2f4030',
      accent: '#e07a5f', accent2: '#3d8b7a', roof: '#b5651d',
      foliage: '#386641',
    },
    vocab: vocab(
      { palm: 2.4, turtle: 2, waterfall: 2.2, mushroom: 1.8, oak: 1.6, beehive: 2.2,
        'fish-school': 1.8, tent: 1.6, crystal: 1.4, pine: 0.4, cypress: 0.4 },
      ['pyramid', 'volcano', 'observatory', 'moon'],
    ),
    island: { blobs: 4, coast: 0.09, land: 0.42, density: 82 },
  },
  {
    id: 'plate-03-vellum',
    name: 'Plate III — Isla Vellum',
    subtitle: 'the sepia chart',
    diffs: 10,
    time: 170,
    palette: {
      parchment: '#ecd9ae', sea: '#d9c08a', seaDeep: '#b08d4f',
      land: '#e3c98f', landEdge: '#8a6224', ink: '#4b3418',
      accent: '#a63d2a', accent2: '#6b705c', roof: '#7f4f24',
      foliage: '#7a7a3a',
    },
    vocab: vocab(
      { scroll: 2.6, quill: 2.6, 'compass-rose': 2.4, 'sea-serpent': 2.2,
        'treasure-chest': 2, key: 2, hourglass: 2, globe: 2, ship: 1.6,
        balloon: 0.3, kite: 0.3 },
      ['pagoda', 'observatory', 'telescope'],
    ),
    island: { blobs: 3, coast: 0.12, land: 0.4, density: 84 },
  },
  {
    id: 'plate-04-tormenta',
    name: 'Plate IV — Isla Tormenta',
    subtitle: 'the slate storm coast',
    diffs: 11,
    time: 180,
    palette: {
      parchment: '#dde3e6', sea: '#93a8b8', seaDeep: '#5a7285',
      land: '#c3cdd2', landEdge: '#46586a', ink: '#26313d',
      accent: '#d1495b', accent2: '#30638e', roof: '#5b4a68',
      foliage: '#4a6b5d',
    },
    vocab: vocab(
      { lighthouse: 2, 'sea-serpent': 2, whale: 1.8, cave: 2, mountain: 1.8, iceberg: 2.4,
        pine: 1.8, ship: 1.6, anchor: 1.8, palm: 0.2, 'market-stall': 0.4,
        fountain: 0.3 },
      ['pagoda', 'pyramid', 'sun-face', 'balloon'],
    ),
    island: { blobs: 4, coast: 0.15, land: 0.46, density: 86 },
  },
  {
    id: 'plate-05-rosa',
    name: 'Plate V — Isla Rosa',
    subtitle: 'the rose dusk anchorage',
    diffs: 12,
    time: 190,
    palette: {
      parchment: '#f7e3d3', sea: '#e8b4b8', seaDeep: '#c47f8e',
      land: '#f2d5a0', landEdge: '#a15c48', ink: '#57332b',
      accent: '#b23a48', accent2: '#5e8c61', roof: '#8c3b54',
      foliage: '#7d9b57',
    },
    vocab: vocab(
      { sailboat: 2, church: 1.8, cottage: 1.8, 'market-stall': 2,
        fountain: 2, balloon: 1.8, kite: 1.8, oak: 1.5, volcano: 0.3,
        cave: 0.4 },
      ['pyramid', 'sea-serpent', 'crystal'],
    ),
    island: { blobs: 4, coast: 0.08, land: 0.48, density: 88 },
  },
  {
    id: 'plate-06-menta',
    name: 'Plate VI — Isla Menta',
    subtitle: 'the mint shallows',
    diffs: 13,
    time: 200,
    palette: {
      parchment: '#e6f2e4', sea: '#a3d9c5', seaDeep: '#57a773',
      land: '#e9e7b8', landEdge: '#4f772d', ink: '#274435',
      accent: '#ef476f', accent2: '#118ab2', roof: '#bc6c25',
      foliage: '#2d6a4f',
    },
    vocab: vocab(
      { turtle: 2.4, 'fish-school': 2.4, octopus: 2, palm: 2, rowboat: 2,
        mushroom: 2, crystal: 1.8, dock: 1.6, pine: 0.3, mountain: 0.4 },
      ['volcano', 'pyramid', 'castle', 'moon'],
    ),
    island: { blobs: 5, coast: 0.11, land: 0.38, density: 90 },
  },
  {
    id: 'plate-07-ocre',
    name: 'Plate VII — Isla Ocre',
    subtitle: 'the ochre desert isle',
    diffs: 14,
    time: 210,
    palette: {
      parchment: '#f4e3bb', sea: '#a9c6c0', seaDeep: '#6d9890',
      land: '#ecc987', landEdge: '#9a6b2f', ink: '#54381c',
      accent: '#bc4749', accent2: '#386641', roof: '#a44a24',
      foliage: '#8a9a5b',
    },
    vocab: vocab(
      { pyramid: 3.4, obelisk: 2.6, tent: 2.2, campfire: 2, crystal: 2, cactus: 3.2, column: 2,
        'sun-face': 2.6, palm: 1.8, statue: 2, arch: 2, oak: 0.15,
        pine: 0.15, waterfall: 0.1, mushroom: 0.3 },
      ['pagoda', 'waterwheel', 'moon'],
    ),
    island: { blobs: 3, coast: 0.05, land: 0.52, density: 92 },
  },
  {
    id: 'plate-08-violeta',
    name: 'Plate VIII — Isla Violeta',
    subtitle: 'the violet twilight',
    diffs: 15,
    time: 220,
    palette: {
      parchment: '#e8ddf0', sea: '#b8a9d9', seaDeep: '#7d6ba8',
      land: '#dcc7e8', landEdge: '#5e4b8b', ink: '#38294f',
      accent: '#e0a458', accent2: '#4f772d', roof: '#7b3f61',
      foliage: '#55705a',
    },
    vocab: vocab(
      { observatory: 2.6, telescope: 2.6, 'star-chart': 2.6, moon: 2.4,
        pagoda: 2.2, cypress: 2, balloon: 1.8, crystal: 1.8,
        'sun-face': 0.15, barn: 0.4 },
      ['pyramid', 'volcano'],
    ),
    island: { blobs: 5, coast: 0.1, land: 0.45, density: 94 },
  },
  {
    id: 'plate-09-cobre',
    name: 'Plate IX — Isla Cobre',
    subtitle: 'the copper autumn',
    diffs: 16,
    time: 230,
    palette: {
      parchment: '#f2dfc4', sea: '#b5c4b1', seaDeep: '#7d9070',
      land: '#e8c48f', landEdge: '#8c5a2b', ink: '#4a2f1d',
      accent: '#b3402a', accent2: '#5f6f3e', roof: '#8a3324',
      foliage: '#c17c28',
    },
    vocab: vocab(
      { windmill: 2.4, barn: 2.4, cart: 2.2, oak: 2, waterwheel: 2.2, signpost: 2.4, beehive: 1.8,
        bridge: 2, cottage: 1.8, mushroom: 1.8, palm: 0.15, octopus: 0.4 },
      ['pagoda', 'pyramid', 'sea-serpent'],
    ),
    island: { blobs: 4, coast: 0.07, land: 0.54, density: 96 },
  },
  {
    id: 'plate-10-coral',
    name: 'Plate X — Isla Coral',
    subtitle: 'the coral shallows',
    diffs: 17,
    time: 240,
    palette: {
      parchment: '#fdf0d5', sea: '#8fd0c5', seaDeep: '#3a9a8c',
      land: '#f6dd9e', landEdge: '#b07d3c', ink: '#3d405b',
      accent: '#e4572e', accent2: '#f2a65a', roof: '#c75146',
      foliage: '#588157',
    },
    vocab: vocab(
      { octopus: 2.6, turtle: 2.2, 'fish-school': 2.2, sailboat: 2,
        palm: 2.2, dock: 2, 'market-stall': 2, kite: 2, pine: 0.2,
        mountain: 0.3, cypress: 0.3 },
      ['volcano', 'pyramid', 'moon', 'castle'],
    ),
    island: { blobs: 6, coast: 0.13, land: 0.4, density: 98 },
  },
  {
    id: 'plate-11-nocturna',
    name: 'Plate XI — Isla Nocturna',
    subtitle: 'the indigo night chart',
    diffs: 18,
    time: 250,
    palette: {
      parchment: '#232f4a', sea: '#1a2740', seaDeep: '#101a2e',
      land: '#33456a', landEdge: '#c9b458', ink: '#e8dcc0',
      accent: '#e0a458', accent2: '#7fb5b0', roof: '#8c4a5a',
      foliage: '#4a7a6b',
    },
    vocab: vocab(
      { moon: 3, 'star-chart': 3, lighthouse: 2.4, observatory: 2.4, lantern: 2.6, iceberg: 1.6,
        telescope: 2.4, 'sea-serpent': 2, whale: 1.8, campfire: 2.2,
        crystal: 2, tent: 1.8 },
      ['sun-face', 'kite', 'market-stall'],
    ),
    island: { blobs: 5, coast: 0.12, land: 0.47, density: 100 },
  },
  {
    id: 'plate-12-aurelia',
    name: 'Plate XII — Isla Aurelia',
    subtitle: 'the gilded final chart',
    diffs: 19,
    time: 260,
    palette: {
      parchment: '#f0e0b6', sea: '#cfd8c3', seaDeep: '#94a187',
      land: '#e9d194', landEdge: '#8a6224', ink: '#3a2a12',
      accent: '#a41623', accent2: '#2a5d4f', roof: '#7f2d1e',
      foliage: '#5f772d',
    },
    vocab: vocab(
      { castle: 2.6, crown: 3, key: 2.6, 'treasure-chest': 2.6, globe: 2.4, column: 2.4,
        statue: 2.2, gate: 2.2, arch: 2.2, 'compass-rose': 2.4, ship: 1.8,
        bell: 2.2 },
      ['volcano'],
    ),
    island: { blobs: 6, coast: 0.16, land: 0.5, density: 102 },
  },
];

export default PLATES;
