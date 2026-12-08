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

## Development

Requires Rust and Node. On Fedora: `sudo dnf install webkit2gtk4.1-devel alsa-lib-devel dbus-devel`.

```sh
npm ci
npm run tauri dev
flatpak-builder --user --install --force-clean build-dir flatpak/io.github.hydroshieldmkii.Lento.yml
```

Checks, as CI runs them (coverage must stay at 80% or more):

```sh
npm run format:check && npm run lint && npm run check && npm run coverage
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo llvm-cov --fail-under-lines 80
```

`npm run format` and `cargo fmt` fix formatting. Rust coverage needs `cargo install cargo-llvm-cov` and `rustup component add llvm-tools-preview`.
