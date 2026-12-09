# Lento

A minimal, bit-perfect desktop player for your Plex music library. It streams the original file,
never a transcode, and opens the audio device at the file's own sample rate.

![Albums](docs/screenshots/albums.png)
![A playlist](docs/screenshots/playlist.png)
![Now playing, with lyrics](docs/screenshots/now-playing.png)

## Platforms

| Platform | Status |
|---|---|
| Linux | Supported, Flatpak |
| macOS | Supported, build from source |
| Windows | Not supported |

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/HydroshieldMKII/Lento/main/install.sh | sh
```

The script runs as your own user, not as root. On Linux it installs the Flatpak from the latest release; on macOS it
builds from source and copies `Lento.app` to `/Applications`. If a package is missing, it prints the command for your
package manager (dnf, apt, pacman, zypper or Homebrew) and asks before running it.

Or by hand:

**Linux**: download `lento.flatpak` from [Releases](https://github.com/HydroshieldMKII/Lento/releases), then:

```sh
flatpak install --user lento.flatpak
```

**macOS**: needs Rust, Node and the Xcode command line tools.

```sh
npm ci && npm run tauri build && open src-tauri/target/release/bundle/dmg
```

On first launch, enter your server address (`http://<server-ip>:32400`) and your
[Plex token](https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/).

## Keyboard

| Key | Action |
|---|---|
| Space | Play / pause |
| ← / → | Back / forward 10 s |
| Ctrl+← / Ctrl+→ (⌘ on macOS) | Previous / next track |
| / | Open search |
| Menu key or right click | Track and playlist options |
| Esc | Close Now playing, the queue or a menu |
