// state.js — game state machine, modes, scoring, persistence.
// Pure logic: no DOM access except an injectable localStorage-like store.
// The render loop in main.js drives time via game.tick(dtSeconds); the UI
// reacts through game.on(event, cb) or the onX callbacks passed to createGame.
//
// Wiring sketch (main.js):
//   const game = createGame({ onFind: (e) => audio.find(e.streak), ... });
//   game.startPlate({ plate, world, mode: 'campaign', plateIndex: 0 });
//   // per frame: game.tick(dt); draw from game.snapshot()
//   // clicks (via input.js): game.attempt(panelX, panelY, { side })
//
// Scoring contract (exact, relied on by tests):
//   find      100 pts x combo x mode multiplier
//             combo from the NEW streak: streak>=6 -> x2, >=3 -> x1.5, else x1
//             mode multiplier: timed x2, everything else x1
//   win bonus +10 pts per whole second left, x mode multiplier
//   miss      -5s, streak reset to 0, no point loss
//   hint      -10s, one of 3 charges, pulses an unfound difference for 2.5s
//   stars     3: no hints and >=25% time left
//             2: <=1 hint and >=10% time left
//             1: any other completion
//   endless   clock starts at 60s; each find banks +max(4, 12-level)s;
//             clearing a plate banks +15s and +1 hint (cap 3), then the
//             next plate loads (level rises; suggestedDiffs() rises 8->19).
//             The run ends only when the clock hits zero.

export const SCREENS = Object.freeze([
  'cover', 'atlas', 'playing', 'complete', 'failed', 'settings', 'howto', 'pause',
]);
export const MODES = Object.freeze(['campaign', 'timed', 'daily', 'endless']);

export const RULES = Object.freeze({
  baseFindPoints: 100,
  winBonusPerSecond: 10,
  missPenaltySeconds: 5,
  hintPenaltySeconds: 10,
  hintCharges: 3,
  hintPulseSeconds: 2.5,
  timedScoreMultiplier: 2,
  endlessStartSeconds: 60,
  endlessClearBonusSeconds: 15,
  endlessMaxDiffs: 19,
  endlessBaseDiffs: 8,
});

export const DEFAULT_SETTINGS = Object.freeze({
  sound: true,            // master SFX + ambient on/off (M key flips this)
  highContrastRings: false,
  bigTargets: false,      // input.js widens hit radius x1.35 when on
  reducedMotion: false,   // render.js/main.js: no particles / pulse scaling
  lensDefault: false,     // magnifier lens starts enabled each plate
});

const STORAGE_KEY = 'cartographers-atlas-v1';

function defaultProgress() {
  return {
    unlockedThrough: 0,   // highest campaign plate index playable (0-based)
    stars: {},            // plateId -> best stars 1..3 (campaign)
    bestScores: {},       // `${mode}:${plateId}` -> best score
    daily: {},            // 'YYYY-MM-DD' -> { score, stars, secondsLeft }
    endlessBest: 0,       // best endless run score
    endlessBestLevel: 0,  // most plates cleared in one endless run
  };
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

function resolveStorage(injected) {
  if (injected) return injected;
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch { /* private mode etc. — fall through to memory */ }
  return memoryStorage();
}

/** 'YYYY-MM-DD' key for a Date, in local time. */
export function dateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Deterministic daily seed from the calendar date. Feed it to
 * generatePlate(plateDef, seed) in world.js; same date -> same plate layout
 * for every player. Returns a uint32.
 */
export function dailySeed(date = new Date()) {
  const key = `atlas-daily:${dateKey(date)}`;
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Which of `plateCount` plates today's daily uses (stable per date). */
export function dailyPlateIndex(date = new Date(), plateCount = 12) {
  return dailySeed(date) % Math.max(1, plateCount);
}

export function comboForStreak(streak) {
  if (streak >= 6) return 2;
  if (streak >= 3) return 1.5;
  return 1;
}

export function starsFor({ hintsUsed, timeLeft, timeTotal }) {
  const frac = timeTotal > 0 ? timeLeft / timeTotal : 0;
  if (hintsUsed === 0 && frac >= 0.25) return 3;
  if (hintsUsed <= 1 && frac >= 0.10) return 2;
  return 1;
}

export class Game {
  /**
   * @param {object} [opts]
   * @param {object} [opts.storage] localStorage-like {getItem,setItem,removeItem}
   * @param {() => number} [opts.random] 0..1 source (hint target choice)
   * @param {(level:number)=>({plate:object,world:object,plateIndex?:number}|null)}
   *        [opts.endlessPlateProvider] auto-loads the next endless plate
   * @param {object} [opts.callbacks] onFind/onMiss/onHint/onWin/onFail/onTick/
   *        onScreen/onStart/onPause/onResume/onSettings/onPlateClear/onAlready
   *        (also accepted directly on opts, e.g. createGame({ onFind }))
   */
  constructor(opts = {}) {
    this.storage = resolveStorage(opts.storage);
    this.random = typeof opts.random === 'function' ? opts.random : Math.random;
    this.endlessPlateProvider = opts.endlessPlateProvider || null;
    this.listeners = new Map();
    const callbacks = { ...(opts.callbacks || {}) };
    for (const name of ['onFind', 'onMiss', 'onHint', 'onWin', 'onFail', 'onTick',
      'onScreen', 'onStart', 'onPause', 'onResume', 'onSettings', 'onPlateClear', 'onAlready']) {
      if (typeof opts[name] === 'function') callbacks[name] = opts[name];
    }
    for (const [name, fn] of Object.entries(callbacks)) {
      if (typeof fn === 'function') this.on(name.replace(/^on/, '').toLowerCase(), fn);
    }

    const saved = this._load();
    this.settings = { ...DEFAULT_SETTINGS, ...(saved.settings || {}) };
    this.progress = { ...defaultProgress(), ...(saved.progress || {}) };

    this.screen = 'cover';
    this.previousScreen = null; // where settings/howto return to
    this.mode = 'campaign';
    this.plate = null;          // plate definition (plates.js shape)
    this.plateIndex = -1;
    this.world = null;          // world.js shape: { differences: [...] }
    this.seed = null;
    this.dailyDateKey = null;

    this.found = new Set();     // difference indexes (position in differences[])
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.misses = 0;
    this.hintsLeft = RULES.hintCharges;
    this.hintsUsed = 0;
    this.timeLeft = 0;
    this.timeTotal = 0;
    this.elapsed = 0;
    this.narrationLog = [];     // [{diffIndex,type,text,points,streak,atElapsed}]
    this.hintPulse = null;      // {diffIndex, cx, cy, r, ttl} while pulsing
    this.lastResult = null;     // set on win/fail, read by complete/failed UI
    this.endlessLevel = 0;      // plates cleared this endless run
    this.awaitingNextPlate = false; // endless: cleared, waiting for next plate
  }

  // ---- events -------------------------------------------------------------
  /** Subscribe; returns an unsubscribe function. Event names are lowercase:
   *  find, miss, already, hint, tick, win, fail, screen, start, pause,
   *  resume, settings, plateclear. */
  on(event, cb) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(cb);
    return () => this.listeners.get(event)?.delete(cb);
  }

  emit(event, payload) {
    const set = this.listeners.get(event);
    if (set) for (const cb of [...set]) cb(payload);
  }

  // ---- persistence ----------------------------------------------------------
  _load() {
    try {
      const raw = this.storage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  save() {
    try {
      this.storage.setItem(STORAGE_KEY, JSON.stringify({
        settings: this.settings,
        progress: this.progress,
      }));
    } catch { /* quota / private mode: progress simply won't persist */ }
  }

  resetProgress() {
    this.progress = defaultProgress();
    this.save();
    this.emit('settings', { settings: this.settings, progress: this.progress });
  }

  // ---- settings -------------------------------------------------------------
  updateSettings(patch = {}) {
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (key in patch) this.settings[key] = Boolean(patch[key]);
    }
    this.save();
    this.emit('settings', { settings: { ...this.settings } });
    return { ...this.settings };
  }

  toggleSound() {
    return this.updateSettings({ sound: !this.settings.sound }).sound;
  }

  // ---- progression queries ----------------------------------------------------
  isUnlocked(plateIndex) {
    return plateIndex <= this.progress.unlockedThrough;
  }

  starsForPlate(plateId) {
    return this.progress.stars[plateId] || 0;
  }

  bestScore(mode, plateId) {
    return this.progress.bestScores[`${mode}:${plateId}`] || 0;
  }

  dailyResult(date = new Date()) {
    return this.progress.daily[dateKey(date)] || null;
  }

  // ---- derived state ------------------------------------------------------------
  get totalDiffs() { return this.world ? this.world.differences.length : 0; }
  get foundCount() { return this.found.size; }
  get remaining() { return this.totalDiffs - this.found.size; }
  get comboMultiplier() { return comboForStreak(this.streak); }
  get modeMultiplier() {
    return this.mode === 'timed' ? RULES.timedScoreMultiplier : 1;
  }
  get isPlaying() { return this.screen === 'playing' && !this.awaitingNextPlate; }

  /** Seconds banked per find at the current endless level. */
  endlessBankPerFind(level = this.endlessLevel) {
    return Math.max(4, 12 - level);
  }

  /** Difference count main/world should aim for at an endless level. */
  suggestedDiffs(level = this.endlessLevel) {
    return Math.min(RULES.endlessMaxDiffs, RULES.endlessBaseDiffs + level);
  }

  /** Plain-object view for render/HUD; safe to read every frame. */
  snapshot() {
    return {
      screen: this.screen,
      mode: this.mode,
      plate: this.plate,
      plateIndex: this.plateIndex,
      world: this.world,
      found: [...this.found],
      foundCount: this.foundCount,
      remaining: this.remaining,
      totalDiffs: this.totalDiffs,
      score: this.score,
      streak: this.streak,
      bestStreak: this.bestStreak,
      comboMultiplier: this.comboMultiplier,
      misses: this.misses,
      hintsLeft: this.hintsLeft,
      hintsUsed: this.hintsUsed,
      timeLeft: this.timeLeft,
      timeTotal: this.timeTotal,
      elapsed: this.elapsed,
      hintPulse: this.hintPulse,
      narrationLog: [...this.narrationLog],
      settings: { ...this.settings },
      progress: this.progress,
      endlessLevel: this.endlessLevel,
      awaitingNextPlate: this.awaitingNextPlate,
      lastResult: this.lastResult,
    };
  }

  // ---- screen flow ---------------------------------------------------------------
  setScreen(screen) {
    if (!SCREENS.includes(screen)) throw new Error(`unknown screen: ${screen}`);
    if ((screen === 'settings' || screen === 'howto') &&
        this.screen !== 'settings' && this.screen !== 'howto') {
      this.previousScreen = this.screen;
    }
    const from = this.screen;
    this.screen = screen;
    if (from !== screen) this.emit('screen', { from, to: screen });
    return this.screen;
  }

  /** Esc behaviour: playing->pause, pause->resume, settings/howto->back,
   *  complete/failed->atlas, atlas->cover. Returns the new screen. */
  back() {
    switch (this.screen) {
      case 'playing': return this.pause();
      case 'pause': return this.resume();
      case 'settings':
      case 'howto': return this.setScreen(this.previousScreen || 'cover');
      case 'complete':
      case 'failed': return this.setScreen('atlas');
      case 'atlas': return this.setScreen('cover');
      default: return this.screen;
    }
  }

  pause() {
    if (this.screen !== 'playing') return this.screen;
    this.setScreen('pause');
    this.emit('pause', {});
    return this.screen;
  }

  resume() {
    if (this.screen !== 'pause') return this.screen;
    this.setScreen('playing');
    this.emit('resume', {});
    return this.screen;
  }

  togglePause() {
    if (this.screen === 'playing') return this.pause();
    if (this.screen === 'pause') return this.resume();
    return this.screen;
  }

  // ---- starting plates -------------------------------------------------------------
  /**
   * Start (or restart) a plate.
   * @param {object} args
   * @param {object} args.plate plate definition {id, name, diffs, time, ...}
   * @param {object} args.world generated world {differences:[{cx,cy,r,...}]}
   * @param {string} [args.mode] campaign|timed|daily|endless
   * @param {number} [args.plateIndex] campaign position (unlock tracking)
   * @param {number} [args.seed]
   * @param {number} [args.timeSeconds] override the clock (defaults: plate.time,
   *        or 60s in endless)
   */
  startPlate({ plate, world, mode = 'campaign', plateIndex = -1, seed = null, timeSeconds = null } = {}) {
    if (!plate || !world || !Array.isArray(world.differences)) {
      throw new Error('startPlate needs { plate, world } with world.differences');
    }
    if (!MODES.includes(mode)) throw new Error(`unknown mode: ${mode}`);
    this.mode = mode;
    this.plate = plate;
    this.plateIndex = plateIndex;
    this.world = world;
    this.seed = seed;
    this.found = new Set();
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.misses = 0;
    this.hintsLeft = RULES.hintCharges;
    this.hintsUsed = 0;
    this.elapsed = 0;
    this.narrationLog = [];
    this.hintPulse = null;
    this.lastResult = null;
    this.endlessLevel = 0;
    this.awaitingNextPlate = false;
    this.timeTotal = timeSeconds ?? (mode === 'endless'
      ? RULES.endlessStartSeconds
      : (plate.time ?? 180));
    this.timeLeft = this.timeTotal;
    this.setScreen('playing');
    this.emit('start', {
      mode, plate, plateIndex, seed,
      totalDiffs: this.totalDiffs, timeLeft: this.timeLeft,
    });
    return this.snapshot();
  }

  /** Daily convenience: stamps the date key + seed, then startPlate. Main
   *  still generates the world (it owns plates/world): pass the plate def
   *  for dailyPlateIndex(date, PLATES.length) and generatePlate(plate,
   *  dailySeed(date)). */
  startDaily({ plate, world, plateIndex = -1, date = new Date() } = {}) {
    this.dailyDateKey = dateKey(date);
    return this.startPlate({
      plate, world, plateIndex, mode: 'daily', seed: dailySeed(date),
    });
  }

  /** Endless: load the next plate after a clear, carrying clock/score/hints.
   *  Call from the onPlateClear handler if no endlessPlateProvider was given. */
  loadNextEndlessPlate({ plate, world, plateIndex = -1, seed = null } = {}) {
    if (this.mode !== 'endless' || !this.awaitingNextPlate) return null;
    this.plate = plate;
    this.plateIndex = plateIndex;
    this.world = world;
    this.seed = seed;
    this.found = new Set();
    this.hintPulse = null;
    this.awaitingNextPlate = false;
    this.setScreen('playing');
    this.emit('start', {
      mode: this.mode, plate, plateIndex, seed,
      totalDiffs: this.totalDiffs, timeLeft: this.timeLeft,
      endlessLevel: this.endlessLevel,
    });
    return this.snapshot();
  }

  // ---- core actions ------------------------------------------------------------------
  /**
   * Attempt a find at panel-space (x, y) — valid on either panel, regions
   * share coordinates. opts: { side:'left'|'right', radiusScale } (input.js
   * passes radiusScale 1.35 when settings.bigTargets is on).
   * Returns { result:'find'|'miss'|'already'|'ignored', ... }.
   * Clicking an already-found region is free (no penalty, streak kept).
   */
  attempt(x, y, opts = {}) {
    if (!this.isPlaying) return { result: 'ignored', reason: this.screen };
    const scale = opts.radiusScale ?? 1;
    let nearest = null;
    let nearestDist = Infinity;
    let already = null;
    this.world.differences.forEach((diff, i) => {
      const dist = Math.hypot(x - diff.cx, y - diff.cy);
      if (dist > diff.r * scale) return;
      if (this.found.has(i)) { already = { diff, index: i }; return; }
      if (dist < nearestDist) { nearest = { diff, index: i }; nearestDist = dist; }
    });
    if (nearest) return this._registerFind(nearest.diff, nearest.index, opts.side);
    if (already) {
      const payload = { result: 'already', diff: already.diff, index: already.index, side: opts.side };
      this.emit('already', payload);
      return payload;
    }
    return this._registerMiss(x, y, opts.side);
  }

  /** Direct find by difference index (keyboard reticle / tests / QA clicks
   *  usually go through attempt(), this skips geometry). */
  findDifference(index, side) {
    if (!this.isPlaying) return { result: 'ignored', reason: this.screen };
    const diff = this.world.differences[index];
    if (!diff) return { result: 'ignored', reason: 'no-such-difference' };
    if (this.found.has(index)) {
      const payload = { result: 'already', diff, index, side };
      this.emit('already', payload);
      return payload;
    }
    return this._registerFind(diff, index, side);
  }

  _registerFind(diff, index, side) {
    this.found.add(index);
    this.streak += 1;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    const combo = this.comboMultiplier;
    const points = Math.round(RULES.baseFindPoints * combo * this.modeMultiplier);
    this.score += points;
    let banked = 0;
    if (this.mode === 'endless') {
      banked = this.endlessBankPerFind();
      this.timeLeft += banked;
    }
    if (this.hintPulse && this.hintPulse.diffIndex === index) this.hintPulse = null;
    const entry = {
      diffIndex: index,
      type: diff.type,
      text: diff.narration || '',
      points,
      streak: this.streak,
      atElapsed: this.elapsed,
    };
    this.narrationLog.push(entry);
    const payload = {
      result: 'find', diff, index, side, points, combo,
      streak: this.streak, score: this.score,
      remaining: this.remaining, banked, timeLeft: this.timeLeft, entry,
    };
    this.emit('find', payload);
    if (this.remaining === 0) this._completePlate();
    return payload;
  }

  _registerMiss(x, y, side) {
    this.misses += 1;
    this.streak = 0;
    this.timeLeft = Math.max(0, this.timeLeft - RULES.missPenaltySeconds);
    const payload = {
      result: 'miss', x, y, side,
      penalty: RULES.missPenaltySeconds, misses: this.misses,
      streak: 0, score: this.score, timeLeft: this.timeLeft,
    };
    this.emit('miss', payload);
    if (this.timeLeft <= 0) this._fail('time');
    return payload;
  }

  /**
   * Spend a hint: -10s, pulses one unfound difference (hintPulse, ttl counts
   * down in tick) for render.js to draw. Returns the pulse or null when no
   * charges remain / not playing. A hint that drains the clock fails the
   * plate after the pulse is set.
   */
  useHint() {
    if (!this.isPlaying || this.hintsLeft <= 0 || this.remaining === 0) return null;
    const unfound = [];
    this.world.differences.forEach((diff, i) => {
      if (!this.found.has(i)) unfound.push(i);
    });
    const index = unfound[Math.min(unfound.length - 1,
      Math.floor(this.random() * unfound.length))];
    const diff = this.world.differences[index];
    this.hintsLeft -= 1;
    this.hintsUsed += 1;
    this.timeLeft = Math.max(0, this.timeLeft - RULES.hintPenaltySeconds);
    this.hintPulse = {
      diffIndex: index, cx: diff.cx, cy: diff.cy, r: diff.r,
      ttl: RULES.hintPulseSeconds,
    };
    const payload = {
      ...this.hintPulse, diff,
      penalty: RULES.hintPenaltySeconds,
      hintsLeft: this.hintsLeft, timeLeft: this.timeLeft,
    };
    this.emit('hint', payload);
    if (this.timeLeft <= 0) this._fail('time');
    return payload;
  }

  // ---- clock ---------------------------------------------------------------------------
  /** Advance the countdown. Call every frame with dt in seconds; a no-op
   *  outside 'playing' (pause/settings freeze the clock). dt is clamped so
   *  a backgrounded tab can't insta-fail the plate. */
  tick(dt) {
    if (!this.isPlaying || !(dt > 0)) return this.timeLeft;
    const step = Math.min(dt, 1);
    this.elapsed += step;
    this.timeLeft = Math.max(0, this.timeLeft - step);
    if (this.hintPulse) {
      this.hintPulse.ttl -= step;
      if (this.hintPulse.ttl <= 0) this.hintPulse = null;
    }
    this.emit('tick', {
      timeLeft: this.timeLeft, elapsed: this.elapsed, hintPulse: this.hintPulse,
    });
    if (this.timeLeft <= 0) this._fail('time');
    return this.timeLeft;
  }

  // ---- endings ----------------------------------------------------------------------------
  _completePlate() {
    if (this.mode === 'endless') {
      this.endlessLevel += 1;
      this.timeLeft += RULES.endlessClearBonusSeconds;
      this.hintsLeft = Math.min(RULES.hintCharges, this.hintsLeft + 1);
      this.awaitingNextPlate = true;
      const payload = {
        level: this.endlessLevel, score: this.score,
        timeLeft: this.timeLeft, hintsLeft: this.hintsLeft,
        suggestedDiffs: this.suggestedDiffs(),
        narrationLog: [...this.narrationLog],
      };
      this.emit('plateclear', payload);
      // Auto-advance if main supplied a provider; otherwise main calls
      // loadNextEndlessPlate() from its plateclear handler. The clock is
      // frozen while awaitingNextPlate, so generation time is free.
      if (this.endlessPlateProvider) {
        const next = this.endlessPlateProvider(this.endlessLevel, payload);
        if (next) this.loadNextEndlessPlate(next);
      }
      return;
    }

    const timeBonus = Math.floor(this.timeLeft) * RULES.winBonusPerSecond * this.modeMultiplier;
    this.score += timeBonus;
    const stars = starsFor({
      hintsUsed: this.hintsUsed, timeLeft: this.timeLeft, timeTotal: this.timeTotal,
    });
    const plateId = this.plate.id;
    if (this.mode === 'campaign') {
      this.progress.stars[plateId] = Math.max(this.progress.stars[plateId] || 0, stars);
      if (this.plateIndex >= 0) {
        this.progress.unlockedThrough = Math.max(
          this.progress.unlockedThrough, this.plateIndex + 1);
      }
    }
    if (this.mode === 'daily' && this.dailyDateKey) {
      const prev = this.progress.daily[this.dailyDateKey];
      if (!prev || this.score > prev.score) {
        this.progress.daily[this.dailyDateKey] = {
          score: this.score, stars, secondsLeft: Math.floor(this.timeLeft),
        };
      }
    }
    const bestKey = `${this.mode}:${plateId}`;
    const isBest = this.score > (this.progress.bestScores[bestKey] || 0);
    if (isBest) this.progress.bestScores[bestKey] = this.score;
    this.save();

    this.lastResult = {
      outcome: 'win', mode: this.mode, plate: this.plate,
      plateIndex: this.plateIndex, score: this.score, timeBonus, stars,
      timeLeft: this.timeLeft, elapsed: this.elapsed,
      misses: this.misses, hintsUsed: this.hintsUsed,
      bestStreak: this.bestStreak, isBest,
      narrationLog: [...this.narrationLog],
    };
    this.setScreen('complete');
    this.emit('win', this.lastResult);
  }

  _fail(reason = 'time') {
    if (this.screen !== 'playing' && this.screen !== 'pause') return;
    if (this.mode === 'endless') {
      this.progress.endlessBest = Math.max(this.progress.endlessBest, this.score);
      this.progress.endlessBestLevel = Math.max(
        this.progress.endlessBestLevel, this.endlessLevel);
      this.save();
    }
    this.lastResult = {
      outcome: 'fail', reason, mode: this.mode, plate: this.plate,
      plateIndex: this.plateIndex, score: this.score,
      foundCount: this.foundCount, totalDiffs: this.totalDiffs,
      remaining: this.remaining, elapsed: this.elapsed,
      misses: this.misses, hintsUsed: this.hintsUsed,
      bestStreak: this.bestStreak,
      endlessLevel: this.mode === 'endless' ? this.endlessLevel : undefined,
      narrationLog: [...this.narrationLog],
    };
    this.awaitingNextPlate = false;
    this.setScreen('failed');
    this.emit('fail', this.lastResult);
  }
}

export function createGame(opts = {}) {
  return new Game(opts);
}

export default createGame;
