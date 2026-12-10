# Install

Get the files from the [latest release](https://github.com/Aashir-Adnan/Best-Girl-Overlay/releases/latest).
The repo is private, so you need to be signed in to an account that has access,
or copy the files over some other way.

## Windows 10 and 11

Run `Paw.Overlay_x.y.z_x64-setup.exe`. It installs for the current user, so no
admin prompt. The installer isn't code-signed, so SmartScreen may warn: choose
**More info**, then **Run anyway**. (There's also an `.msi`.)

She appears along the bottom of the screen. Right-click the tray paw to switch
private mode, hide or quit. To start her at login, put a shortcut in
`shell:startup`.

## Linux

Any distribution: download the `.AppImage` and `install.sh` into one folder, then

```bash
bash install.sh
```

It installs for your user, adds a menu entry, and offers to start at login and
(on Wayland) to add you to the `input` group. `bash install.sh --uninstall`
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
  [`packaging/linux/hyprland.lua`](../packaging/linux/hyprland.lua), and start it
  with `hl.exec_cmd("paw-overlay")`.
- The tray menu needs a tray (GNOME: the AppIndicator extension).

## Private mode

She goes to sleep and the app stops listening to the keyboard and mouse until
you switch it off. Use it while typing passwords or sharing your screen. It
stays on after a restart.

| | |
| --- | --- |
| Tray | **Private mode (she just sleeps)** |
| Windows, X11 | Ctrl+Alt+P |
| Wayland | bind a key to `paw-overlay --private` in your desktop's shortcut settings |
| Scripts | `paw-overlay --private=on`, `paw-overlay --private=off` |

## What it reads

See [PRIVACY.md](PRIVACY.md).
