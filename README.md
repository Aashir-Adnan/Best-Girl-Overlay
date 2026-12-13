<div align="center">

# Best Girl Overlay

**A real dog in the corner of your screen who types along with you.**

[![Latest release](https://img.shields.io/github/v/release/Aashir-Adnan/Best-Girl-Overlay?label=download&color=c8473c)](https://github.com/Aashir-Adnan/Best-Girl-Overlay/releases/latest)
[![Checks](https://img.shields.io/github/actions/workflow/status/Aashir-Adnan/Best-Girl-Overlay/ci.yml?branch=main&label=checks)](https://github.com/Aashir-Adnan/Best-Girl-Overlay/actions/workflows/ci.yml)
![Windows and Linux](https://img.shields.io/badge/runs%20on-Windows%20%7C%20Linux-1d7478)

<img src="docs/media/demo.webp" width="860" alt="A German Shepherd types on a small keyboard, follows the cursor with her head, uses a mouse, falls asleep in a red dog bed, then wakes up with her nose close to the screen.">

</div>

She's my German Shepherd, cut out of real photos of her. When you press a key,
her paw reaches for that key. When you use the mouse, so does she. When you stop
for a while, she goes to bed.

## What she does

- **Types with you.** Each paw goes to the key you pressed, on a 3D keyboard.
- **Uses the mouse.** Her paw moves and clicks when yours does.
- **Watches your cursor.** Her head turns to follow it around the screen.
- **Naps** when you've been away for a few seconds, and says hello when you're back.
- **Stays out of the way.** Clicks go straight through her to whatever is underneath.
- **Sits where you want.** Any corner of the screen, from half to double size.
- **Keeps herself up to date.** New versions install with one click.

## Install

Download from the **[latest release](https://github.com/Aashir-Adnan/Best-Girl-Overlay/releases/latest)**:

| System | Get this |
| --- | --- |
| Windows 10, 11 | the file ending in `_x64-setup.exe` |
| Ubuntu, Debian | `.deb` |
| Fedora | `.rpm` |
| Arch and other Linux | `install.sh`, then run `bash install.sh` |

Then open **Paw Overlay** from your Start menu or app menu.

Windows may warn about an unknown app, because it isn't code-signed: choose
**More info**, then **Run anyway**. On Linux with Wayland, she needs one extra
permission to see your keyboard. The [install guide](docs/INSTALL.md) covers both.

## Start, stop, settings, private mode

<img align="right" src="docs/media/app-window.png" width="230" alt="The app window, with her face, a private mode switch, a size slider, a corner picker, an update switch and a Stop button.">

Opening the app starts her and shows this window. Close it and she stays; open
the app again to get it back. **Stop** closes her completely.

**Size** makes her, her keyboard and her bed smaller or bigger, from half to
double. She changes as you drag. **Corner** puts her in any corner of the screen.

**Check for updates** looks for a new version on GitHub, and shows an **Update**
button when there is one. She updates and comes straight back. (Installed with a
`.deb` or `.rpm`? Then it takes you to the download instead.)

**Private mode** is for passwords and screen sharing. She sleeps, and the app
stops reading your keyboard and mouse until you switch it off. On Windows and
X11 you can also press <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>P</kbd>.

<br clear="right">

## Is it a key logger?

No. To move her paw, the app has to know which key was pressed. It turns that
into a spot on the keyboard picture, moves the paw and forgets it. Nothing you
type is saved or sent; the only thing it downloads is the update check, which
you can turn off. Tests on every change
check both that and private mode. [How it works, and how to check it yourself](docs/PRIVACY.md).

## Make it yours

- [Add your own scenes](docs/SCENES.md): pictures, videos and props for naps and wake-ups.
- [Use your own dog](docs/ASSETS.md): how her photos were cut out, with the scripts to do it.

## Build it

You need Node 22, Rust and, on Linux, `webkit2gtk-4.1`.

```bash
npm install
npm run tauri dev
```

<details>
<summary>What's where</summary>

```
src/                 drawing and behaviour (TypeScript)
src-tauri/src/input  keyboard and mouse input (Rust)
public/dog/          her cut-outs: body, legs, heads, sleep
public/scenes/       naps and wake-ups
tools/keying/        cuts her out of photos and videos
tools/props/         models the keyboard, mouse and bed in Blender
packaging/linux/     install script and Hyprland settings
docs/                guides and research notes
```

To release, set the version in `src-tauri/tauri.conf.json`, then push a `vX.Y.Z`
tag. GitHub Actions builds the installers into a draft release.

</details>

## License

The code is [MIT](LICENSE): use it, change it, share it. The pictures of her are
[not included](PHOTOS.md), so put your own dog in your version.

Built with [Tauri](https://tauri.app).
