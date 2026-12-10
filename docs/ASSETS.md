# Her footage

The overlay needs five animations in `public/dog/`. Each is a sprite sheet with
a transparent background, made by `tools/keying/key.py`.

| Animation | What to film | Frames |
| --- | --- | --- |
| `sleep` | Her asleep, camera still, 3 to 6 s. One breath in and out loops well. | 24 to 72 |
| `walk` | Her walking **side-on** past a still camera, ideally on a plain floor. Trim to one full stride (about 1 s). | 8 to 16 |
| `sit` | Her sitting facing the camera, front paws down, as if at a desk. | 1 to 24 (blinks, ear twitches) |
| `paw-left` | Frame 0: left paw raised. Frame 1: left paw down. | 2 |
| `paw-right` | Same for the right paw. | 2 |

`sleep` and `walk` come straight from your videos. The typing pose (`sit`,
`paw-*`) won't be in a sleeping or walking clip, so it needs either:

1. **Photos** of her sitting facing the camera, and a couple with a paw lifted
   (treats help). Then split paws from body in an image editor (GIMP/Krita):
   body layer without front paws, plus each paw up/down. Or
2. **Illustrated paws** drawn to match her coat, over a photo of her sitting.
   This is how Bongo Cat style overlays usually do it, and it is easier to make look right.

## Filming tips

- Still camera (tripod or propped phone), landscape, 1080p is plenty.
- Plain background that contrasts with her coat. The model handles busy
  rooms, but contrast gives cleaner fur edges.
- Even light, no strong shadow under her (shadows can get keyed in as "dog").
- For the walk, film from her side at her height, so the stride reads clearly
  when we slide her across the screen.

## Keying

```bash
cd tools/keying
uv run key.py VIDEO --name sleep --start 2 --end 6 --smooth
uv run key.py VIDEO --name walk --start 10.4 --end 11.6 --facing left
```

- The first run downloads the BiRefNet model (about 1 GB). Add
  `--model birefnet-general-lite` for a faster, smaller one.
- Open `public/dog/<name>/preview.webp` to check the cut-out over a checkerboard.
- Bad frame? Fix `tools/keying/work/<name>/cutout/c_00NN.png` in GIMP/Krita, then
  `uv run key.py --name <name> --repack`.
- `walk` follows her across the frame automatically (`--track`); the app then
  moves her across the screen and mirrors her when she turns around.
- The source videos are git-ignored; only the sprite sheets get committed.
