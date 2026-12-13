# Install

Get the files from the [latest release](https://github.com/Aashir-Adnan/Best-Girl-Overlay/releases/latest).

Paw Overlay is an ordinary app. Open it from your app menu and she appears, with
a small window for private mode, her size and corner, starting at login, updates
and **Stop**. Close that window and she stays; open the app again to get it back.
The tray icon has private mode, Hide and Stop, and says when there's an update.

## Updating

From v0.1.6 on, the app updates itself: open its window and press **Update**
when it offers one. Older versions can't do that, so install v0.1.6 or later
over them once by hand, the same way you installed them. Your settings stay.
Updates install by themselves on Windows and from the AppImage (`install.sh`);
with a `.deb` or `.rpm`, install the new package from the releases page.

## Windows 10 and 11

Run `Paw.Overlay_x.y.z_x64-setup.exe`. It installs for the current user, so no
admin prompt. The installer isn't code-signed, so SmartScreen may warn: choose
**More info**, then **Run anyway**. (There's also an `.msi`.)

Then open **Paw Overlay** from the Start menu.

## Linux

Any distribution: download the `.AppImage` and `install.sh` into one folder, then

```bash
bash install.sh
```

It installs for your user, adds it to your app menu and, on Wayland, offers to
add you to the `input` group. Without the `.AppImage` it downloads the latest. `bash install.sh --uninstall`
removes it. Or use a package: `sudo apt install ./Paw.Overlay_*.deb` on
Debian/Ubuntu, `sudo dnf install ./Paw.Overlay-*.rpm` on Fedora.

Builds need glibc 2.35 or newer (Ubuntu 22.04, Debian 12, Fedora 36 or later).

### Wayland: allow reading input

Wayland doesn't let apps see input meant for others, so there the overlay reads
`/dev/input`, which needs the `input` group:

```bash
sudo usermod -aG input "$USER"   # then log out and back in
```

This gives every program you run the same access, not only this one. If you'd
rather not, use an X11 session, where no group is needed. To force a method, set
`PAW_INPUT=evdev` or `PAW_INPUT=x11`.

### Desktops

- **X11, KDE, GNOME and others**: nothing to set up. On Wayland it runs through
  XWayland so it can sit at the bottom and stay on top.
- **Hyprland**: add the window rule and key bind from
  [`packaging/linux/hyprland.lua`](../packaging/linux/hyprland.lua). To start her at login, add
  `hl.on("hyprland.start", function() hl.exec_cmd("paw-overlay --at-login") end)`.
  Set up before v0.1.6? Change the rule's `size` to `{ "monitor_w", "monitor_h" }`
  and its `move` to `{ "0", "0" }`, or the corner and size settings won't work.
- The tray menu needs a tray (GNOME: the AppIndicator extension).

## Private mode

She goes to sleep and the app stops listening to the keyboard and mouse until
you switch it off. Use it while typing passwords or sharing your screen. It
stays on after a restart.

| | |
| --- | --- |
| App window or tray | **Private mode ** |
| Windows, X11 | Ctrl+Alt+P |
| Wayland | bind a key to `paw-overlay --private` in your desktop's shortcut settings |
| Scripts | `paw-overlay --private=on`, `paw-overlay --private=off` |

## What it reads

See [PRIVACY.md](PRIVACY.md).
