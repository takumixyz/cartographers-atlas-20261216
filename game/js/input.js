// input.js — pointer / keyboard / magnifier-lens handling for the two panels.
//
// HOW main.js WIRES THIS
// ----------------------
//   import { attachInput } from './input.js';
//   const input = attachInput(canvas, game, {
//     // REQUIRED. Panel rects in canvas CSS pixels (i.e. relative to the
//     // canvas bounding rect's top-left, NOT client coords, NOT backing-store
//     // pixels). Called on every event, so it may read live layout:
//     getPanelRects: () => layout.panels, // {left:{x,y,width,height}, right:{...}}
//     onGesture: () => audio.unlock(),          // first pointer/key (autoplay policy)
//     onMuteToggle: () => { const on = game.toggleSound(); audio.setMuted(!on); },
//     onBack: () => showScreen(game.back()),    // optional; default game.back()
//     onHover: (hover) => { ... },              // optional
//     onLensChange: (lens) => { ... },          // optional
//     onReticleChange: (reticle) => { ... },    // optional
//   });
//   // per frame, render.js reads: input.hover, input.lens, input.reticle
//   // on teardown: input.destroy();
//
// Panel space is 0..1000 x 0..1000 on both panels (SPEC contract); difference
// regions share coordinates, so a click on either panel hits the same region.
// Finds/misses go through game.attempt() — input never mutates game state
// directly except hint/pause/back via the game's own methods.
//
// Controls:
//   click / tap either panel   attempt find
//   L                          toggle magnifier lens (2x, follows pointer)
//   hold Shift or right-button momentary lens while held
//   arrows                     move keyboard reticle (Shift = fine 5u steps)
//   Enter / Space              attempt find at reticle
//   H hint   P pause   M mute   Esc back

export const PANEL_SIZE = 1000;
export const LENS_ZOOM = 2;
export const BIG_TARGET_SCALE = 1.35;

/**
 * Pure helper: which panel contains canvas-local point (px, py), and where
 * in panel space? rects = {left:{x,y,width,height}, right:{...}} in canvas
 * CSS pixels. Returns {side, x, y} with x/y in 0..1000, or null outside both.
 */
export function panelAtPoint(rects, px, py) {
  for (const side of ['left', 'right']) {
    const r = rects && rects[side];
    if (!r || !(r.width > 0) || !(r.height > 0)) continue;
    if (px < r.x || px > r.x + r.width || py < r.y || py > r.y + r.height) continue;
    return {
      side,
      x: ((px - r.x) / r.width) * PANEL_SIZE,
      y: ((py - r.y) / r.height) * PANEL_SIZE,
    };
  }
  return null;
}

/** Pure helper: client coords -> panel space, given the canvas bounding rect. */
export function clientToPanel(rects, canvasRect, clientX, clientY) {
  return panelAtPoint(rects, clientX - canvasRect.left, clientY - canvasRect.top);
}

/**
 * Pure hit-test against difference regions (same rule game.attempt uses:
 * nearest unfound region containing the point). Exported for render hover
 * highlighting / QA; input itself delegates scoring to game.attempt().
 * found = Set/array of found difference indexes.
 */
export function hitTestDifferences(differences, found, x, y, radiusScale = 1) {
  const foundSet = found instanceof Set ? found : new Set(found || []);
  let best = null;
  let bestDist = Infinity;
  (differences || []).forEach((diff, index) => {
    if (foundSet.has(index)) return;
    const dist = Math.hypot(x - diff.cx, y - diff.cy);
    if (dist <= diff.r * radiusScale && dist < bestDist) {
      best = { diff, index, dist };
      bestDist = dist;
    }
  });
  return best;
}

/**
 * Attach pointer + keyboard handling.
 * @param {HTMLCanvasElement} canvas
 * @param {object} game state.js Game
 * @param {object} view see header; view.getPanelRects is required.
 *        view.keyboardTarget optionally overrides where keydown listens
 *        (defaults to window/globalThis) — used by tests.
 * @returns controller {hover, lens, reticle, setLensEnabled, destroy}
 *   hover:   {inside, side, x, y} panel-space pointer position (x/y null outside)
 *   lens:    {enabled, held, active, side, x, y, zoom, radius}
 *            active = enabled||held; x/y = panel-space centre render.js
 *            magnifies around (radius in panel units); side = panel under it
 *   reticle: {visible, side, x, y} keyboard cursor in panel space
 */
export function attachInput(canvas, game, view = {}) {
  if (!canvas || typeof canvas.addEventListener !== 'function') {
    throw new Error('attachInput needs a canvas element');
  }
  if (!game || typeof game.attempt !== 'function') {
    throw new Error('attachInput needs a game (state.js)');
  }
  if (typeof view.getPanelRects !== 'function') {
    throw new Error('attachInput needs view.getPanelRects() — see input.js header');
  }

  const keyboardTarget = view.keyboardTarget ||
    (typeof window !== 'undefined' ? window : globalThis);

  const hover = { inside: false, side: null, x: null, y: null };
  const lens = {
    enabled: Boolean(game.settings && game.settings.lensDefault),
    held: false,
    active: false,
    side: 'left',
    x: PANEL_SIZE / 2,
    y: PANEL_SIZE / 2,
    zoom: LENS_ZOOM,
    radius: 150, // panel units; render.js draws a 2x disc of this radius
  };
  const reticle = { visible: false, side: 'left', x: PANEL_SIZE / 2, y: PANEL_SIZE / 2 };
  let gestureSeen = false;

  function refreshLensActive() {
    lens.active = lens.enabled || lens.held;
  }
  refreshLensActive();

  function gesture() {
    if (gestureSeen) return;
    gestureSeen = true;
    if (typeof view.onGesture === 'function') view.onGesture();
  }

  function radiusScale() {
    return game.settings && game.settings.bigTargets ? BIG_TARGET_SCALE : 1;
  }

  function locate(event) {
    const rect = typeof canvas.getBoundingClientRect === 'function'
      ? canvas.getBoundingClientRect()
      : { left: 0, top: 0 };
    return clientToPanel(view.getPanelRects(), rect, event.clientX, event.clientY);
  }

  function updatePointer(event) {
    const hit = locate(event);
    if (hit) {
      hover.inside = true;
      hover.side = hit.side;
      hover.x = hit.x;
      hover.y = hit.y;
      lens.side = hit.side;
      lens.x = hit.x;
      lens.y = hit.y;
    } else {
      hover.inside = false;
      hover.side = null;
      hover.x = null;
      hover.y = null;
    }
    if (canvas.style) {
      canvas.style.cursor = hover.inside && game.screen === 'playing'
        ? 'crosshair' : 'default';
    }
    if (typeof view.onHover === 'function') view.onHover({ ...hover });
    return hit;
  }

  function setLensEnabled(on) {
    lens.enabled = Boolean(on);
    refreshLensActive();
    if (typeof view.onLensChange === 'function') view.onLensChange({ ...lens });
    return lens.enabled;
  }

  function setLensHeld(on) {
    if (lens.held === Boolean(on)) return;
    lens.held = Boolean(on);
    refreshLensActive();
    if (typeof view.onLensChange === 'function') view.onLensChange({ ...lens });
  }

  // ---- pointer ---------------------------------------------------------------
  function onPointerMove(event) {
    updatePointer(event);
  }

  function onPointerDown(event) {
    gesture();
    const hit = updatePointer(event);
    if (event.button === 2) { // right button: hold for lens, never a find
      setLensHeld(true);
      return;
    }
    if (event.button !== undefined && event.button !== 0) return;
    reticle.visible = false;
    if (!hit || game.screen !== 'playing') return;
    game.attempt(hit.x, hit.y, { side: hit.side, radiusScale: radiusScale() });
  }

  function onPointerUp(event) {
    if (event.button === 2) setLensHeld(false);
  }

  function onPointerLeave() {
    hover.inside = false;
    hover.side = null;
    hover.x = null;
    hover.y = null;
    setLensHeld(false);
    if (canvas.style) canvas.style.cursor = 'default';
    if (typeof view.onHover === 'function') view.onHover({ ...hover });
  }

  function onContextMenu(event) {
    if (typeof event.preventDefault === 'function') event.preventDefault();
  }

  // ---- keyboard ----------------------------------------------------------------
  function isFormTarget(event) {
    const t = event.target;
    if (!t || typeof t !== 'object') return false;
    if (t.isContentEditable) return true;
    const tag = typeof t.tagName === 'string' ? t.tagName.toUpperCase() : '';
    if (tag === 'INPUT') {
      // Checkbox/radio toggles (the settings sheet) keep focus after a
      // click; they take no typed text, so game keys must still work.
      const type = typeof t.type === 'string' ? t.type.toLowerCase() : '';
      return type !== 'checkbox' && type !== 'radio';
    }
    return tag === 'TEXTAREA' || tag === 'SELECT';
  }

  function moveReticle(dx, dy) {
    reticle.visible = true;
    reticle.x = Math.min(PANEL_SIZE, Math.max(0, reticle.x + dx));
    reticle.y = Math.min(PANEL_SIZE, Math.max(0, reticle.y + dy));
    lens.side = reticle.side;
    lens.x = reticle.x;
    lens.y = reticle.y;
    if (typeof view.onReticleChange === 'function') {
      view.onReticleChange({ ...reticle });
    }
  }

  function onKeyDown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (isFormTarget(event)) return;
    gesture();
    const key = event.key;
    const lower = typeof key === 'string' ? key.toLowerCase() : '';

    if (key === 'Shift') { setLensHeld(true); return; }

    const step = event.shiftKey ? 5 : 40; // panel units
    switch (key) {
      case 'ArrowLeft': moveReticle(-step, 0); break;
      case 'ArrowRight': moveReticle(step, 0); break;
      case 'ArrowUp': moveReticle(0, -step); break;
      case 'ArrowDown': moveReticle(0, step); break;
      case 'Enter':
      case ' ':
        if (game.screen === 'playing') {
          reticle.visible = true;
          game.attempt(reticle.x, reticle.y, {
            side: reticle.side, radiusScale: radiusScale(),
          });
        }
        break;
      case 'Escape':
        if (typeof view.onBack === 'function') view.onBack();
        else game.back();
        break;
      default:
        if (lower === 'h') { if (game.screen === 'playing') game.useHint(); }
        else if (lower === 'l') setLensEnabled(!lens.enabled);
        else if (lower === 'p') game.togglePause();
        else if (lower === 'm') {
          if (typeof view.onMuteToggle === 'function') view.onMuteToggle();
          else if (typeof game.toggleSound === 'function') game.toggleSound();
        } else return;
    }
    // Handled keys must not scroll the page / re-trigger focused buttons.
    if (typeof event.preventDefault === 'function') event.preventDefault();
  }

  function onKeyUp(event) {
    if (event.key === 'Shift') setLensHeld(false);
  }

  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerup', onPointerUp);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('contextmenu', onContextMenu);
  if (keyboardTarget && typeof keyboardTarget.addEventListener === 'function') {
    keyboardTarget.addEventListener('keydown', onKeyDown);
    keyboardTarget.addEventListener('keyup', onKeyUp);
  }

  // Lens follows the settings default if main flips it between plates.
  const offSettings = typeof game.on === 'function'
    ? game.on('start', () => {
        if (game.settings) setLensEnabled(Boolean(game.settings.lensDefault));
        reticle.visible = false;
        reticle.x = PANEL_SIZE / 2;
        reticle.y = PANEL_SIZE / 2;
      })
    : null;

  return {
    hover,
    lens,
    reticle,
    setLensEnabled,
    destroy() {
      canvas.removeEventListener?.('pointermove', onPointerMove);
      canvas.removeEventListener?.('pointerdown', onPointerDown);
      canvas.removeEventListener?.('pointerup', onPointerUp);
      canvas.removeEventListener?.('pointerleave', onPointerLeave);
      canvas.removeEventListener?.('contextmenu', onContextMenu);
      keyboardTarget?.removeEventListener?.('keydown', onKeyDown);
      keyboardTarget?.removeEventListener?.('keyup', onKeyUp);
      if (offSettings) offSettings();
    },
  };
}

export default attachInput;
