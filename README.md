# Best Girl Overlay

A transparent, click-through desktop overlay where my dog types along with my
keyboard, paws at the mouse and follows the cursor with her head. When I stop
for a while she curls up in her bed.

Runs on **Windows** and **Linux** (X11 and Wayland).

- [Install](docs/INSTALL.md)
- [Private mode](docs/INSTALL.md#private-mode): she just sleeps, and nothing is read
- [Privacy](docs/PRIVACY.md): no key logging, nothing stored, nothing sent
- [Add your own scenes](docs/SCENES.md)

## Layout

```
src/                 canvas renderer + state machine (TypeScript)
src-tauri/src/input  global keyboard/mouse capture (Rust)
public/dog/          her cut-outs: rig/ (body, legs, heads) and sleep/
tools/keying/        cut her out of a video into a sprite sheet
packaging/linux/     install script, Hyprland rule and key bind
docs/                research, footage guide, install notes
```

## Develop

Needs Node 22, Rust (rustup) and, on Linux, `webkit2gtk-4.1`.

```bash
npm install
npm run tauri dev
```

## Her pictures

See [docs/ASSETS.md](docs/ASSETS.md).

## Release

Set the version in `src-tauri/tauri.conf.json`, then `git tag vX.Y.Z && git push --tags`.
GitHub Actions builds the Windows and Linux installers into a draft release;
publish it once you've tried them.
