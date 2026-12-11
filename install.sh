#!/bin/sh
# Installer for Lento, a simple and fast music player for Linux and macOS.
# Installs the Flatpak on Linux and the unsigned app on macOS. With --build, builds from source instead.
# Source: https://github.com/HydroshieldMKII/Lento/blob/main/install.sh
set -eu

REPO=https://github.com/HydroshieldMKII/Lento
CACHE=${XDG_CACHE_HOME:-$HOME/.cache}/lento-install
missing=''

need() {
  command -v "$1" >/dev/null 2>&1 || missing="$missing $2"
}

install_missing() {
  [ -n "$missing" ] || return 0
  echo "Missing packages:$missing"
  cmd=''

  for pm in "$@"; do
    command -v "$pm" >/dev/null 2>&1 || continue

    case $pm in
      brew) cmd="brew install$missing" ;;
      pacman) cmd="sudo pacman -S --needed$missing" ;;
      apt-get) cmd="sudo apt-get update && sudo apt-get install -y$missing" ;;
      *) cmd="sudo $pm install -y$missing" ;;
    esac

    break
  done

  if [ -z "$cmd" ]; then
    echo "No supported package manager found ($*). Install them, then run this script again."
    exit 1
  fi

  printf 'Run "%s" now? [y/N] ' "$cmd"
  { read -r answer </dev/tty; } 2>/dev/null || answer=n

  case $answer in
    y | Y) sh -c "$cmd" ;;
    *)
      echo "Run it yourself, then run this script again."
      exit 1
      ;;
  esac
}

at_least() {
  awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, "."); split(b, y, "."); for (i = 1; i <= 3; i++) if (x[i] + 0 != y[i] + 0) exit x[i] + 0 < y[i] + 0; exit 0 }'
}

check_versions() {
  rust=$(cargo --version | cut -d' ' -f2)
  node=$(node --version | sed 's/^v//')

  if ! at_least "$rust" 1.95; then
    echo "Rust $rust is too old: Lento needs 1.95 or newer. Install it with rustup (https://rustup.rs), then run this script again."
    exit 1
  fi

  if ! at_least "$node" 22.12 && ! { [ "${node%%.*}" = 20 ] && at_least "$node" 20.19; }; then
    echo "Node $node is not supported: Lento needs 20.19 or a later 20.x, or 22.12 or newer. Install it from https://nodejs.org, then run this script again."
    exit 1
  fi
}

fetch_source() {
  if [ -d "$CACHE/src/.git" ]; then
    git -C "$CACHE/src" pull --ff-only
  else
    git clone --depth 1 "$REPO" "$CACHE/src"
  fi

  cd "$CACHE/src"
}

lib() {
  pkg-config --exists "$1" 2>/dev/null || missing="$missing $2"
}

fetch() {
  if ! curl -fL --proto '=https' -o "$CACHE/$1" "$REPO/releases/latest/download/$1"; then
    echo "$1 is missing from the latest release. Run this script again with --build to build from source."
    exit 1
  fi
}

linux() {
  if [ "$mode" = source ]; then
    pm=''

    for p in dnf apt-get pacman zypper; do
      if command -v "$p" >/dev/null 2>&1; then
        pm=$p
        break
      fi
    done

    case $pm in
      apt-get) set -- git cargo npm build-essential pkg-config libwebkit2gtk-4.1-dev libasound2-dev ;;
      pacman) set -- git rust npm base-devel pkgconf webkit2gtk-4.1 alsa-lib ;;
      zypper) set -- git cargo npm gcc pkgconf-pkg-config webkit2gtk3-devel alsa-devel ;;
      *) set -- git cargo nodejs-npm gcc pkgconf-pkg-config webkit2gtk4.1-devel alsa-lib-devel ;;
    esac

    need git "$1"
    need cargo "$2"
    need npm "$3"
    need cc "$4"
    need pkg-config "$5"
    lib webkit2gtk-4.1 "$6"
    lib alsa "$7"
    install_missing dnf apt-get pacman zypper
    check_versions
    fetch_source
    npm ci
    npm run tauri build -- --no-bundle
    data=${XDG_DATA_HOME:-$HOME/.local/share}
    install -Dm755 src-tauri/target/release/lento "$HOME/.local/bin/lento"
    mkdir -p "$data/applications"
    sed "s|^Exec=lento|Exec=$HOME/.local/bin/lento|" flatpak/io.github.hydroshieldmkii.Lento.desktop > "$data/applications/io.github.hydroshieldmkii.Lento.desktop"
    chmod 644 "$data/applications/io.github.hydroshieldmkii.Lento.desktop"
    install -Dm644 src-tauri/icons/icon.png "$data/icons/hicolor/512x512/apps/io.github.hydroshieldmkii.Lento.png"
    echo "Installed $HOME/.local/bin/lento. Start Lento from your applications, or run: lento"

    case ":$PATH:" in
      *":$HOME/.local/bin:"*) ;;
      *) echo "Add $HOME/.local/bin to your PATH to run lento from a terminal." ;;
    esac

    return
  fi

  if [ "$(uname -m)" != x86_64 ]; then
    echo "The prebuilt Flatpak is for x86_64 only. Run this script again with --build to build from source."
    exit 1
  fi

  need flatpak flatpak
  need curl curl
  install_missing dnf apt-get pacman zypper
  fetch Lento.flatpak
  flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo

  if flatpak install --user -y --noninteractive "$CACHE/Lento.flatpak"; then
    echo "Installed. Start Lento from your applications, or run: flatpak run io.github.hydroshieldmkii.Lento"
  elif LC_ALL=C flatpak install --user -y --noninteractive "$CACHE/Lento.flatpak" 2>&1 | grep -q 'already installed'; then
    echo "Lento is already up to date."
  else
    exit 1
  fi

  data=${XDG_DATA_HOME:-$HOME/.local/share}
  launcher=$data/applications/io.github.hydroshieldmkii.Lento.desktop

  if grep -qs "^Exec=$HOME/.local/bin/lento" "$launcher"; then
    rm -f "$launcher" "$data/icons/hicolor/512x512/apps/io.github.hydroshieldmkii.Lento.png"
    echo "Removed the menu entry of the build from source, so the menu opens the Flatpak. $HOME/.local/bin/lento is still there."
  fi
}

macos() {
  dest=/Applications
  [ -w "$dest" ] || dest="$HOME/Applications"
  mkdir -p "$dest"

  if [ "$mode" = prebuilt ]; then
    need curl curl
    install_missing brew
    mkdir -p "$CACHE/mnt"

    fetch Lento-unsigned.dmg
    hdiutil detach -quiet "$CACHE/mnt" 2>/dev/null || true
    hdiutil attach -nobrowse -quiet -mountpoint "$CACHE/mnt" "$CACHE/Lento-unsigned.dmg"
    rm -rf "$dest/Lento.app"
    cp -R "$CACHE/mnt/Lento.app" "$dest/"
    hdiutil detach -quiet "$CACHE/mnt"
    echo "Installed $dest/Lento.app"
    return
  fi

  if ! xcode-select -p >/dev/null 2>&1; then
    echo 'Missing: the Xcode command line tools. Run "xcode-select --install", then run this script again.'
    exit 1
  fi

  need cargo rust
  need npm node
  install_missing brew
  check_versions
  fetch_source
  npm ci
  npm run tauri build -- --bundles app
  rm -rf "$dest/Lento.app"
  cp -R src-tauri/target/release/bundle/macos/Lento.app "$dest/"
  echo "Installed $dest/Lento.app"
}

if [ "$(id -u)" = 0 ]; then
  echo "Run this script as your own user, not as root."
  exit 1
fi

mkdir -p "$CACHE"

case ${1:-} in
  '') mode=prebuilt ;;
  --build) mode=source ;;
  *)
    echo "Usage: install.sh [--build]"
    exit 1
    ;;
esac

case $(uname -s) in
  Linux) linux ;;
  Darwin) macos ;;
  *)
    echo "Lento supports Linux and macOS only."
    exit 1
    ;;
esac
