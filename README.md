# Tonearm

A minimal desktop player for a Plex music library: playlists, recently added, history. Nothing else.

It plays the original file (never a Plex transcode), decodes it in-process and opens the audio
device at the file's own sample rate and channel count. Nothing in the app resamples, dithers or
mixes; volume at 100% leaves the samples untouched. Gapless between tracks of the same format.

## Run

Fedora:

```sh
sudo dnf install webkit2gtk4.1-devel alsa-lib-devel dbus-devel
cd src-tauri && cargo run
```

macOS (Xcode command line tools and Rust installed): `cd src-tauri && cargo run`.

On first launch, enter your server URL (`http://<server-ip>:32400`) and your Plex token: in Plex Web,
open any item, ⋯ → Get Info → View XML, and copy `X-Plex-Token` from the address bar.

## Package

- macOS `.app` / `.dmg`: `cargo install tauri-cli --version '^2'`, then `cargo tauri build` in `src-tauri`.
- Flatpak: `flatpak-builder --user --install --force-clean build-dir flatpak/io.github.hydroshieldmkii.Tonearm.yml`
  (needs `org.gnome.Sdk//51` and `org.freedesktop.Sdk.Extension.rust-stable`).

## Bit-perfect on Linux

PipeWire on Fedora runs everything at 48 kHz by default and resamples the rest. Let it follow the track:

```sh
mkdir -p ~/.config/pipewire/pipewire.conf.d
printf 'context.properties = {\n  default.clock.allowed-rates = [ 44100 48000 88200 96000 176400 192000 ]\n}\n' \
  > ~/.config/pipewire/pipewire.conf.d/10-rates.conf
systemctl --user restart pipewire
```

The rate switches only when nothing else is playing at another rate. Keep the system volume at 100%.
On macOS the app sets the DAC's sample rate itself.

## Test

`cargo test` (add `-- --include-ignored` to also play silence through the real device).
