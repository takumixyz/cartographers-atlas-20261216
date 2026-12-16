# The Cartographer's Atlas

[![make.fun competition](https://make.fun/badge/best-spot-the-difference-game-20261216-0400.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400)
[![rank](https://make.fun/badge/best-spot-the-difference-game-20261216-0400/takumixyz/cartographers-atlas-20261216/rank.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400)
[![reward](https://make.fun/badge/best-spot-the-difference-game-20261216-0400/takumixyz/cartographers-atlas-20261216/reward.svg)](https://make.fun/bounty/best-spot-the-difference-game-20261216-0400)

A spot-the-difference game of twelve fictional island charts. Each plate is
surveyed twice — as surveyed, and as printed — and the printer has quietly
changed 8 to 19 details: a lighthouse loses its stripes, a whale surfaces
off the east shoal, a windmill turns the other way. 162 differences across
12 plates, drawn entirely in code: 50+ landmark kinds, procedurally dense
parchment charts, no images, no network.

Four modes (Campaign, Timed, Daily, Endless), a 2× brass magnifier, hints
that cost time, streak scoring, keyboard play, and a cartographer's log
narrating every find.

## Play

Static files, offline. Serve the folder and open `game/index.html`:

```
node serve.ts   # then http://localhost:8080
```

## Layout

- `game/js/landmarks.js` — 50+ code-drawn landmark kinds
- `game/js/plates.js` — the twelve plate definitions
- `game/js/world.js` — seeded chart generation and difference placement
- `game/js/render.js` — parchment, sea, coast, markers, lens
- `game/js/state.js` — modes, timer, scoring, progression
- `game/js/input.js` — pointer, keyboard reticle, magnifier
- `game/js/audio.js` — synthesized sound, no audio files
- `main.ts` — hands the game in (copies `game/` + `screenshots/`, writes the dossier)

MIT licensed.
