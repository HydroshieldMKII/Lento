# Lento

Desktop Plex music player: React 19 + TypeScript UI in `src/`, Tauri 2 + Rust backend in `src-tauri/`. The audio engine (`src-tauri/src/player/`) plays files bit-perfect when the device allows it and converts the rate itself only when the device refuses it.

## Checks

Run both before committing. CI runs the Rust tests as `cargo llvm-cov --fail-under-lines 80 -- --include-ignored --skip plays_over_http_on_the_device`, so it also fails below 80% line coverage.

```
npm run format:check && npm run lint && npm run check && npm run dup && npm run coverage && npm run build
cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
```

`npm run format` and `cargo fmt` fix formatting. `npm run tauri dev` runs the app.

## Conventions

- No code comments.
- A behavior change or bug fix comes with a test that fails without it.
- Commit messages are one plain sentence saying what changes for the user. No AI attribution lines (no Co-Authored-By, no session links).
- Never commit personal data: no real names, emails, server addresses, tokens or home paths. Use placeholders like `http://10.0.0.2:32400` in tests.
