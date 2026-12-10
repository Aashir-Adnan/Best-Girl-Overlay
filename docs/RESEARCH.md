# Research: existing overlays and the choices made here

Researched December 2026.

## Prior art

| Project | Stack | Platforms | Character format | Takeaway |
| --- | --- | --- | --- | --- |
| [ayangweb/BongoCat](https://github.com/ayangweb/BongoCat) | Rust/Tauri, Apache-2.0, ~25k stars | Windows, macOS (Linux X11 builds dropped from the README) | Live2D (Cubism) models | The most polished reference. Custom characters must be Live2D rigs, which means a hand-rigged dog. Real photo/video sprites don't fit. |
| [saatvik333/wayland-bongocat](https://github.com/saatvik333/wayland-bongocat) | C, MIT | Wayland (wlr-layer-shell: Sway, Hyprland, ...) | PNG frames | Shows the Wayland route: layer-shell surface and reading `/dev/input` with the user in the `input` group. Has idle sleep. Linux only. |
| [kuroni/bongocat-osu](https://github.com/kuroni/bongocat-osu) | C++/SFML, MIT | Windows (Linux via Wine or forks) | PNG layers | The classic layered approach: body + left paw up/down + right paw up/down + mouse paw. Same layering used here. |
| [SeakMengs/WindowPet](https://github.com/SeakMengs/WindowPet) | Tauri + React, MIT | Windows, macOS, Linux | Sprite sheets | Desktop pets that walk around the screen with sprite sheets. Good model for the walking/idle side. |
| [Sivecano/layer_bongocat](https://codeberg.org/Sivecano/layer_bongocat) | layer-shell + libinput | Wayland | | Proof of concept of the same Wayland approach. |
| Input Overlay (OBS plugin) | C++ | Windows, Linux | Key graphics | Useful only as a reference for global input capture. |

None of these combine "real pet from video", Windows and Wayland. The closest
fits, BongoCat and WindowPet, are Tauri apps, which settles the stack.

## Decisions

**Tauri 2 (Rust + webview canvas).** Small installers (a few MB), Windows and
Linux bundles from one GitHub Actions workflow, transparent click-through
windows, tray menu. Electron would work too but ships about 100 MB per install.

**Sprite sheets, not Live2D.** Her animations come from real video, so each is
a cut-out PNG sprite sheet plus a small JSON manifest. Typing is layered like
bongocat-osu: a sitting body with left and right paw layers, each up or down.

**Input capture**

| Platform | Backend | Notes |
| --- | --- | --- |
| Windows | `rdev` (low-level hooks) | No admin needed. |
| Linux X11 | `rdev` (XRecord) | No setup. |
| Linux Wayland | `evdev` crate on `/dev/input/event*` | Wayland blocks global hooks by design. User must be in `input` group, the same trade-off wayland-bongocat makes. Touchpads come through as absolute positions and are turned into deltas. |

Privacy: input is reduced in Rust to "left paw / right paw / click / mouse
delta" and sent to the webview at 60 Hz. Key codes never reach the UI.

**Window.** A full-width, 280 px tall strip along the bottom of the screen, so
she can walk edge to edge inside one transparent click-through window. On
Windows and X11 the app places itself. On Wayland the compositor places it
(Hyprland rule in `packaging/linux/hyprland.lua`).

Later option: a real `wlr-layer-shell` surface via `gtk-layer-shell` would make
placement automatic on Hyprland/Sway/KDE without window rules.

**Background removal.** `tools/keying/key.py`: ffmpeg extracts frames, then
[BiRefNet](https://github.com/ZhengPeng7/BiRefNet) (MIT, through `rembg`) mattes
each frame. The script keeps only the largest blob (her), optionally takes a
temporal median to stop flicker, then crops, follows her across the frame for
walk clips, and packs the sheet with a preview.

If BiRefNet's per-frame mattes flicker on fur, try next:
- [MatAnyone](https://github.com/pq-yang/MatAnyone) for temporally stable video
  matting (S-Lab license: fine for personal, non-commercial use).
- SAM 2 to click on her in frame 1 and track her if other objects get picked up.
