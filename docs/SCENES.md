# Scenes

A scene is a little set piece that plays on a **trigger**. When idle she always
sleeps in her bed; that is the only idle scene that ships with the app. If you
add your own for the same trigger, one is picked at random (weighted).

| Trigger | When | How long |
|---|---|---|
| `idle` | no keyboard or mouse for 8 s | until you're back; with `duration`, it switches to another random idle scene after that many seconds |
| `wake` | first input after an idle scene | `duration` seconds (default 1.5), then back to typing |
| `start` | the app starts | `duration` seconds, then typing |

## Where scenes live

- **Your own:** drop a folder into
  - Linux: `~/.config/paw-overlay/scenes/`
  - Windows: `%APPDATA%\paw-overlay\scenes\`

  The app creates the folder on first run and reads it at start, so restart
  the app to pick up a new scene. Nothing needs rebuilding.
- **Bundled:** `public/scenes/<id>/`, listed in `public/scenes/index.json`.
  These ship with the app: `nap-in-bed`, `wake-hello`.

## scene.json

```json
{
  "name": "Nap in her bed",
  "triggers": ["idle"],
  "margin": [16, 16],
  "layers": [
    { "type": "bed",         "anchor": "right", "x": -10, "bottom": -18, "height": 160 },
    { "type": "sprite",      "src": "sleep/", "anchor": "right", "x": 34,  "bottom": -60, "height": 215, "crop": [0, 0, 1, 0.6] },
    { "type": "bed-blanket", "anchor": "right", "x": -42, "bottom": -18, "height": 168, "crop": [0, 0, 1, 0.63] },
    { "type": "bed-front",   "anchor": "right", "x": -10, "bottom": -18, "height": 160 },
    { "type": "sprite",      "src": "sleep/", "anchor": "right", "x": 34,  "bottom": -60, "height": 215, "crop": [0, 0, 0.31, 0.6] }
  ]
}
```

Layers draw in order, back to front. Sizes and offsets are in pixels for a
280 px tall strip (100% size), and scale with the size set in the app.

| Field | Meaning |
|---|---|
| `type` | `image` (PNG/WebP with transparency), `sprite` (a folder with `sheet.png` + `manifest.json`), `video` (`.webm`; VP9 with alpha for a keyed clip), `bed`, `bed-blanket`, `bed-front` (the built-in dog bed, its blanket and its front rim; same position for all three, her after `bed`) |
| `src` | path relative to the scene folder |
| `anchor` | `left`, `center` or `right` edge of the screen (default `right`) |
| `x` | distance from that edge to the layer's near side |
| `bottom` | distance from the bottom of the screen |
| `height` | drawn height; width follows the asset's aspect ratio |
| `flip` | mirror horizontally |
| `opacity` | 0 to 1 |
| `fadeEdge` | sprites the camera cut off on one side (see `dock` below): fade that side out over this fraction of the width |
| `crop` | show only part of the layer: `[left, top, right, bottom]` as fractions of its box |
| `rotate` | turn the layer, degrees clockwise |

`weight` (default 1) is the relative chance among scenes with the same trigger.

`margin` is `[side, bottom]` in pixels, kept free at the screen's edges. It stays
the same at every size, so the scene keeps to its corner; `x` and `bottom` grow
with her. They can be negative, to hide the empty edge around a picture.

## Adding a video of her

Key her out of the clip (background removed) into a sprite folder inside your
scene, then point a `sprite` layer at it:

```bash
cd tools/keying
uv run key.py ~/Videos/zoomies.mp4 --name zoomies --start 2 --end 5 --align track \
  --out ~/.config/paw-overlay/scenes/zoomies
```

That writes `~/.config/paw-overlay/scenes/zoomies/zoomies/` (`sheet.png`,
`manifest.json`, `preview.webp`). Then add `scene.json` next to it:

```json
{
  "name": "Zoomies",
  "triggers": ["idle"],
  "duration": 20,
  "layers": [
    { "type": "sprite", "src": "zoomies/", "anchor": "center", "x": 0, "bottom": 0, "height": 200 }
  ]
}
```

Useful `key.py` options: `--pingpong` for clips that don't loop cleanly,
`--smooth` for still clips like sleeping, `--mirror` to face the other way,
`--dock left|right` when the camera cut her off on that side (anchor her to
that screen edge, or use `fadeEdge`).

A ready-keyed `.webm` with alpha can go straight into a `video` layer. A plain
`.mp4` still has its background, so key it with `key.py` first.
