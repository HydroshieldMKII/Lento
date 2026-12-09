#!/bin/sh
# Installer for Lento, a simple and fast music player for Linux and macOS.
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
    y | Y) $cmd ;;
    *)
      echo "Run it yourself, then run this script again."
      exit 1
      ;;
  esac
}

linux() {
  need flatpak flatpak
  need curl curl
  install_missing dnf apt-get pacman zypper
  curl -fL --proto '=https' -o "$CACHE/lento.flatpak" "$REPO/releases/latest/download/lento.flatpak"
  flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo

  if flatpak install --user -y "$CACHE/lento.flatpak"; then
    echo "Installed. Start Lento from your applications, or run: flatpak run io.github.hydroshieldmkii.Lento"
  elif LC_ALL=C flatpak install --user -y "$CACHE/lento.flatpak" 2>&1 | grep -q 'already installed'; then
    echo "Lento is already up to date."
  else
    exit 1
  fi
}

macos() {
  if ! xcode-select -p >/dev/null 2>&1; then
    echo 'Missing: the Xcode command line tools. Run "xcode-select --install", then run this script again.'
    exit 1
  fi

  need cargo rust
  need npm node
  install_missing brew

  if [ -d "$CACHE/src/.git" ]; then
    git -C "$CACHE/src" pull --ff-only
  else
    git clone --depth 1 "$REPO" "$CACHE/src"
  fi

  cd "$CACHE/src"
  npm ci
  npm run tauri build -- --bundles app
  dest=/Applications
  [ -w "$dest" ] || dest="$HOME/Applications"
  mkdir -p "$dest"
  cp -R src-tauri/target/release/bundle/macos/Lento.app "$dest/"
  echo "Installed $dest/Lento.app"
}

if [ "$(id -u)" = 0 ]; then
  echo "Run this script as your own user, not as root."
  exit 1
fi

mkdir -p "$CACHE"

case $(uname -s) in
  Linux) linux ;;
  Darwin) macos ;;
  *)
    echo "Lento supports Linux and macOS only."
    exit 1
    ;;
esac
