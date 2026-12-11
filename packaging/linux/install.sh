#!/usr/bin/env bash
# Installs Paw Overlay for the current user on any Linux distribution.
#
#   ./install.sh [Paw-Overlay.AppImage]   install (default: the AppImage next to
#                                         this script, else the latest release)
#   ./install.sh --uninstall
set -euo pipefail

BIN=$HOME/.local/bin/paw-overlay
APP=$HOME/.local/share/paw-overlay
DATA=${XDG_DATA_HOME:-$HOME/.local/share}
DESKTOP=$DATA/applications/paw-overlay.desktop
AUTOSTART=${XDG_CONFIG_HOME:-$HOME/.config}/autostart
ICON=$DATA/icons/hicolor/128x128/apps/paw-overlay.png
REPO=Aashir-Adnan/Best-Girl-Overlay

if [[ ${1:-} == --uninstall ]]; then
  [[ -x $BIN ]] && "$BIN" --stop >/dev/null 2>&1 || true
  rm -f "$BIN" "$APP/paw-overlay.AppImage" "$DESKTOP" "$ICON"
  grep -lsF "$APP/" "$AUTOSTART"/*.desktop | xargs -r rm -f   # "Start when I log in"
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
  echo "Downloading the latest release..."
  url=$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" |
    grep -o "https://[^\"]*_$arch\.AppImage" | head -1) || true
  [[ -n $url ]] || { echo "Couldn't find a download. Put the .AppImage next to this script instead." >&2; exit 1; }
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  image=$tmp/paw-overlay.AppImage
  curl -fL --progress-bar -o "$image" "$url"
fi

[[ -x $BIN ]] && "$BIN" --stop >/dev/null 2>&1 || true   # replacing a running copy
install -Dm755 "$image" "$APP/paw-overlay.AppImage"
mkdir -p "$(dirname "$BIN")" "$(dirname "$DESKTOP")"
cat > "$BIN" <<WRAP
#!/bin/sh
# AppImages mount themselves with FUSE; unpack instead where it's missing.
command -v fusermount3 >/dev/null || command -v fusermount >/dev/null || export APPIMAGE_EXTRACT_AND_RUN=1
exec "$APP/paw-overlay.AppImage" "\$@"
WRAP
chmod +x "$BIN"
# The icon is inside the AppImage.
unpack=$(mktemp -d)
(cd "$unpack" && "$APP/paw-overlay.AppImage" --appimage-extract 'usr/share/icons/hicolor/128x128/apps/*' >/dev/null 2>&1) || true
find "$unpack" -name '*.png' -exec install -Dm644 {} "$ICON" \; -quit
rm -rf "$unpack"
cat > "$DESKTOP" <<ENTRY
[Desktop Entry]
Type=Application
Name=Paw Overlay
Comment=My dog types along with me
Exec=$BIN
Icon=$ICON
Categories=Amusement;
Actions=private;stop;

[Desktop Action private]
Name=Private mode on/off
Exec=$BIN --private

[Desktop Action stop]
Name=Stop
Exec=$BIN --stop
ENTRY
update-desktop-database "$(dirname "$DESKTOP")" 2>/dev/null || true
echo "Installed. Open Paw Overlay from your app menu; its window has the Stop button."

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
