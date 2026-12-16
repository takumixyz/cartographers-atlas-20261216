// main.js — boot, screens, HUD and render loop for The Cartographer's Atlas.
// Design space 1280x800, stage scaled to fit the window.
//
// Wiring (module contracts):
//   plates.js  PLATES                     world.js  generatePlate(def, seed)
//   state.js   createGame() — scoring, modes, persistence, screen machine;
//              this file only presents it (DOM sheets + HUD) and feeds it
//              plates/worlds. Events: find/miss/hint/win/fail/plateclear/…
//   input.js   attachInput(canvas, game, {getPanelRects, …}) — pointer,
//              keyboard reticle, lens. Panel rects must be in canvas CSS
//              pixels relative to the canvas box, so they are scaled by
//              the stage transform (canvasRect.width / 1280).
//   audio.js   createAudio() — find(streak)/miss/hint/win/fail/click,
//              startAmbient/stopAmbient, setMuted, unlock on gesture.
//   render.js  drawBackdrop + drawPanel(ctx, world, side, view).
//
// Screenshot states are real game states with a frozen clock and
// in-memory storage (nothing persists):
//   ?shot=cover|atlas|play|lens|complete&seed=..&found=n&plate=i

import { PLATES } from './plates.js';
import { generatePlate } from './world.js';
import { createGame, dailyPlateIndex, dailySeed, dateKey, starsFor } from './state.js';
import { attachInput } from './input.js';
import { createAudio } from './audio.js';
import { drawPanel, drawBackdrop, LAYOUT, roman, formatTime } from './render.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

/* ================= plates ================= */

// plates.js names already carry "Plate IV — "; the HUD/cartouche add the
// plate number themselves, so strip the prefix for display.
const PLATE_DEFS = (Array.isArray(PLATES) ? PLATES : []).map((p, i) => ({
  ...p,
  index: i,
  displayName: String(p.name || `Isle ${roman(i + 1)}`).replace(/^Plate\s+[IVXLCDM]+\s*[—-]\s*/i, ''),
}));
const TOTAL_DIFFS = PLATE_DEFS.reduce((a, p) => a + (p.diffs || 0), 0);

/* ================= game + audio + local view settings ================= */

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

const game = createGame(SHOT ? { storage: memoryStorage() } : {});
const audio = createAudio({ muted: !game.settings.sound });

// View-only settings that state.js does not own.
const VIEW_SETTINGS_KEY = 'cartographers-atlas-view-v1';
const viewSettings = { ambient: true, labels: true, particles: true };
try {
  Object.assign(viewSettings, JSON.parse(localStorage.getItem(VIEW_SETTINGS_KEY) || '{}'));
} catch (e) { /* defaults stand */ }
function saveViewSettings() {
  if (SHOT) return;
  try { localStorage.setItem(VIEW_SETTINGS_KEY, JSON.stringify(viewSettings)); } catch (e) {}
}

/* ================= UI state (presentation only) ================= */

const UI = {
  domScreen: 'cover',     // cover|atlas|how|settings|playing|pause|complete|failed
  returnTo: 'cover',
  atlasMode: 'campaign',
  particles: [], ripples: [],
  clock: SHOT ? 2.35 : 0, // frozen in shot mode: identical captures
  shake: 0,
  pendingCompleteAt: 0,   // brief delay so the final ring/sparkle lands
  lastTickSecond: -1,
  settingUp: false,       // suppress event side-effects while staging scenes
};

const canvas = $('board');
const ctx = canvas.getContext('2d');
let DPR = 1;

const GAME_TO_DOM = { howto: 'how' };
const DOM_TO_GAME = { how: 'howto' };

function showDOM(name) {
  UI.domScreen = name;
  for (const s of ['cover', 'atlas', 'how', 'settings', 'pause', 'complete', 'failed'])
    $(`screen-${s}`).classList.toggle('hidden', s !== name);
  const inGame = ['playing', 'pause', 'complete', 'failed'].includes(name);
  $('hud').classList.toggle('hidden', !(inGame || name === 'cover'));
  $('log').classList.toggle('hidden', !inGame);
  if (name === 'atlas') buildAtlas();
  if (name === 'cover') syncCover();
  syncHUD();
}

// Navigate both machines. Playing/pause/complete/failed are normally
// driven by state.js itself (startPlate/pause/win/fail events below).
function go(name) {
  game.setScreen(DOM_TO_GAME[name] || name);
  showDOM(name);
}
function openSheet(name) {
  if (UI.domScreen !== name) UI.returnTo = UI.domScreen;
  if (name === 'atlas') audio.pageTurn();
  go(name);
}
function closeSheet() {
  const back = UI.returnTo;
  // Atlas opened from a result sheet: Back goes to the cover, not back
  // into the result (which would loop complete <-> atlas with no exit).
  if (back === 'complete' || back === 'failed') { quitToCover(); return; }
  go(['playing', 'pause', 'cover', 'atlas'].includes(back) ? back : 'cover');
}

/* ================= HUD / log / toast ================= */

function syncCover() {
  const stars = Object.values(game.progress.stars).reduce((a, b) => a + (b || 0), 0);
  const done = Object.values(game.progress.stars).filter(s => s > 0).length;
  $('cover-progress').textContent = done
    ? `${done} of 12 plates surveyed · ${stars} of 36 stars`
    : 'No plates surveyed yet — the atlas awaits.';
}

function syncHUD() {
  const def = PLATE_DEFS[game.plateIndex] || PLATE_DEFS[0];
  if (def) {
    $('hud-plate-no').textContent = `PLATE ${roman((game.plateIndex >= 0 ? game.plateIndex : 0) + 1)}`;
    $('hud-plate-name').textContent = def.displayName;
  }
  $('hud-mode').textContent = {
    campaign: 'CAMPAIGN',
    timed: 'TIMED · DOUBLE SCORE',
    daily: `DAILY PLATE · ${dateKey()}`,
    endless: `ENDLESS · PLATE ${game.endlessLevel + 1} OF THE RUN`,
  }[game.mode] || game.mode.toUpperCase();
  $('hud-remaining-num').textContent = String(Math.max(0, game.remaining));
  $('hud-score-num').textContent = String(game.score);
  $('hud-streak-num').textContent = `×${game.streak}`;
  $('hud-streak').classList.toggle('lit', game.streak >= 2);
  $('hint-charges').textContent =
    '●'.repeat(game.hintsLeft) + '○'.repeat(Math.max(0, 3 - game.hintsLeft));
  $('btn-hint').disabled = game.hintsLeft <= 0 || game.screen !== 'playing' || game.remaining === 0;
  $('btn-pause').disabled = game.screen !== 'playing';
  $('btn-lens').setAttribute('aria-pressed', String(!!(input && input.lens.enabled)));
  $('btn-mute').textContent = game.settings.sound ? '♪' : '∅';
  $('btn-mute').setAttribute('aria-pressed', String(!game.settings.sound));
  syncTimer();
}

function syncTimer() {
  const t = Math.max(0, game.timeLeft);
  $('hud-time').textContent = formatTime(t);
  const frac = game.timeTotal > 0 ? clamp(t / game.timeTotal, 0, 1) : 0;
  $('timer-fill').style.width = `${frac * 100}%`;
  const low = t <= 30 && game.screen === 'playing';
  $('hud-time').classList.toggle('low', low);
  $('timer-fill').classList.toggle('low', low);
}

let toastTimer = 0;
function toast(message, bad = false) {
  if (SHOT || UI.settingUp) return;
  const el = $('toast');
  el.textContent = message;
  el.classList.toggle('bad', bad);
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 2600);
}

function clearLog() {
  $('log-list').innerHTML = '';
  $('log-empty').classList.remove('hidden');
}
function logFind(text, order) {
  $('log-empty').classList.add('hidden');
  const li = document.createElement('li');
  li.className = 'fresh';
  const b = document.createElement('b');
  b.textContent = `${roman(order)}.`;
  li.append(b, document.createTextNode(text));
  $('log-list').prepend(li);
  setTimeout(() => li.classList.remove('fresh'), 600);
}
function narrationText(diff) {
  const t = (diff && diff.narration) || 'the charts disagree here';
  return t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? '' : '.');
}

/* ================= atlas index ================= */

function timeForMode(def, mode) {
  return mode === 'timed' ? Math.max(45, Math.round(def.time * 0.6)) : def.time;
}

function buildAtlas() {
  const grid = $('atlas-grid');
  grid.innerHTML = '';
  const stars = Object.values(game.progress.stars).reduce((a, b) => a + (b || 0), 0);
  $('atlas-sub').textContent =
    `Twelve plates · ${TOTAL_DIFFS} discrepancies in all · ${stars} of 36 stars earned` +
    (UI.atlasMode === 'timed' ? ' · TIMED: three-fifths the hour, double score' : '');
  PLATE_DEFS.forEach((def, i) => {
    const locked = UI.atlasMode === 'campaign' && !game.isUnlocked(i);
    const earned = game.starsForPlate(def.id);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'plate-card' + (locked ? ' locked' : '') + (earned ? ' done' : '');
    card.disabled = locked;
    const starHTML = locked
      ? '<span class="pc-lock" title="Locked"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M7 10V8a5 5 0 0 1 10 0v2h2v10H5V10h2zm2 0h6V8a3 3 0 0 0-6 0v2zm3 4.2a1.8 1.8 0 0 0-1 3.3V19h2v-1.5a1.8 1.8 0 0 0-1-3.3z" fill="currentColor"/></svg></span>'
      : `<span class="pc-stars">${'★'.repeat(earned)}<span class="off">${'★'.repeat(3 - earned)}</span></span>`;
    card.innerHTML =
      `<span class="pc-no">PLATE ${roman(i + 1)}</span>` +
      `<span class="pc-name"></span><span class="pc-sub"></span>` +
      `<span class="pc-meta"><span class="pc-diffs">${def.diffs} differences · ` +
      `${formatTime(timeForMode(def, UI.atlasMode))}</span>${starHTML}</span>`;
    card.querySelector('.pc-name').textContent = def.displayName;
    card.querySelector('.pc-sub').textContent = locked
      ? 'Sealed until the previous plate is surveyed.'
      : (def.subtitle || '');
    card.addEventListener('click', () => { audio.unlock(); audio.click(); startPlate(i, UI.atlasMode); });
    grid.appendChild(card);
  });
}

/* ================= starting plates ================= */

function buildWorld(plateIndex, seed) {
  const def = PLATE_DEFS[plateIndex];
  const world = generatePlate(def, seed);
  world.plate = { ...def, ...(world.plate || {}), index: plateIndex };
  return world;
}

function seedFor(plateIndex, mode) {
  const def = PLATE_DEFS[plateIndex];
  if (mode === 'timed') return `${def.id}-timed-${dateKey()}`;
  if (mode === 'endless') return `${def.id}-endless-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  return `${def.id}-campaign-v1`;
}

function startPlate(plateIndex, mode, seed) {
  const def = PLATE_DEFS[plateIndex];
  const useSeed = seed ?? seedFor(plateIndex, mode);
  const world = buildWorld(plateIndex, useSeed);
  UI.particles = []; UI.ripples = []; UI.pendingCompleteAt = 0; UI.lastTickSecond = -1;
  game.startPlate({
    plate: def, world, mode, plateIndex,
    seed: useSeed,
    timeSeconds: mode === 'endless' ? undefined : timeForMode(def, mode),
  });
  toast(`${def.displayName} — find ${world.differences.length} discrepancies.`);
  syncAmbient();
}

function startDaily() {
  const idx = dailyPlateIndex(new Date(), PLATE_DEFS.length);
  const def = PLATE_DEFS[idx];
  const world = buildWorld(idx, dailySeed());
  UI.particles = []; UI.ripples = []; UI.pendingCompleteAt = 0;
  game.startDaily({ plate: def, world, plateIndex: idx });
  toast(`Today's plate: ${def.displayName} — ${world.differences.length} discrepancies.`);
  syncAmbient();
}

function nextEndlessPlate(level) {
  // Aim at the difficulty state.js suggests for this level (8 -> 19).
  const want = game.suggestedDiffs(level);
  let idx = PLATE_DEFS.findIndex(p => p.diffs >= want);
  if (idx < 0) idx = PLATE_DEFS.length - 1;
  const def = PLATE_DEFS[idx];
  const seed = seedFor(idx, 'endless');
  game.loadNextEndlessPlate({ plate: def, world: buildWorld(idx, seed), plateIndex: idx, seed });
}

function syncAmbient() {
  if (game.settings.sound && viewSettings.ambient) audio.startAmbient();
  else audio.stopAmbient();
}

/* ================= particles ================= */

function burst(x, y, side, count = 22, kind = 'sparkle') {
  if (!viewSettings.particles || game.settings.reducedMotion || UI.settingUp) return;
  const colours = ['#c9a24a', '#a63a2e', '#14535a', '#f3e5c3'];
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = 60 + Math.random() * 240;
    UI.particles.push({
      x, y, side, kind: i % 5 === 4 ? 'dot' : kind,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 90,
      life: 0.65 + Math.random() * 0.55, maxLife: 1.1,
      size: 8 + Math.random() * 11, rot: Math.random() * Math.PI,
      color: colours[i % colours.length],
    });
  }
}

/* ================= game events -> presentation ================= */

game.on('start', () => {
  clearLog();
  showDOM('playing');
  syncHUD();
});

game.on('screen', ({ to }) => {
  if (UI.settingUp) return;
  if (to === 'complete') {
    // Hold the board a beat so the final ring + confetti read, then sheet.
    UI.pendingCompleteAt = SHOT ? 0 : performance.now() + 900;
    if (SHOT) showDOM('complete');
    return;
  }
  showDOM(GAME_TO_DOM[to] || to);
});

game.on('find', (e) => {
  if (!UI.settingUp) {
    audio.find(e.streak);
    burst(e.diff.cx, e.diff.cy, e.side || 'left', 24);
    burst(e.diff.cx, e.diff.cy, e.side === 'left' ? 'right' : 'left', 14);
    const streakEl = $('hud-streak');
    streakEl.classList.remove('pop'); void streakEl.offsetWidth; streakEl.classList.add('pop');
    const num = $('hud-remaining-num');
    if (num.animate && !game.settings.reducedMotion)
      num.animate([{ transform: 'scale(1.35)' }, { transform: 'scale(1)' }], { duration: 260 });
    if (e.banked) toast(`Found — +${e.banked}s banked.`);
  }
  logFind(narrationText(e.diff), game.narrationLog.length);
  syncHUD();
});

game.on('miss', (e) => {
  if (UI.settingUp) return;
  audio.miss();
  UI.ripples.push({ x: e.x, y: e.y, side: e.side || 'left', t: 0 });
  if (!game.settings.reducedMotion) UI.shake = 0.28;
  toast('No discrepancy there — five seconds lost.', true);
  syncHUD();
});

game.on('already', () => { if (!UI.settingUp) toast('Already marked — no charge.'); });

game.on('hint', () => {
  if (UI.settingUp) return;
  audio.hint();
  toast('The brass ring marks a discrepancy — ten seconds for the favour.');
  syncHUD();
});

game.on('plateclear', (e) => {
  if (!UI.settingUp) {
    audio.win();
    toast(`Plate cleared — +15s and a hint. Chart ${e.level + 1} of the run.`);
    for (const s of ['left', 'right'])
      for (let i = 0; i < 3; i++)
        burst(220 + i * 280, 240 + (i % 2) * 320, s, 18, 'confetti');
  }
  nextEndlessPlate(e.level);
  syncHUD();
});

game.on('win', (result) => {
  if (!UI.settingUp) {
    audio.win();
    for (const s of ['left', 'right'])
      for (let i = 0; i < 3; i++)
        burst(220 + i * 280, 240 + (i % 2) * 320, s, 20, 'confetti');
  }
  populateComplete(result);
  syncHUD();
});

game.on('fail', (result) => {
  if (!UI.settingUp) audio.fail();
  populateFailed(result);
  syncHUD();
});

function populateComplete(result) {
  const def = PLATE_DEFS[result.plateIndex] || PLATE_DEFS[0];
  const stars = result.stars ?? starsFor({
    hintsUsed: result.hintsUsed, timeLeft: result.timeLeft, timeTotal: game.timeTotal,
  });
  $('complete-kicker').textContent =
    `PLATE ${roman(result.plateIndex + 1)} · ${def.displayName.toUpperCase()} · SURVEY COMPLETE`;
  $('complete-title').textContent = stars === 3
    ? 'A flawless survey. The printer is shamed.'
    : stars === 2 ? 'The chart is true again.' : 'True again — though the light nearly failed.';
  $('complete-stars').innerHTML =
    '★'.repeat(stars) + `<span class="off">${'★'.repeat(3 - stars)}</span>`;
  $('complete-time').textContent = formatTime(result.elapsed);
  $('complete-score').textContent = String(result.score);
  $('complete-streak').textContent = `×${result.bestStreak}`;
  $('complete-errors').textContent = String(result.misses);
  const list = $('complete-list');
  list.innerHTML = '';
  result.narrationLog.forEach((entry, n) => {
    const li = document.createElement('li');
    const b = document.createElement('b');
    b.textContent = `${roman(n + 1)}.`;
    const text = entry.text
      ? entry.text.charAt(0).toUpperCase() + entry.text.slice(1) + '.'
      : 'The charts disagreed here.';
    li.append(b, document.createTextNode(text));
    list.appendChild(li);
  });
  const hasNext = result.mode !== 'daily' && result.plateIndex + 1 < PLATE_DEFS.length;
  $('btn-complete-next').classList.toggle('hidden', !hasNext);
}

function populateFailed(result) {
  const def = PLATE_DEFS[result.plateIndex] || PLATE_DEFS[0];
  $('failed-title').textContent = result.mode === 'endless'
    ? `The survey ends after ${result.endlessLevel} ${result.endlessLevel === 1 ? 'plate' : 'plates'}.`
    : 'Out of time.';
  $('failed-sub').textContent =
    `${result.remaining} ${result.remaining === 1 ? 'discrepancy remains' : 'discrepancies remain'} ` +
    `unmarked on ${def.displayName}. Score ${result.score}.`;
}

/* ================= input ================= */

// Panel rects in canvas CSS pixels (scaled by the stage transform), as
// input.js expects: relative to the canvas bounding rect's top-left.
function getPanelRects() {
  const rect = canvas.getBoundingClientRect();
  const scale = rect.width / LAYOUT.width;
  const conv = (r) => ({
    x: r.x * scale, y: r.y * scale, width: r.size * scale, height: r.size * scale,
  });
  return { left: conv(LAYOUT.left), right: conv(LAYOUT.right) };
}

const input = attachInput(canvas, game, {
  getPanelRects,
  onGesture: () => { audio.unlock(); syncAmbient(); },
  onMuteToggle: () => toggleMute(),
  onBack: () => {
    if (['atlas', 'how', 'settings'].includes(UI.domScreen)) closeSheet();
    else game.back(); // playing->pause, pause->resume, complete/failed->atlas…
  },
  onLensChange: () => syncHUD(),
});

// Tab switches the reticle's chart (input.js leaves side to us).
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Tab' || game.screen !== 'playing') return;
  event.preventDefault();
  input.reticle.side = input.reticle.side === 'left' ? 'right' : 'left';
  input.reticle.visible = true;
  input.lens.side = input.reticle.side;
  input.lens.x = input.reticle.x;
  input.lens.y = input.reticle.y;
});

function toggleMute() {
  const on = game.toggleSound();
  audio.setMuted(!on);
  syncAmbient();
  syncSettingsUI();
  syncHUD();
}

/* ================= buttons & settings ================= */

function syncSettingsUI() {
  $('set-sound').checked = game.settings.sound;
  $('set-ambient').checked = viewSettings.ambient;
  $('set-labels').checked = viewSettings.labels;
  $('set-particles').checked = viewSettings.particles;
  $('set-big-targets').checked = game.settings.bigTargets;
  $('set-contrast').checked = game.settings.highContrastRings;
  $('set-lens-default').checked = game.settings.lensDefault;
  $('set-motion').checked = game.settings.reducedMotion;
}

function quitToCover() {
  UI.pendingCompleteAt = 0;
  stageDemo();
  go('cover');
}

function wireUI() {
  document.querySelectorAll('.btn-mode').forEach(btn => {
    btn.addEventListener('click', () => {
      audio.unlock(); audio.click();
      const mode = btn.dataset.mode;
      if (mode === 'campaign' || mode === 'timed') {
        UI.atlasMode = mode;
        openSheet('atlas');
      } else if (mode === 'daily') {
        startDaily();
      } else if (mode === 'endless') {
        startPlate(0, 'endless');
      }
    });
  });
  $('btn-cover-atlas').addEventListener('click', () => { UI.atlasMode = 'campaign'; openSheet('atlas'); });
  $('btn-cover-how').addEventListener('click', () => openSheet('how'));
  $('btn-cover-settings').addEventListener('click', () => openSheet('settings'));
  document.querySelectorAll('[data-close]').forEach(btn =>
    btn.addEventListener('click', () => { audio.click(); closeSheet(); }));

  $('btn-hint').addEventListener('click', () => {
    if (!game.useHint()) toast('No hints remain on this plate.', true);
    syncHUD();
  });
  $('btn-lens').addEventListener('click', () => {
    audio.click();
    input.setLensEnabled(!input.lens.enabled);
    syncHUD();
  });
  $('btn-mute').addEventListener('click', toggleMute);
  $('btn-pause').addEventListener('click', () => game.pause());

  $('btn-resume').addEventListener('click', () => game.resume());
  $('btn-pause-restart').addEventListener('click', () =>
    startPlate(game.plateIndex, game.mode, game.mode === 'endless' ? undefined : game.seed));
  $('btn-pause-settings').addEventListener('click', () => openSheet('settings'));
  $('btn-pause-quit').addEventListener('click', quitToCover);

  $('btn-complete-next').addEventListener('click', () => {
    audio.click();
    startPlate(Math.min(PLATE_DEFS.length - 1, game.plateIndex + 1), game.mode);
  });
  $('btn-complete-replay').addEventListener('click', () =>
    startPlate(game.plateIndex, game.mode, game.seed));
  $('btn-complete-atlas').addEventListener('click', () => {
    UI.atlasMode = game.mode === 'timed' ? 'timed' : 'campaign';
    openSheet('atlas');
  });

  $('btn-failed-retry').addEventListener('click', () =>
    startPlate(game.plateIndex, game.mode, game.mode === 'endless' ? undefined : game.seed));
  $('btn-failed-atlas').addEventListener('click', () => {
    UI.atlasMode = game.mode === 'timed' ? 'timed' : 'campaign';
    openSheet('atlas');
  });
  $('btn-failed-cover').addEventListener('click', quitToCover);

  const bindGameSetting = (id, key, after) => {
    $(id).addEventListener('change', (event) => {
      game.updateSettings({ [key]: event.target.checked });
      if (after) after(event.target.checked);
      syncHUD();
    });
  };
  const bindViewSetting = (id, key, after) => {
    $(id).addEventListener('change', (event) => {
      viewSettings[key] = event.target.checked;
      saveViewSettings();
      if (after) after(event.target.checked);
      syncHUD();
    });
  };
  bindGameSetting('set-sound', 'sound', (on) => { audio.setMuted(!on); syncAmbient(); });
  bindViewSetting('set-ambient', 'ambient', () => syncAmbient());
  bindViewSetting('set-labels', 'labels');
  bindViewSetting('set-particles', 'particles');
  bindGameSetting('set-big-targets', 'bigTargets');
  bindGameSetting('set-contrast', 'highContrastRings');
  bindGameSetting('set-lens-default', 'lensDefault');
  bindGameSetting('set-motion', 'reducedMotion');

  let resetArmed = false;
  $('btn-reset-progress').addEventListener('click', (event) => {
    if (!resetArmed) {
      resetArmed = true;
      event.target.textContent = 'Click again to burn the atlas for good';
      setTimeout(() => {
        resetArmed = false;
        event.target.textContent = 'Burn the atlas (reset progress)';
      }, 3500);
      return;
    }
    game.resetProgress();
    resetArmed = false;
    event.target.textContent = 'Burn the atlas (reset progress)';
    toast('The atlas is ash. A fresh survey begins.');
    syncCover();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.screen === 'playing' && !SHOT) game.pause();
  });
}

/* ================= resize ================= */

function resize() {
  DPR = SHOT ? 1 : clamp(window.devicePixelRatio || 1, 1, 2);
  canvas.width = LAYOUT.width * DPR;
  canvas.height = LAYOUT.height * DPR;
  const scale = Math.min(window.innerWidth / LAYOUT.width, window.innerHeight / LAYOUT.height);
  $('stage').style.transform = `translate(-50%, -50%) scale(${scale})`;
}
window.addEventListener('resize', resize);

/* ================= demo & screenshot scenes =================
   Staged through the real state machine: a plate is started and finds
   are registered with findDifference(), so score/streak/narration/HUD
   are exactly what play produces. Only the clock is then wound to a
   mid-hunt reading (and frozen outright in shot mode). */

function stageScene({ plateIndex = 0, seed = 'cover-demo', foundCount = 3,
                      visibleBand = false, complete = false } = {}) {
  UI.settingUp = true;
  try {
    const def = PLATE_DEFS[plateIndex];
    const world = buildWorld(plateIndex, seed);
    game.startPlate({ plate: def, world, mode: 'campaign', plateIndex, seed });
    clearLog();
    const diffs = world.differences;
    const order = diffs.map((d, i) => i);
    if (visibleBand) // cover: finds in the band clear of banner/buttons
      order.sort((a, b) => Math.abs(diffs[a].cy - 545) - Math.abs(diffs[b].cy - 545));
    else
      order.sort((a, b) => ((a * 7919) % 104729) - ((b * 7919) % 104729));
    const n = complete ? diffs.length : clamp(foundCount, 0, diffs.length);
    // Wind the clock before the final find so a staged completion earns
    // the same stars/bonus a real one would at this pace.
    game.elapsed = Math.round(game.timeTotal * (complete ? 0.55 : 0.38));
    game.timeLeft = game.timeTotal - game.elapsed;
    if (!complete) { game.hintsLeft = 2; game.hintsUsed = 1; game.misses = 1; }
    for (const idx of order.slice(0, n)) game.findDifference(idx, 'right');
    UI.particles = []; UI.ripples = [];
    if (n > 0 && viewSettings.particles && !complete) {
      const last = diffs[order[n - 1]];
      for (const side of ['left', 'right'])
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          UI.particles.push({
            x: last.cx + Math.cos(a) * (34 + (i % 4) * 13),
            y: last.cy + Math.sin(a) * (34 + (i % 4) * 13),
            side, kind: i % 5 === 4 ? 'dot' : 'sparkle',
            vx: 0, vy: 0, life: 0.8, maxLife: 1.1,
            size: 9 + (i % 4) * 3, rot: a,
            color: ['#c9a24a', '#a63a2e', '#14535a'][i % 3],
          });
        }
    }
  } finally {
    UI.settingUp = false;
  }
  syncHUD();
}

function stageDemo() {
  stageScene({ plateIndex: 0, seed: 'cover-demo', foundCount: 3, visibleBand: true });
}

function setupShot() {
  const seed = params.get('seed') ?? 'atlas-shot-1';
  const plateParam = parseInt(params.get('plate') ?? '', 10);
  const plateIndex = Number.isFinite(plateParam)
    ? clamp(plateParam, 0, PLATE_DEFS.length - 1) : 2;
  const foundParam = parseInt(params.get('found') ?? '', 10);
  const found = (dflt) => (Number.isFinite(foundParam) ? foundParam : dflt);

  switch (SHOT) {
    case 'atlas': {
      stageScene({ plateIndex, seed, foundCount: 3, visibleBand: true });
      // Mid-campaign progress, in-memory only (shot storage is ephemeral).
      game.progress.unlockedThrough = 6;
      [3, 3, 2, 3, 2, 1].forEach((s, i) => { game.progress.stars[PLATE_DEFS[i].id] = s; });
      UI.atlasMode = 'campaign';
      go('atlas');
      break;
    }
    case 'play':
      stageScene({ plateIndex, seed, foundCount: found(4) });
      showDOM('playing');
      break;
    case 'lens': {
      stageScene({ plateIndex, seed, foundCount: found(2) });
      const target = game.world.differences.find((d, i) => !game.found.has(i))
        || { cx: 500, cy: 500 };
      input.setLensEnabled(true);
      input.lens.side = 'right';
      input.lens.x = clamp(target.cx, 205, 795);
      input.lens.y = clamp(target.cy, 205, 795);
      showDOM('playing');
      syncHUD();
      break;
    }
    case 'complete':
      stageScene({ plateIndex, seed, complete: true });
      showDOM('complete');
      break;
    case 'cover':
    default:
      stageScene({ plateIndex, seed, foundCount: found(3), visibleBand: true });
      go('cover');
      break;
  }
}

/* ================= render loop ================= */

function update(dt) {
  if (SHOT) return; // frozen scene for deterministic capture
  UI.clock += dt;
  if (UI.shake > 0) UI.shake = Math.max(0, UI.shake - dt);
  if (UI.pendingCompleteAt && performance.now() >= UI.pendingCompleteAt) {
    UI.pendingCompleteAt = 0;
    if (game.screen === 'complete' && UI.domScreen === 'playing') showDOM('complete');
  }
  game.tick(dt);
  if (game.screen === 'playing') {
    const whole = Math.ceil(game.timeLeft);
    if (whole <= 10 && whole > 0 && whole !== UI.lastTickSecond) {
      UI.lastTickSecond = whole;
      audio.click();
    }
    syncTimer();
  }
  for (const p of UI.particles) {
    p.life -= dt;
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vy += 300 * dt; p.vx *= (1 - 1.6 * dt);
  }
  UI.particles = UI.particles.filter(p => p.life > 0);
  for (const r of UI.ripples) r.t += dt;
  UI.ripples = UI.ripples.filter(r => r.t < 0.7);
}

function draw() {
  const shakeX = UI.shake > 0 && !game.settings.reducedMotion
    ? Math.sin(UI.clock * 90) * 5 * (UI.shake / 0.28) : 0;
  ctx.setTransform(DPR, 0, 0, DPR, shakeX * DPR, 0);
  drawBackdrop(ctx, { time: UI.clock });
  if (!game.world) return;
  const view = {
    found: game.found,
    hintIndex: game.hintPulse ? game.hintPulse.diffIndex : null,
    reticle: input.reticle,
    lens: input.lens,
    particles: UI.particles,
    ripples: UI.ripples,
    time: UI.clock,
    settings: {
      labels: viewSettings.labels,
      particles: viewSettings.particles,
      reducedMotion: game.settings.reducedMotion,
      highContrastRings: game.settings.highContrastRings,
    },
  };
  drawPanel(ctx, game.world, 'left', { ...view, rect: LAYOUT.left });
  drawPanel(ctx, game.world, 'right', { ...view, rect: LAYOUT.right });
}

let lastFrame = performance.now();
function frame(now) {
  const dt = clamp((now - lastFrame) / 1000, 0, 0.05);
  lastFrame = now;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

/* ================= boot ================= */

wireUI();
syncSettingsUI();
resize();
if (SHOT) setupShot();
else { stageDemo(); go('cover'); }
syncHUD();
requestAnimationFrame(frame);
