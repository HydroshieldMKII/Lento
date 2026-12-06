<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { getCurrentWindow } from '@tauri-apps/api/window';
  import { onMount, setContext, tick } from 'svelte';
  import { COPY, LABELS, artUrlFor, trackArt, loadPlaylist, loaders, playOrder, scrobble, urlOf, type Cfg, type Loaded, type Playlist, type Repeat, type Status, type Track, type View } from './lib/plex';
  import NowPlaying from './lib/NowPlaying.svelte';
  import PlayerBar from './lib/PlayerBar.svelte';
  import PlaylistGrid from './lib/PlaylistGrid.svelte';
  import Settings from './lib/Settings.svelte';
  import Sidebar from './lib/Sidebar.svelte';
  import Skeleton from './lib/Skeleton.svelte';
  import StateView from './lib/StateView.svelte';
  import TrackList from './lib/TrackList.svelte';

  type Loader = (cfg: Cfg) => Promise<Loaded>;

  // shortcut: the token sits in webview storage; move it to the OS keychain if the machine is shared
  let cfg = $state<Cfg | null>(JSON.parse(localStorage.getItem('cfg') ?? 'null'));
  let view = $state<View>('playlists');
  let loader = $state<Loader>(loaders.playlists);
  let heading = $state('');
  let result = $state<Loaded | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(false);
  let page = $state<'library' | 'settings'>('library');
  let source = $state.raw<Track[]>([]); // the list playback started from, in its own order
  let order = $state.raw<number[]>([]); // indices into source, in play order
  let current = $state<number | null>(null); // position in order: the engine's index
  let status = $state<Status>({ index: null, position: 0, rate: 0, paused: false, error: null });
  let shuffle = $state(localStorage.getItem('shuffle') === '1');
  const savedRepeat = localStorage.getItem('repeat');
  let repeat = $state<Repeat>(savedRepeat === 'all' || savedRepeat === 'one' ? savedRepeat : 'off');
  let nowOpen = $state(false);
  let headingEl: HTMLHeadingElement;

  let renderSeq = 0; // a render whose number is no longer the latest drops its result
  let scrobbled = false;
  // A play or seek the engine has not reported yet: statuses until then describe the old track.
  let pending: { index: number; at: number } | null = null;
  let stopped = 0; // polls in a row that found nothing playing

  setContext('cfg', () => cfg);
  const queue = $derived(order.map((i) => source[i]));
  const track = $derived(current == null ? null : (queue[current] ?? null));
  const urls = () => queue.map((t) => urlOf(cfg!, t));

  async function render(v: View, l: Loader = loaders[v], title = LABELS[v]) {
    page = 'library';
    view = v;
    loader = l;
    heading = title;
    result = null;
    error = null;
    loading = !!cfg;
    const seq = ++renderSeq;
    if (!cfg) return;
    try {
      const r = await l(cfg);
      if (seq !== renderSeq) return;
      result = r;
      heading = r.title;
    } catch (e) {
      if (seq !== renderSeq) return;
      error = String(e);
    }
    loading = false;
    await tick();
    headingEl.focus();
  }

  /** Plays position `pos` of the queue from `at` seconds. */
  async function start(pos: number, at = 0) {
    if (!cfg) return;
    if (pos !== current) scrobbled = false;
    current = pos;
    status.position = at; // show the new spot now, not after the next poll
    pending = { index: pos, at };
    await invoke('play', { urls: urls(), index: pos, at });
  }

  async function play(list: Track[], index: number, shuffled: boolean) {
    if (!cfg) return;
    shuffle = shuffled;
    source = list;
    order = playOrder(list.length, index, shuffled);
    current = null;
    await start(shuffled ? 0 : index);
    setPaused(false);
  }

  const seek = (at: number) => current != null && start(current, at);
  const prev = () => current != null && (status.position > 3 || current === 0 ? seek(0) : start(current - 1));
  const next = () => current != null && (current + 1 < queue.length ? start(current + 1) : repeat === 'all' && start(0));

  /** A new play order around the playing track, which goes on without a break. */
  function setShuffle(on: boolean) {
    shuffle = on;
    if (!cfg || current == null) return;
    const playing = order[current];
    order = playOrder(source.length, playing, on);
    current = on ? 0 : playing;
    pending = { index: current, at: status.position };
    invoke('queue', { urls: urls(), index: current, at: status.position });
  }

  async function playCard(p: Playlist) {
    if (!cfg) return;
    try {
      const r = await loadPlaylist(cfg, p);
      if (r.kind === 'tracks' && r.items.length) return play(r.items, 0, false);
    } catch {}
    // empty or failed: the playlist's own view says so, with Retry
    render('playlists', (c) => loadPlaylist(c, p), p.title);
  }

  function setPaused(p: boolean) {
    status.paused = p;
    invoke('pause', { paused: p });
  }

  async function poll() {
    const s = await invoke<Status>('status');
    if (pending && !s.error) {
      // still downloading (index null) or an old status: keep showing what was asked for
      if (s.index !== pending.index || Math.abs(s.position - pending.at) > 5) return;
    }
    // A gapless change of format clears the engine's marks while the device reopens: a second of empty polls is not the end.
    if (s.index == null && current != null && !s.error && ++stopped < 3) return;
    stopped = 0;
    const replay = !pending && s.index === current && s.position + 5 < status.position; // repeat one
    pending = null;
    if (s.index !== current || replay) {
      current = s.index;
      scrobbled = false;
    }
    status = s;
    const t = track;
    if (cfg && t && t.duration && !scrobbled && s.position > (t.duration / 1000) * 0.9) {
      scrobbled = true;
      scrobble(cfg, t).catch(() => {});
    }
  }

  function save(c: Cfg) {
    cfg = c;
    localStorage.setItem('cfg', JSON.stringify(c));
    render('playlists');
  }

  async function showPage(p: typeof page) {
    page = p;
    await tick();
    headingEl.focus();
  }

  let wasFullscreen = false;
  async function openNow() {
    nowOpen = true;
    wasFullscreen = await getCurrentWindow().isFullscreen().catch(() => false);
    getCurrentWindow().setFullscreen(true).catch(() => {});
  }

  async function closeNow() {
    nowOpen = false;
    if (!wasFullscreen) getCurrentWindow().setFullscreen(false).catch(() => {});
    await tick();
    document.getElementById('np-open')?.focus();
  }

  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Escape' && nowOpen) return closeNow();
    const tag = (e.target as HTMLElement).tagName;
    if (e.code !== 'Space' || e.repeat || ['INPUT', 'BUTTON', 'TEXTAREA'].includes(tag) || !track) return;
    e.preventDefault();
    setPaused(!status.paused);
  }

  $effect(() => {
    document.body.classList.toggle('paused', status.paused || current == null);
  });
  $effect(() => {
    document.body.classList.toggle('now-playing', nowOpen);
  });
  $effect(() => {
    if (nowOpen && !track) closeNow();
  });
  $effect(() => {
    localStorage.setItem('shuffle', shuffle ? '1' : '0');
  });
  $effect(() => {
    if (cfg) invoke('set_server', { url: cfg.url, token: cfg.token });
  });

  // The OS media center (MPRIS / Now Playing): the track, and its state when that changes or jumps.
  $effect(() => {
    if (!track || !cfg) return;
    const path = trackArt(track);
    invoke('media_track', {
      title: track.title ?? '',
      artist: track.grandparentTitle ?? '',
      album: track.parentTitle ?? '',
      duration: track.duration ? track.duration / 1000 : null,
      art: path ? artUrlFor(cfg, path, 328) : null,
      token: cfg.token,
    }).catch(() => {});
  });
  // souvlaki answers Position with the last value sent, so while playing it is refreshed each second
  let told = { state: '', key: '', t: 0 };
  $effect(() => {
    const state = !track ? 'stopped' : status.paused ? 'paused' : 'playing';
    const key = track?.ratingKey ?? '';
    if (state === told.state && key === told.key && (state !== 'playing' || Date.now() - told.t < 1000)) return;
    told = { state, key, t: Date.now() };
    invoke('media_state', { state, position: status.position }).catch(() => {});
  });
  $effect(() => {
    localStorage.setItem('repeat', repeat);
    invoke('repeat', { mode: repeat });
  });

  onMount(() => {
    // focused first so closing the first-run dialog returns focus to the heading
    headingEl.focus();
    render('playlists');
    if (!cfg) showPage('settings');
    const id = setInterval(() => poll().catch(() => {}), 500);
    const unlisten = listen<[string, number]>('media', ({ payload: [action, secs] }) => {
      if (action === 'play' || action === 'pause') setPaused(action === 'pause');
      else if (action === 'toggle') track && setPaused(!status.paused);
      else if (action === 'next') next();
      else if (action === 'previous') prev();
      else if (action === 'seek') seek(secs);
      else if (action === 'skip') {
        const to = status.position + secs;
        if (track?.duration && to >= track.duration / 1000) next(); // past the end: as if the track ended
        else seek(Math.max(0, to));
      }
    });
    return () => {
      clearInterval(id);
      unlisten.then((f) => f());
    };
  });

  const openSettings = () => showPage('settings');
  const items = $derived(result?.items ?? []);
</script>

<svelte:window {onkeydown} />

<Sidebar {view} settings={page === 'settings'} inert={nowOpen} onnav={(v) => render(v)} onsettings={openSettings} />

<main inert={nowOpen}>
  <header>
    <button id="back" hidden={page === 'settings' || loader === loaders[view]} onclick={() => render('playlists')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>Playlists
    </button>
    <h1 id="heading" tabindex="-1" bind:this={headingEl}>{page === 'settings' ? 'Settings' : heading}</h1>
    <p id="summary" hidden={page === 'settings'}>{result?.summary ?? ''}</p>
    {#if page === 'library' && result?.kind === 'tracks' && items.length && loader !== loaders[view]}
      {@const list = result.items}
      <div class="header-actions">
        <button class="btn filled" id="play-all" onclick={() => play(list, 0, false)}>
          <svg class="solid" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.3v13.4a1 1 0 0 0 1.5.86l11-6.7a1 1 0 0 0 0-1.72l-11-6.7A1 1 0 0 0 8 5.3z" /></svg>Play
        </button>
        <button class="btn outline" id="shuffle-all" onclick={() => play(list, Math.floor(Math.random() * list.length), true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></svg>Shuffle
        </button>
      </div>
    {/if}
  </header>
  <div id="content" aria-busy={page === 'library' && loading}>
    {#if page === 'settings'}
      <Settings {cfg} onsave={save} oncancel={cfg ? () => showPage('library') : null} />
    {:else if !cfg}
      <StateView line={COPY.connect[0]} detail={COPY.connect[1]} actions={[{ label: 'Open settings', kind: 'filled', run: openSettings }]} />
    {:else if loading}
      <Skeleton cards={loader === loaders.playlists} />
    {:else if error}
      <StateView line={COPY.error[0]} detail={error} actions={[
        { label: 'Retry', kind: 'filled', run: () => render(view, loader, heading) },
        { label: 'Open settings', kind: 'outline', run: openSettings },
      ]} />
    {:else if result && !items.length}
      <StateView line={COPY[result.empty][0]} detail={COPY[result.empty][1]} />
    {:else if result?.kind === 'grid'}
      <PlaylistGrid playlists={result.items} onopen={(p: Playlist) => render('playlists', (c) => loadPlaylist(c, p), p.title)} onplay={playCard} />
    {:else if result?.kind === 'tracks'}
      {@const list = result.items}
      <TrackList
        tracks={list}
        currentKey={track?.ratingKey ?? null}
        currentIndex={list === source && current != null ? order[current] : null}
        onplay={(i) => play(list, i, shuffle)}
      />
    {/if}
  </div>
</main>

{#if nowOpen && track && current != null}
  <NowPlaying {track} {queue} {current} onjump={(i) => start(i).then(() => setPaused(false))} onclose={closeNow} />
{/if}

<PlayerBar
  {track}
  {status}
  {shuffle}
  {repeat}
  error={status.error}
  onpause={setPaused}
  onprev={prev}
  onnext={next}
  onseek={seek}
  onshuffle={setShuffle}
  onrepeat={(r) => (repeat = r)}
  onnow={openNow}
/>
