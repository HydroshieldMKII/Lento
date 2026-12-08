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

**Linux**: download `lento.flatpak` from [Releases](https://github.com/HydroshieldMKII/lento/releases), then:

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

## Bit-perfect on Linux

PipeWire resamples everything to 48 kHz by default. To let it follow each track:

```sh
mkdir -p ~/.config/pipewire/pipewire.conf.d
printf 'context.properties = {\n  default.clock.allowed-rates = [ 44100 48000 88200 96000 176400 192000 ]\n}\n' \
  > ~/.config/pipewire/pipewire.conf.d/10-rates.conf
systemctl --user restart pipewire
```

Keep the system volume at 100%. On macOS, Lento sets the DAC's sample rate itself.

## Development

Requires Rust and Node. On Fedora: `sudo dnf install webkit2gtk4.1-devel alsa-lib-devel dbus-devel`.

```sh
npm ci
npm run tauri dev
npm test && npm run check
cargo test --manifest-path src-tauri/Cargo.toml
flatpak-builder --user --install --force-clean build-dir flatpak/io.github.hydroshieldmkii.Lento.yml
```
