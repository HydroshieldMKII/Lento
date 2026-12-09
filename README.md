# Lento

[![Release](https://img.shields.io/github/v/release/HydroshieldMKII/Lento)](https://github.com/HydroshieldMKII/Lento/releases/latest)
[![Frontend](https://img.shields.io/github/actions/workflow/status/HydroshieldMKII/Lento/frontend.yml?branch=main&label=frontend)](https://github.com/HydroshieldMKII/Lento/actions/workflows/frontend.yml)
[![Backend](https://img.shields.io/github/actions/workflow/status/HydroshieldMKII/Lento/backend.yml?branch=main&label=backend)](https://github.com/HydroshieldMKII/Lento/actions/workflows/backend.yml)
[![License](https://img.shields.io/github/license/HydroshieldMKII/Lento)](LICENSE)

A minimal, bit-perfect desktop player for your Plex music library.

Browse your playlists, artists and albums, search the whole library, and queue up what plays next.

![Albums](docs/screenshots/albums.png)

![A playlist](docs/screenshots/playlist.png)

![Now playing, with lyrics](docs/screenshots/now-playing.png)

## Install

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/HydroshieldMKII/Lento/main/install.sh | sh
```

The script asks how to install: the Flatpak or a build from source on Linux, the app or a build from source on macOS. It offers to install the tools the chosen way needs.

Or download from [Releases](https://github.com/HydroshieldMKII/Lento/releases):

- Linux: `lento.flatpak`, then `flatpak install --user lento.flatpak`.
- macOS: `Lento.dmg`. The app is not signed, so the first time open it with right-click → Open.

## Keyboard

| Key | Action |
|---|---|
| Space | Play / pause |
| ← / → | Back / forward 10 s |
| Ctrl+← / Ctrl+→ (⌘ on macOS) | Previous / next track |
| Ctrl+↑ / Ctrl+↓ (⌘ on macOS) | Volume up / down |
| M | Mute |
| / | Open search |
| Menu key or right click | Track and playlist options |
| Esc | Close Now playing, the queue or a menu |
