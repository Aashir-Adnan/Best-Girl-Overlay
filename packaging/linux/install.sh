#!/usr/bin/env bash
# Installs Paw Overlay for the current user on any Linux distribution.
#
#   ./install.sh [Paw-Overlay.AppImage]   install (default: the AppImage next to
#                                         this script, else the latest release
#                                         through the GitHub CLI)
#   ./install.sh --uninstall
set -euo pipefail

BIN=$HOME/.local/bin/paw-overlay
APP=$HOME/.local/share/paw-overlay
DATA=${XDG_DATA_HOME:-$HOME/.local/share}
DESKTOP=$DATA/applications/paw-overlay.desktop
AUTOSTART=${XDG_CONFIG_HOME:-$HOME/.config}/autostart/paw-overlay.desktop

if [[ ${1:-} == --uninstall ]]; then
  rm -f "$BIN" "$APP/paw-overlay.AppImage" "$DESKTOP" "$AUTOSTART"
  rmdir "$APP" 2>/dev/null || true
  echo "Removed. If you added yourself to the input group for this, undo it with:"
  echo "  sudo gpasswd -d $USER input"
  exit
fi

ask() { [[ -t 0 ]] && read -rp "$1 [y/N] " a && [[ $a == [yY]* ]]; }

case $(uname -m) in
  x86_64) arch=amd64 ;;
  aarch64) arch=aarch64 ;;
  *) echo "No build for $(uname -m)." >&2; exit 1 ;;
esac

image=${1:-}
if [[ -z $image ]]; then
  here=$(cd "$(dirname "$0")" && pwd)
  image=$(find "$here" -maxdepth 1 -name "*_$arch.AppImage" | sort -V | tail -1)
fi
if [[ -z $image ]]; then
  command -v gh >/dev/null || {
    echo "Put the .AppImage next to this script, or install the GitHub CLI and run 'gh auth login'." >&2
    exit 1
  }
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  gh release download --repo Aashir-Adnan/Best-Girl-Overlay --pattern "*_$arch.AppImage" --dir "$tmp"
  image=$(find "$tmp" -name '*.AppImage')
fi

install -Dm755 "$image" "$APP/paw-overlay.AppImage"
mkdir -p "$(dirname "$BIN")" "$(dirname "$DESKTOP")"
cat > "$BIN" <<WRAP
#!/bin/sh
# AppImages mount themselves with FUSE; unpack instead where it's missing.
command -v fusermount3 >/dev/null || command -v fusermount >/dev/null || export APPIMAGE_EXTRACT_AND_RUN=1
exec "$APP/paw-overlay.AppImage" "\$@"
WRAP
chmod +x "$BIN"
cat > "$DESKTOP" <<ENTRY
[Desktop Entry]
Type=Application
Name=Paw Overlay
Comment=My dog types along with me
Exec=$BIN
Categories=Amusement;
Actions=private;

[Desktop Action private]
Name=Private mode on/off
Exec=$BIN --private
ENTRY
echo "Installed. Start it from your app menu, or run: $BIN"

if ask "Start it when you log in?"; then
  mkdir -p "$(dirname "$AUTOSTART")"
  cp "$DESKTOP" "$AUTOSTART"
fi

# Wayland doesn't share input between apps, so it reads /dev/input there.
can_read=
for dev in /dev/input/event*; do [[ -r $dev ]] && can_read=1; done
if [[ ${XDG_SESSION_TYPE:-} == wayland && -z $can_read ]] && ! id -nG "$USER" | grep -qw input; then
  echo
  echo "On Wayland she needs the 'input' group to see your keyboard and mouse."
  echo "Every program you run gets that access too, not just this one."
  if ask "Add $USER to the input group (sudo)?"; then
    sudo usermod -aG input "$USER"
    echo "Done. Log out and back in."
  else
    echo "Later: sudo usermod -aG input $USER"
  fi
fi
if [[ -n ${HYPRLAND_INSTANCE_SIGNATURE:-} ]]; then
  echo
  echo "Hyprland: add the window rule and key bind from packaging/linux/hyprland.lua."
fi
