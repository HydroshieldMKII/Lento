# Lento

A minimal, bit-perfect desktop player for your Plex music library. It streams the original file,
never a transcode, and opens the audio device at the file's own sample rate.

![Albums](docs/screenshots/albums.png)
![A playlist](docs/screenshots/playlist.png)
![Now playing, with lyrics](docs/screenshots/now-playing.png)

Screenshots show music from the Internet Archive netlabels collection, released under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) (artwork as published on each release page): [Aquatone – Mental Images](https://archive.org/details/aquatone-mental-images), [Aquatone – Synthetic Clouds](https://archive.org/details/aquatone-synthetic-clouds), [Brazilian Dub System – Janeiro EP](https://archive.org/details/tranz011BrazilianDubSystem-JaneiroEp), [Caue Miranda – Metamorfose Computador EP](https://archive.org/details/tranz023Holocaos-MetamorfoseComputadorEp_140), [Derek Nigell – Distant Ocean](https://archive.org/details/derek-nigell-distant-ocean), [Finger Lake – Finger Lake](https://archive.org/details/brennanworldwidejacques), [Holocaos – Esc Yourself This Is Computer Weirdness EP](https://archive.org/details/tranz015Holocaos-EscYourselfThisIsComputerWeirdnessEp_828), [Marcus Denight – Legends of the Imminent Winter](https://archive.org/details/marcus-denight-legends-of-imminent), [Meho – Hibernation](https://archive.org/details/Meho-Hibernationcz017), [Meho – Siberia](https://archive.org/details/Meho-Siberiacz019), [Meho – Where I Live](https://archive.org/details/Meho-WhereILivecz038), [Mescaline Sessions – MDZhB](https://archive.org/details/MescalineSessions-Mdzhbcz004_184), [Okkulta – Deepspacetrip](https://archive.org/details/okkulta-deepspacetrip), [Robotic Storm Cloud – Ambush on All Sides](https://archive.org/details/ambush_201608), [stroboskop – Reho Remixed](https://archive.org/details/Stroboskop033), [Tale Twist – Wry Way](https://archive.org/details/tranz060TaleTwist-WryWay), [The Ghost of an Alien – Dust. Time.. Gravity](https://archive.org/details/Dust-Time-Gravity). The lyrics are made up.

## Platforms

| Platform | Status |
|---|---|
| Linux | Supported, Flatpak |
| macOS | Supported, build from source |
| Windows | Not supported |

## Install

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
