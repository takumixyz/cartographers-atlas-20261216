// audio.js — synthesized SFX + ambient for The Cartographer's Atlas.
// No audio files, no libraries: every sound is oscillators / filtered noise
// built in WebAudio. The AudioContext is created lazily on the first user
// gesture (autoplay policy) via unlock() — input.js view.onGesture is the
// intended hook, or any button click in main.js.
//
// Wiring sketch (main.js):
//   const audio = createAudio({ muted: !game.settings.sound });
//   // input view: onGesture: () => audio.unlock(),
//   //             onMuteToggle: () => { const on = game.toggleSound();
//   //                                   audio.setMuted(!on); }
//   game.on('find', (e) => audio.find(e.streak));
//   game.on('miss', () => audio.miss());
//   game.on('hint', () => audio.hint());
//   game.on('win',  () => audio.win());
//   game.on('fail', () => audio.fail());
//   audio.startAmbient(); // safe before unlock: starts once context exists
//
// Every method is a safe no-op when WebAudio is unavailable or still locked,
// so headless tests and old browsers never throw.

// C-major pentatonic ladder; find chimes climb it with the streak.
const PENTATONIC = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

export class AtlasAudio {
  /**
   * @param {object} [opts]
   * @param {boolean} [opts.muted]
   * @param {number} [opts.volume] master gain 0..1 (default 0.9)
   * @param {Function} [opts.AudioContext] constructor override (tests)
   */
  constructor(opts = {}) {
    this.muted = Boolean(opts.muted);
    this.volume = typeof opts.volume === 'number' ? opts.volume : 0.9;
    this._ContextCtor = opts.AudioContext || null;
    this.ctx = null;
    this.master = null;
    this.sfxGain = null;
    this.ambientGain = null;
    this._ambientNodes = null;
    this._ambientWanted = false;
  }

  get unlocked() { return Boolean(this.ctx); }

  /** Create/resume the context. Call from a user-gesture handler. */
  unlock() {
    if (!this.ctx) {
      const Ctor = this._ContextCtor ||
        (typeof window !== 'undefined' &&
          (window.AudioContext || window.webkitAudioContext)) ||
        (typeof globalThis !== 'undefined' && globalThis.AudioContext) ||
        null;
      if (!Ctor) return false;
      try {
        this.ctx = new Ctor();
      } catch {
        return false;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 1;
      this.sfxGain.connect(this.master);
      this.ambientGain = this.ctx.createGain();
      this.ambientGain.gain.value = 0.5;
      this.ambientGain.connect(this.master);
    }
    if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      this.ctx.resume();
    }
    if (this._ambientWanted && !this._ambientNodes) this._buildAmbient();
    return true;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.master && this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues?.(t);
      this.master.gain.setValueAtTime?.(this.master.gain.value, t);
      this.master.gain.linearRampToValueAtTime?.(this.muted ? 0 : this.volume, t + 0.05);
      if (!this.master.gain.linearRampToValueAtTime) {
        this.master.gain.value = this.muted ? 0 : this.volume;
      }
    }
    return this.muted;
  }

  toggleMute() {
    return this.setMuted(!this.muted);
  }

  setVolume(volume) {
    this.volume = Math.min(1, Math.max(0, volume));
    if (!this.muted) this.setMuted(false);
    return this.volume;
  }

  // ---- primitives ------------------------------------------------------------
  _tone({ freq, endFreq = null, type = 'sine', at = 0, dur = 0.25, gain = 0.2 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + at;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  _noise({ at = 0, dur = 0.3, gain = 0.15, filterType = 'lowpass',
           freq = 800, endFreq = null, q = 0.7 }) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + at;
    const src = this.ctx.createBufferSource();
    src.buffer = this._noiseBuffer(dur + 0.1);
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t0);
    if (endFreq) filter.frequency.exponentialRampToValueAtTime(endFreq, t0 + dur);
    filter.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter);
    filter.connect(g);
    g.connect(this.sfxGain);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  _noiseBuffer(seconds) {
    const rate = this.ctx.sampleRate || 44100;
    const buffer = this.ctx.createBuffer(1, Math.max(1, Math.floor(rate * seconds)), rate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      // Slightly pinked noise: softer than white, reads as sea / paper.
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28;
      data[i] = last * 1.8;
    }
    return buffer;
  }

  // ---- SFX ---------------------------------------------------------------------
  /** Find chime: 3-note arpeggio whose root climbs the pentatonic ladder
   *  with the streak (streak 1 = lowest). */
  find(streak = 1) {
    if (!this.ctx || this.muted) return;
    const root = Math.min(PENTATONIC.length - 3, Math.max(0, streak - 1));
    [0, 1, 2].forEach((step, i) => {
      this._tone({
        freq: PENTATONIC[root + step], type: 'sine',
        at: i * 0.07, dur: 0.42, gain: 0.20 - i * 0.03,
      });
      this._tone({ // bell harmonic, quieter
        freq: PENTATONIC[root + step] * 2, type: 'sine',
        at: i * 0.07, dur: 0.22, gain: 0.05,
      });
    });
  }

  /** Wrong click: low paper thud. */
  miss() {
    this._tone({ freq: 140, endFreq: 70, type: 'sine', dur: 0.22, gain: 0.30 });
    this._noise({ dur: 0.14, gain: 0.10, freq: 500, endFreq: 180 });
  }

  /** Hint: glassy shimmer sweeping up. */
  hint() {
    [1567.98, 2093.0, 2637.02].forEach((freq, i) => {
      this._tone({ freq, type: 'sine', at: i * 0.09, dur: 0.5, gain: 0.07 });
    });
    this._noise({
      dur: 0.45, gain: 0.03, filterType: 'bandpass',
      freq: 2400, endFreq: 5200, q: 6,
    });
  }

  /** Plate complete: short fanfare over a warm major chord. */
  win() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this._tone({ freq, type: 'triangle', at: i * 0.13, dur: 0.55, gain: 0.18 });
    });
    [523.25, 659.25, 783.99].forEach((freq) => {
      this._tone({ freq, type: 'sine', at: 0.52, dur: 1.1, gain: 0.10 });
    });
    this._noise({ at: 0.5, dur: 0.6, gain: 0.025, filterType: 'highpass', freq: 6000 });
  }

  /** Time out: descending minor line. */
  fail() {
    [392.0, 329.63, 261.63].forEach((freq, i) => {
      this._tone({
        freq, endFreq: freq * 0.97, type: 'triangle',
        at: i * 0.22, dur: 0.5, gain: 0.16,
      });
    });
  }

  /** UI click: dry parchment tick. */
  click() {
    this._noise({ dur: 0.05, gain: 0.12, filterType: 'bandpass', freq: 1800, q: 1.2 });
    this._tone({ freq: 880, type: 'sine', dur: 0.05, gain: 0.04 });
  }

  /** Atlas page turn: filtered noise sweep. */
  pageTurn() {
    this._noise({
      dur: 0.38, gain: 0.14, filterType: 'bandpass',
      freq: 700, endFreq: 2600, q: 1.4,
    });
  }

  /** Dispatch by name for main.js convenience: play('find', {streak: 4}). */
  play(name, opts = {}) {
    switch (name) {
      case 'find': return this.find(opts.streak ?? 1);
      case 'miss': return this.miss();
      case 'hint': return this.hint();
      case 'win': return this.win();
      case 'fail': return this.fail();
      case 'click': return this.click();
      case 'pageTurn':
      case 'page-turn': return this.pageTurn();
      default: return undefined;
    }
  }

  // ---- ambient -------------------------------------------------------------------
  /** Gentle pad + sea-noise loop. Safe to call before unlock(): the graph
   *  builds on unlock. Idempotent. */
  startAmbient() {
    this._ambientWanted = true;
    if (this.ctx && !this._ambientNodes) this._buildAmbient();
  }

  stopAmbient() {
    this._ambientWanted = false;
    if (!this._ambientNodes) return;
    const t = this.ctx ? this.ctx.currentTime : 0;
    for (const node of this._ambientNodes) {
      try { node.stop?.(t + 0.6); } catch { /* already stopped */ }
      try { node.disconnect?.(); } catch { /* noop */ }
    }
    this._ambientNodes = null;
  }

  _buildAmbient() {
    if (!this.ctx || this._ambientNodes) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const nodes = [];

    // Pad: two detuned triangles on a low open fifth (C3+G3), slow swell.
    const padGain = ctx.createGain();
    padGain.gain.setValueAtTime(0, t);
    padGain.gain.linearRampToValueAtTime(0.035, t + 3);
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 620;
    padGain.connect(padFilter);
    padFilter.connect(this.ambientGain);
    for (const [freq, detune] of [[130.81, -4], [196.0, 4], [261.63, 0]]) {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      if (osc.detune) osc.detune.value = detune;
      osc.connect(padGain);
      osc.start(t);
      nodes.push(osc);
    }
    const padLfo = ctx.createOscillator();
    padLfo.frequency.value = 0.05; // 20s breathing cycle
    const padLfoGain = ctx.createGain();
    padLfoGain.gain.value = 140;
    padLfo.connect(padLfoGain);
    padLfoGain.connect(padFilter.frequency);
    padLfo.start(t);
    nodes.push(padLfo);

    // Sea: looped pinked noise through a lowpass, gain swells like surf.
    const sea = ctx.createBufferSource();
    sea.buffer = this._noiseBuffer(4);
    sea.loop = true;
    const seaFilter = ctx.createBiquadFilter();
    seaFilter.type = 'lowpass';
    seaFilter.frequency.value = 480;
    const seaGain = ctx.createGain();
    seaGain.gain.setValueAtTime(0, t);
    seaGain.gain.linearRampToValueAtTime(0.05, t + 2.5);
    sea.connect(seaFilter);
    seaFilter.connect(seaGain);
    seaGain.connect(this.ambientGain);
    sea.start(t);
    nodes.push(sea);
    const seaLfo = ctx.createOscillator();
    seaLfo.frequency.value = 0.09; // ~11s swell
    const seaLfoGain = ctx.createGain();
    seaLfoGain.gain.value = 0.022;
    seaLfo.connect(seaLfoGain);
    seaLfoGain.connect(seaGain.gain);
    seaLfo.start(t);
    nodes.push(seaLfo);

    this._ambientNodes = nodes;
  }

  /** Stop ambient and close the context (page teardown). */
  destroy() {
    this.stopAmbient();
    if (this.ctx && typeof this.ctx.close === 'function') {
      try { this.ctx.close(); } catch { /* noop */ }
    }
    this.ctx = null;
    this.master = null;
    this.sfxGain = null;
    this.ambientGain = null;
  }
}

export function createAudio(opts = {}) {
  return new AtlasAudio(opts);
}

export default createAudio;
