# Contributing

Needs Rust 1.95 or newer and Node 20.19+ (20.x) or 22.12+. On Linux, also the development files of WebKitGTK 4.1 and ALSA (pkg-config:
`webkit2gtk-4.1`, `alsa`); on macOS, the Xcode command line tools.

```sh
npm ci
npm run tauri dev      # run with live reload
npm run tauri build    # build a release
```

Build and install the Flatpak:

```sh
flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo
flatpak-builder --user --install --install-deps-from=flathub --force-clean build-dir flatpak/io.github.hydroshieldmkii.Lento.yml
```

Run what CI runs before opening a pull request:

```sh
npm run format:check && npm run lint && npm run check && npm run dup && npm run coverage && npm run build
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo llvm-cov --fail-under-lines 80 -- --include-ignored --skip plays_over_http_on_the_device
```

`npm run format` and `cargo fmt` fix formatting. Rust coverage needs `cargo-llvm-cov` and `llvm-tools-preview`.
