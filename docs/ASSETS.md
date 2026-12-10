# Her photos and footage

## What's in use now

| Sprite | Source | Notes |
| --- | --- | --- |
| `pose-rest` | `img12.jpg`: lying down facing the camera | Leash removed (large blue regions only) |
| `paw` | `img22.jpg`: her front paw, rotated toes-down | Colour-matched to her legs in img12; mirrored for the left paw |
| `sleep` | `vid06.mp4`, 22.8–24.9 s, 10 fps, 21 frames | Graded in Kdenlive (see `tools/grading`); mirrored and docked to the right screen edge, where the camera cut her off; plays forward then back |
| `walk` | none yet | No side-on walking clip in the footage. When idle she always sleeps until there is one |

Typing layout: her body photo behind a keyboard (left paw) and mouse (right
paw). Her real paw taps keys, presses on clicks and follows the mouse.

Source media lives in `footage/` (git-ignored).


Everything she does on screen is cut from real photos and video of her: no
drawn paws, no cartoon rig. `tools/keying/key.py` removes the background and
writes a sprite sheet to `public/dog/<name>/`.

| Name | What to shoot | Source |
| --- | --- | --- |
| `pose-rest` | Her sitting at (or behind) a keyboard, facing the camera, front paws resting on it | 1 photo |
| `pose-left` | Same spot, her **left** front paw lifted or pressing | 1 photo |
| `pose-right` | Same spot, her **right** front paw lifted or pressing | 1 photo |
| `pose-both` | Optional: both paws up (used for the space bar) | 1 photo |
| `sleep` | Her asleep, camera still, 3 to 6 s. One breath in and out loops well | video, or a few photos |
| `walk` | Her walking **side-on** past a still camera, one full stride (about 1 s) | video |

How typing works: on each key press the overlay swaps to the photo for that
side (left half of the keyboard: left paw; right half: right paw) for a split
second, then back to `pose-rest`. Moving the mouse leans her slightly, and
clicking shows the right-paw photo. Only `pose-rest` is required; any missing
pose falls back to it.

### Getting the pose photos

- Use burst mode with a treat held just above the keyboard: she'll lift a paw,
  and the burst catches the moment. Pick the best frame per paw.
- Keep the phone in the **same place** for all pose photos (lean it on
  something) so she's the same size and angle in each. The script lines them
  up, but a moved camera still shows as a jump.
- A real keyboard in the photo is fine. Keying keeps only her, and the overlay
  draws its own keyboard under her paws.
- If she won't hold the pose, film her pawing at the keyboard and run the
  clip with `--start/--end` to pick frames out of it.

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
uv run key.py ~/Pictures/rest.jpg  --name pose-rest
uv run key.py ~/Pictures/left.jpg  --name pose-left
uv run key.py ~/Pictures/right.jpg --name pose-right
uv run key.py ~/Videos/sleep.mp4   --name sleep --start 2 --end 6 --smooth
uv run key.py ~/Videos/walk.mp4    --name walk --start 10.4 --end 11.6 --facing left
```

- Photos are rotated per their EXIF data and each one is cropped to her own
  outline (`--align each`). Several photos in one call become frames of one
  animation, in the order given.

- The first run downloads the BiRefNet model (about 1 GB). Add
  `--model birefnet-general-lite` for a faster, smaller one.
- Open `public/dog/<name>/preview.webp` to check the cut-out over a checkerboard.
- Bad frame? Fix `tools/keying/work/<name>/cutout/c_00NN.png` in GIMP/Krita, then
  `uv run key.py --name <name> --repack`.
- `walk` follows her across the frame automatically (`--track`); the app then
  moves her across the screen and mirrors her when she turns around.
- The source videos are git-ignored; only the sprite sheets get committed.
- To check sprites without the app, run `npm run dev` and open
  http://localhost:1420. In a plain browser the page's own keys and mouse drive her.

## Heads that follow the cursor

`tools/keying/parts.py` cuts one head per direction and writes it to
`public/dog/rig/head-*.png`, matched to the torso's color and softness. The app
shows the nearest look and pivots it at the neck for the angles in between.
Looks to one side are mirrored for the other.

| Look | Photo |
| --- | --- |
| straight ahead | img03 |
| down | img12 |
| side | img14 |
| side and down | img15 |
| side and up, and straight up | img04 |

To add or swap one, edit `HEADS` in `parts.py` (photo, scale, neck point,
outline, yaw and pitch) and run `uv run parts.py`.

## Wake-up face

`public/scenes/wake-hello/face.png` is her face from `footage/src/wake.jpg`,
cut with `softcut.py` and outlined by `build_wake` in `parts.py`. It shows for a
moment when she wakes up.
