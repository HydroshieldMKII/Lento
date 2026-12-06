# Tonearm

A minimal desktop player for a Plex music library: playlists, recently added, history. Nothing else.

It plays the original file (never a Plex transcode), decodes it in-process and opens the audio
device at the file's own sample rate and channel count. Nothing in the app resamples, dithers or
mixes; volume at 100% leaves the samples untouched. Gapless between tracks of the same format.

## Run

Needs Rust and Node. On Fedora, first `sudo dnf install webkit2gtk4.1-devel alsa-lib-devel dbus-devel`
(macOS: Xcode command line tools).

```sh
npm ci
npm run tauri dev
```

On first launch, enter your server URL (`http://<server-ip>:32400`) and your Plex token: in Plex Web,
open any item, ⋯ → Get Info → View XML, and copy `X-Plex-Token` from the address bar.

## Package

- macOS `.app` / `.dmg`: `npm run tauri build`.
- Flatpak: `flatpak-builder --user --install --force-clean build-dir flatpak/io.github.hydroshieldmkii.Tonearm.yml`
  (needs `org.gnome.Sdk//51` and `org.freedesktop.Sdk.Extension.rust-stable//26.08` and `org.freedesktop.Sdk.Extension.node26//26.08`).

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

`npm test` and `npm run check` for the UI; `cargo test` in `src-tauri` for the engine (add
`-- --include-ignored` to also play silence through the real device).
