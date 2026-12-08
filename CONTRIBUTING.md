# Contributing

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
