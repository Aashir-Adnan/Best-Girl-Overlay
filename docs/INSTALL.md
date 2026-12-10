# Install

Installers come from the draft GitHub release built by `.github/workflows/release.yml`.

## Windows

Run `Paw Overlay_x.y.z_x64-setup.exe`. It installs for the current user, so no
admin prompt. The dog appears along the bottom of the screen; right-click the
tray paw icon to pause, hide or quit. To start it at login, put a shortcut in
`shell:startup`.

## Linux

Pick one:

- **AppImage**: `chmod +x Paw*.AppImage && ./Paw*.AppImage`
- **Debian/Ubuntu**: `sudo apt install ./paw-overlay_*.deb`
- **Fedora**: `sudo dnf install ./paw-overlay-*.rpm`
- **Arch**: run the AppImage, or `debtap` the .deb. An AUR PKGBUILD is a later step.

### Wayland: allow reading input

Wayland compositors don't let apps see global key presses, so on Wayland the
overlay reads `/dev/input` directly. Your user has to be in the `input` group:

```bash
sudo usermod -aG input "$USER"   # then log out and back in
```

It only reads which half of the keyboard was pressed and how far the mouse
moved. Key codes never leave the Rust input thread. If it can't read the
devices, a hint shows in the corner of the overlay.

On X11 no group is needed. To force a backend, set `PAW_INPUT=evdev` or `PAW_INPUT=x11`.

### Hyprland

Wayland apps can't position themselves, so add the rule from
[`packaging/linux/hyprland.lua`](../packaging/linux/hyprland.lua) to your rules
file, and autostart it with `hl.exec_once("paw-overlay")` (or your config's
equivalent). The tray menu needs a tray host, such as Waybar's `tray` module.

Other Wayland desktops: GTK can't ask the compositor to keep a window above
others, so set it in the desktop instead. On KDE, add a Window Rule for title
`paw-overlay` with "Keep above" and "Accept focus: No". GNOME has no such rule
for Wayland apps; run it under XWayland there with `GDK_BACKEND=x11 PAW_INPUT=evdev`.
