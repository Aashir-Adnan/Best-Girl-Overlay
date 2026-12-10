# Paw Overlay

A transparent, click-through desktop overlay where my dog types along with my
keyboard and paws at the mouse. When I stop for a while she wanders across the
bottom of the screen or curls up and sleeps.

Runs on **Windows** and **Linux** (X11 and Wayland).

## Status

| Piece | State |
| --- | --- |
| Overlay window (transparent, always on top, click-through, tray menu) | written |
| Global input: Windows hooks, X11 XRecord, Wayland evdev | written, compiled in CI |
| Renderer: typing (photo poses) / walking / sleeping | working with placeholder art |
| Keying pipeline (video to transparent sprite sheet) | working, waiting on her footage |
| Installers (Windows .exe/.msi, Linux AppImage/.deb/.rpm) | release workflow on tag |

## Layout

```
src/                 canvas renderer + state machine (TypeScript)
src-tauri/src/input  global keyboard/mouse capture (Rust)
public/dog/<anim>/   her sprite sheets: pose-rest/left/right, sleep, walk
tools/keying/        cut her out of a video into a sprite sheet
packaging/linux/     Hyprland window rule
docs/                research, footage guide, install notes
```

## Develop

Needs Node 22, Rust (rustup) and, on Linux, `webkit2gtk-4.1`.

```bash
npm install
npm run tauri dev
```

## Add her footage

See [docs/ASSETS.md](docs/ASSETS.md). In short:

```bash
cd tools/keying
uv run key.py ~/Pictures/rest.jpg --name pose-rest
uv run key.py ~/Pictures/left.jpg --name pose-left
uv run key.py ~/Videos/sleep.mp4 --name sleep --start 2 --end 6 --smooth
uv run key.py ~/Videos/walk.mp4  --name walk  --start 10.4 --end 11.6 --facing left
```

## Install

See [docs/INSTALL.md](docs/INSTALL.md). Tag a release (`git tag v0.1.0 && git push --tags`)
and GitHub Actions builds the installers into a draft release.
