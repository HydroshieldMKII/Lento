<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, setContext, tick } from 'svelte';
  import { clearArt } from './lib/art';
  import { COPY, LABELS, hostOf, loadPlaylist, loaders, scrobble, urlOf, type Cfg, type Loaded, type Playlist, type Status, type Track, type View } from './lib/plex';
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
  let queue = $state<Track[]>([]);
  let current = $state<number | null>(null);
  let status = $state<Status>({ index: null, position: 0, rate: 0, paused: false, error: null });
  let settingsOpen = $state(false);
  let headingEl: HTMLHeadingElement;

  let renderSeq = 0; // a render whose number is no longer the latest drops its result
  let scrobbled = false;
  // A play or seek the engine has not reported yet: statuses until then describe the old track.
  let pending: { index: number; at: number } | null = null;

  setContext('cfg', () => cfg);
  const track = $derived(current == null ? null : (queue[current] ?? null));

  async function render(v: View, l: Loader = loaders[v], title = LABELS[v]) {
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

  async function play(list: Track[], index: number) {
    if (!cfg) return;
    queue = list;
    current = index;
    scrobbled = false;
    status.position = 0;
    pending = { index, at: 0 };
    await invoke('play', { urls: list.map((t) => urlOf(cfg!, t)), index, at: 0 });
    setPaused(false);
  }

  function seek(at: number) {
    if (!cfg || current == null) return;
    status.position = at; // show the new spot now, not after the next poll
    pending = { index: current, at };
    invoke('play', { urls: queue.map((t) => urlOf(cfg!, t)), index: current, at });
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
    pending = null;
    if (s.index !== current) {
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
    clearArt();
    settingsOpen = false;
    render('playlists');
  }

  function onkeydown(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement).tagName;
    if (e.code !== 'Space' || e.repeat || settingsOpen || ['INPUT', 'BUTTON', 'TEXTAREA'].includes(tag) || !track) return;
    e.preventDefault();
    setPaused(!status.paused);
  }

  $effect(() => {
    document.body.classList.toggle('paused', status.paused || current == null);
  });

  onMount(() => {
    // focused first so closing the first-run dialog returns focus to the heading
    headingEl.focus();
    if (!cfg) settingsOpen = true;
    render('playlists');
    const id = setInterval(() => poll().catch(() => {}), 500);
    return () => clearInterval(id);
  });

  const openSettings = () => (settingsOpen = true);
  const items = $derived(result?.items ?? []);
</script>

<svelte:window {onkeydown} />

<Sidebar {view} host={cfg ? hostOf(cfg.url) : 'Not set'} onnav={(v) => render(v)} onserver={openSettings} />

<main>
  <header>
    <button id="back" hidden={loader === loaders[view]} onclick={() => render('playlists')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>Playlists
    </button>
    <h1 id="heading" tabindex="-1" bind:this={headingEl}>{heading}</h1>
    <p id="summary">{result?.summary ?? ''}</p>
  </header>
  <div id="content" aria-busy={loading}>
    {#if !cfg}
      <StateView line={COPY.connect[0]} detail={COPY.connect[1]} actions={[{ label: 'Server settings', kind: 'filled', run: openSettings }]} />
    {:else if loading}
      <Skeleton cards={loader === loaders.playlists} />
    {:else if error}
      <StateView line={COPY.error[0]} detail={error} actions={[
        { label: 'Retry', kind: 'filled', run: () => render(view, loader, heading) },
        { label: 'Server settings', kind: 'outline', run: openSettings },
      ]} />
    {:else if result && !items.length}
      <StateView line={COPY[result.empty][0]} detail={COPY[result.empty][1]} />
    {:else if result?.kind === 'grid'}
      <PlaylistGrid playlists={result.items} onopen={(p: Playlist) => render('playlists', (c) => loadPlaylist(c, p), p.title)} />
    {:else if result?.kind === 'tracks'}
      {@const list = result.items}
      <TrackList tracks={list} currentKey={track?.ratingKey ?? null} currentIndex={current} onplay={(i) => play(list, i)} />
    {/if}
  </div>
</main>

<PlayerBar
  {track}
  {status}
  error={status.error}
  onpause={setPaused}
  onprev={() => (status.position > 3 || current === 0 ? seek(0) : play(queue, current! - 1))}
  onnext={() => current != null && current + 1 < queue.length && play(queue, current + 1)}
  onseek={seek}
/>

<Settings open={settingsOpen} {cfg} onsave={save} onclose={() => (settingsOpen = false)} />
