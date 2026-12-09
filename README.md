# Lento

A minimal, bit-perfect desktop player for your Plex music library. It streams the original file,
never a transcode, and opens the audio device at the file's own sample rate.

<p>
  <img src="docs/screenshots/albums.png" width="32%" alt="Albums" />
  <img src="docs/screenshots/playlist.png" width="32%" alt="A playlist" />
  <img src="docs/screenshots/now-playing.png" width="32%" alt="Now playing, with lyrics" />
</p>

## Install

Linux and macOS:

```sh
curl -fsSL https://raw.githubusercontent.com/HydroshieldMKII/Lento/main/install.sh | sh
```

Or download `lento.flatpak` from [Releases](https://github.com/HydroshieldMKII/Lento/releases) and run
`flatpak install --user lento.flatpak`.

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

[Contributing](CONTRIBUTING.md) · [MIT License](LICENSE)
