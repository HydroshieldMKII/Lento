<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { onMount, setContext, tick } from 'svelte';
  import { COPY, LABELS, addToPlaylist, albumCard, albumRoute, api, artistCard, artistRoute, artUrlFor, createPlaylist, deletePlaylist, loadAlbum, loadAlbums, loadArtist, loadArtists, loadHistory, forgetSections, loadPlaylists, loadRecent, removeFromPlaylist, renamePlaylist, routeKey, trackArt, loadPlaylist, playlistCard, sortCards, sortTracks, tracksOf, type CardSort, type Cfg, type Loaded, type Playlist, type Route, type Sort, type Track } from './lib/plex';
  import ArtistView from './lib/ArtistView.svelte';
  import NowPlaying from './lib/NowPlaying.svelte';
  import { forgetLyrics } from './lib/Lyrics.svelte';
  import PlayerBar from './lib/PlayerBar.svelte';
  import { player } from './lib/player.svelte';
  import PlaylistDialogs, { type Ask } from './lib/PlaylistDialogs.svelte';
  import Art from './lib/Art.svelte';
  import Icon from './lib/Icon.svelte';
  import Menu, { type Item } from './lib/Menu.svelte';
  import CardGrid from './lib/CardGrid.svelte';
  import Queue from './lib/Queue.svelte';
  import SearchView from './lib/SearchView.svelte';
  import Settings from './lib/Settings.svelte';
  import Sidebar from './lib/Sidebar.svelte';
  import Skeleton from './lib/Skeleton.svelte';
  import StateView from './lib/StateView.svelte';
  import TrackList from './lib/TrackList.svelte';

  type Loader = (cfg: Cfg) => Promise<Loaded>;

  let cfg = $state<Cfg | null>(JSON.parse(localStorage.getItem('cfg') ?? 'null'));
  let route = $state.raw<Route>({ view: 'playlists' });
  let root = $state<keyof typeof LABELS>('playlists');
  type Snap = { route: Route; title: string; result: Loaded | null; sort: Sort; anchor: number };
  let trail = $state.raw<Snap[]>([]);
  let ahead = $state.raw<Snap[]>([]);
  let heading = $state('');
  let gridQuery = $state('');
  let result = $state.raw<Loaded | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(false);
  let page = $state<'library' | 'settings'>('library');
  player.cfg = () => cfg;
  player.shuffle = localStorage.getItem('shuffle') === '1';
  const savedRepeat = localStorage.getItem('repeat');
  player.repeat = savedRepeat === 'all' || savedRepeat === 'one' ? savedRepeat : 'off';
  let nowOpen = $state(false);
  let queueOpen = $state(false);
  let sort = $state<Sort>(null);
  let played = $state<Record<string, number>>(JSON.parse(localStorage.getItem('played') ?? '{}'));
  let headingEl: HTMLHeadingElement;
  let mainEl: HTMLElement;
  let scrolled = $state(false);

  let renderSeq = 0;
  setContext('cfg', () => cfg);
  setContext('menuOpen', () => !!menu);
  const pl = $derived('playlist' in route ? route.playlist : null);

  const views = { playlists: loadPlaylists, recent: loadRecent, history: loadHistory, artists: loadArtists, albums: loadAlbums };
  function loaderOf(r: Route): Loader | null {
    if ('view' in r) return views[r.view];
    if ('playlist' in r) return (c) => loadPlaylist(c, r.playlist);
    if ('artist' in r) return (c) => loadArtist(c, r.artist);
    if ('album' in r) return (c) => loadAlbum(c, r.album);
    return null;
  }
  const titleOf = (r: Route) => ('view' in r ? LABELS[r.view] : 'search' in r ? LABELS.search : 'playlist' in r ? r.playlist.title : (r.title ?? ''));
  const focusTop = () => (page === 'library' && 'search' in route ? document.getElementById('search-field') : headingEl)?.focus();

  const cache = new Map<string, Loaded>();
  const remember = (r: Route, x: Loaded) => 'view' in r && cache.set(routeKey(r), x);

  async function open(r: Route) {
    page = 'library';
    sort = null;
    gridQuery = '';
    route = r;
    heading = titleOf(r);
    result = (('view' in r && cache.get(routeKey(r))) || null);
    error = null;
    mainEl.scrollTop = 0;
    const l = loaderOf(r);
    if (result && cfg && l) {
      heading = result.title;
      loading = false;
      ++renderSeq;
      await tick();
      if (page === 'library') focusTop();
      return refresh();
    }
    loading = !!cfg && !!l;
    const seq = ++renderSeq;
    if (!cfg) return;
    if (l) {
      try {
        const x = await l(cfg);
        if (seq !== renderSeq) return;
        result = x;
        remember(r, x);
        heading = x.title;
      } catch (e) {
        if (seq !== renderSeq) return;
        error = String(e);
      }
    }
    loading = false;
    await tick();
    if (page === 'library') focusTop();
  }

  function go(r: Route) {
    closeNow();
    const settings = page === 'settings';
    if (routeKey(r) === routeKey(route)) return settings ? showPage('library') : undefined;
    ahead = [];
    trail = [...trail, snap(settings ? -1 : anchorOf())].slice(-50);
    return open(r);
  }

  const snap = (anchor = anchorOf()): Snap => ({ route, title: heading, result, sort, anchor });

  let held: number | null = null;
  function anchorOf() {
    if (held != null) return held;
    if (!mainEl.scrollTop) return 0;
    if (gridQuery.trim()) return -1;
    const r = mainEl.getBoundingClientRect();
    for (let y = r.top + 56; y < r.top + 400; y += 24) {
      const li = document.elementFromPoint(r.left + 40, y)?.closest('#content li');
      if (li?.hasAttribute('aria-posinset')) return Number(li.getAttribute('aria-posinset')) - 1;
      if (li) return [...document.querySelectorAll('#content li')].indexOf(li);
    }
    return 0;
  }

  function back() {
    const s = trail.at(-1);
    if (!s) return;
    ahead = [...ahead, snap()].slice(-50);
    trail = trail.slice(0, -1);
    return restore(s);
  }

  function forward() {
    const s = ahead.at(-1);
    if (!s) return;
    trail = [...trail, snap()].slice(-50);
    ahead = ahead.slice(0, -1);
    return restore(s);
  }

  async function restore(s: Snap) {
    gridQuery = '';
    if (!s.result || 'search' in s.route) return open(s.route);
    ++renderSeq;
    page = 'library';
    sort = s.sort;
    error = null;
    loading = false;
    route = s.route;
    heading = s.title;
    result = s.result;
    await tick();
    const ol = s.anchor > 0 && !document.querySelector('#content .grid') && document.querySelector<HTMLElement>('#content ol.tracks');
    if (ol) mainEl.scrollTop += ol.getBoundingClientRect().top - mainEl.getBoundingClientRect().top + s.anchor * 52 - 88;
    const li = !ol && s.anchor > 0 && document.querySelectorAll<HTMLElement>('#content li')[s.anchor];
    if (li) {
      const chunk = li.closest<HTMLElement>('.grid ul');
      if (chunk) chunk.style.contentVisibility = 'visible';
      li.scrollIntoView({ block: 'start' });
      if (chunk) chunk.style.contentVisibility = '';
    } else if (s.anchor <= 0) mainEl.scrollTop = 0;
    headingEl.focus({ preventScroll: true });
    if (pl || routeKey(route) === 'view:playlists') refresh();
  }

  const toArtist = (t: Track) => go({ artist: t.grandparentRatingKey!, title: t.grandparentTitle });
  const toAlbum = (t: Track) => go({ album: t.parentRatingKey!, title: t.parentTitle });

  function nav(k: keyof typeof LABELS) {
    trail = ahead = [];
    root = k;
    open(k === 'search' ? { search: '' } : { view: k });
  }

  function markPlayed(key: string) {
    played = { ...played, [key]: Date.now() };
    localStorage.setItem('played', JSON.stringify(played));
  }

  function play(list: Track[], index: number, shuffled: boolean) {
    if (pl) markPlayed(pl.ratingKey);
    return player.play(list, index, shuffled);
  }

  async function playRoute(r: Exclude<Route, { view: unknown } | { search: string }>) {
    if (!cfg) return;
    const c = cfg;
    try {
      const did = await player.playRoute(() => tracksOf(c, r));
      if (did === 'played' && 'playlist' in r) markPlayed(r.playlist.ratingKey);
      if (did !== 'empty') return;
    } catch {
      notify(`Could not play ${titleOf(r)}`, 8000);
    }
    go(r);
  }

  function enqueue(tracks: Track[], asNext: boolean) {
    const did = player.enqueue(tracks, asNext);
    if (did) notify(did);
  }
  const dequeue = (pos: number) => player.dequeue(pos) && notify('Removed from queue');
  const jump = (i: number) => player.start(i).then(() => player.setPaused(false));
  const queueMenu = (i: number, x: number, y: number) => trackMenu(player.queue[i], x, y, null, i);

  let notice = $state('');
  let noticeTimer: ReturnType<typeof setTimeout>;
  function notify(text: string, ms = 3500) {
    notice = text;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => (notice = ''), ms);
  }

  async function refresh(): Promise<void> {
    const l = loaderOf(route);
    if (!cfg || page !== 'library' || !l) return;
    if (loading) return open(route);
    const seq = ++renderSeq;
    const r = await l(cfg).catch(() => null);
    if (r && seq === renderSeq) {
      remember(route, r);
      result = r;
      heading = r.title;
    }
  }

  async function edit(what: string, run: () => Promise<unknown>, done: string) {
    if (!cfg) return false;
    try {
      await run();
      cache.delete('view:playlists');
      notify(done);
      return true;
    } catch (e) {
      notify(`Could not ${what}: ${e}`, 8000);
      return false;
    }
  }

  let menu = $state<{ x: number; y: number; items: Item[] } | null>(null);
  let ask = $state<Ask | null>(null);

  function trackMenu(t: Track, x: number, y: number, list: Playlist | null = null, pos: number | null = null) {
    plMore = false;
    const inList = list && !list.smart && t.playlistItemID != null ? list : null;
    menu = { x, y, items: [
      { label: 'Play next', run: () => enqueue([t], true) },
      { label: 'Add to queue', run: () => enqueue([t], false) },
      { label: 'Add to playlist…', run: () => askAdd([t]) },
      ...(t.grandparentRatingKey && !showing({ artist: t.grandparentRatingKey }) ? [{ label: 'Go to artist', run: () => toArtist(t) }] : []),
      ...(t.parentRatingKey && !showing({ album: t.parentRatingKey }) ? [{ label: 'Go to album', run: () => toAlbum(t) }] : []),
      ...(inList ? [{ label: 'Remove from this playlist', danger: true, run: () => removeTrack(inList, t) }] : []),
      ...(pos != null && pos !== player.current ? [{ label: 'Remove from queue', run: () => dequeue(pos) }] : []),
    ] };
  }

  const showing = (r: Route) => page === 'library' && !nowOpen && routeKey(r) === routeKey(route);

  let plMore = $state(false);
  function playlistMenu(p: Playlist, x: number, y: number) {
    plMore = false;
    menu = { x, y, items: [
      { label: 'Play', run: () => playRoute({ playlist: p }) },
      { label: 'Rename…', run: () => (ask = { kind: 'rename', p }) },
      { label: 'Delete…', danger: true, run: () => (ask = { kind: 'delete', p }) },
    ] };
  }

  async function askAdd(tracks: Track[]) {
    ask = { kind: 'add', tracks, lists: null };
    const asked = ask;
    const lists = cfg ? await loadPlaylists(cfg).then((r) => (r.items as Playlist[]).filter((p) => !p.smart)).catch(() => []) : [];
    if (ask === asked) ask = { ...ask, lists };
  }

  async function addTo(p: Playlist | null, tracks: Track[], typed: string) {
    const name = typed.trim();
    if (!p && !name) return;
    ask = null;
    const ok = p
      ? await edit('add to the playlist', () => addToPlaylist(cfg!, p, tracks), `Added to ${p.title}`)
      : await edit('create the playlist', () => createPlaylist(cfg!, name, tracks), `Created ${name}`);
    if (ok && (routeKey(route) === 'view:playlists' || (p && pl?.ratingKey === p.ratingKey))) refresh();
  }

  async function removeTrack(p: Playlist, t: Track) {
    if (await edit('remove the track', () => removeFromPlaylist(cfg!, p, t), `Removed from ${p.title}`)) refresh();
  }

  async function rename(p: Playlist, typed: string) {
    const title = typed.trim();
    ask = null;
    if (!title || title === p.title) return;
    if (!(await edit('rename the playlist', () => renamePlaylist(cfg!, p, title), `Renamed to ${title}`))) return;
    const renamed = { ...p, title };
    const renameIn = (l: Snap[]) => l.map((s) => ('playlist' in s.route && s.route.playlist.ratingKey === p.ratingKey ? { ...s, route: { playlist: renamed }, title } : s));
    trail = renameIn(trail);
    ahead = renameIn(ahead);
    if (pl?.ratingKey === p.ratingKey) {
      route = { playlist: renamed };
      heading = title;
    } else refresh();
  }

  async function remove(p: Playlist) {
    ask = null;
    if (!(await edit('delete the playlist', () => deletePlaylist(cfg!, p), `Deleted ${p.title}`))) return;
    if (pl?.ratingKey === p.ratingKey) return home();
    ahead = ahead.filter((s) => !('playlist' in s.route && s.route.playlist.ratingKey === p.ratingKey));
    refresh();
  }

  async function save(c: Cfg): Promise<string | null> {
    try {
      if (!(await api(c, '/'))?.MediaContainer) return 'that address is not a Plex server';
    } catch (e) {
      return String(e);
    }
    if (page !== 'settings') return null;
    if (c.url !== cfg?.url || c.token !== cfg?.token) player.clear();
    cfg = c;
    forgetLyrics();
    forgetSections();
    cache.clear();
    localStorage.setItem('cfg', JSON.stringify(c));
    home();
    return null;
  }

  async function showPage(p: typeof page) {
    page = p;
    await tick();
    focusTop();
  }

  function home() {
    trail = ahead = [];
    root = 'playlists';
    open({ view: 'playlists' });
  }

  $effect(() => void document.body.classList.toggle('np-open', nowOpen && !!player.track && player.current != null));
  const openNow = () => ((held = anchorOf()), (nowOpen = true));
  const closeNow = () => (nowOpen = false);

  let tabbed = false;
  let keyFocus = false;
  const onfocusin = () => ((keyFocus = tabbed), (tabbed = false));
  function onkeydown(e: KeyboardEvent) {
    if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      tabbed = true;
      document.body.classList.add('keys');
    }
    if ((e.target as Element).closest?.('dialog, .menu')) return;
    const tag = (e.target as HTMLElement).tagName;
    const typing = tag === 'TEXTAREA' || (tag === 'INPUT' && (e.target as HTMLInputElement).type !== 'range');
    if (e.key === '/' && cfg && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
      e.preventDefault();
      go({ search: '' });
      if ('search' in route) document.getElementById('search-field')?.focus();
      return;
    }
    if (e.key === 'Escape' && nowOpen) return closeNow();
    if (e.key === 'Escape' && queueOpen) return void (queueOpen = false);
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || !player.track || e.repeat) return;
    const mod = e.ctrlKey || e.metaKey;
    if (e.code === 'Space' && !(tag === 'BUTTON' && keyFocus)) player.setPaused(!player.status.paused);
    else if (e.key === 'ArrowLeft') mod ? player.prev() : player.skip(-10);
    else if (e.key === 'ArrowRight') mod ? player.next() : player.skip(10);
    else return;
    e.preventDefault();
  }

  $effect(() => {
    document.body.classList.toggle('paused', player.status.paused || player.current == null);
  });
  $effect(() => {
    if (!nowOpen) held = null;
  });
  $effect(() => {
    if (nowOpen && !player.track) closeNow();
    if (queueOpen && !player.track) queueOpen = false;
  });
  $effect(() => {
    localStorage.setItem('shuffle', player.shuffle ? '1' : '0');
  });
  $effect(() => {
    if (cfg) invoke('set_server', { url: cfg.url, token: cfg.token });
  });

  $effect(() => {
    if (!player.track || !cfg) return;
    const path = trackArt(player.track);
    invoke('media_track', {
      title: player.track.title ?? '',
      artist: player.track.grandparentTitle ?? '',
      album: player.track.parentTitle ?? '',
      duration: player.track.duration ? player.track.duration / 1000 : null,
      art: path ? artUrlFor(cfg, path, 328) : null,
      token: cfg.token,
    }).catch(() => {});
  });
  let told = { state: '', key: '', t: 0 };
  $effect(() => {
    const state = !player.track ? 'stopped' : player.status.paused ? 'paused' : 'playing';
    const key = player.track?.ratingKey ?? '';
    if (state === told.state && key === told.key && (state !== 'playing' || Date.now() - told.t < 1000)) return;
    told = { state, key, t: Date.now() };
    invoke('media_state', { state, position: player.status.position }).catch(() => {});
  });
  $effect(() => {
    localStorage.setItem('repeat', player.repeat);
    invoke('repeat', { mode: player.repeat });
  });

  onMount(() => {
    invoke('stop');
    headingEl.focus();
    open({ view: 'playlists' });
    if (!cfg) showPage('settings');
    const seen = new IntersectionObserver(([e]) => (scrolled = !e.isIntersecting), { root: mainEl, rootMargin: '-48px 0px 0px 0px' });
    seen.observe(headingEl);
    const id = setInterval(() => player.poll().catch(() => {}), 500);
    const unlisten = listen<[string, number]>('media', ({ payload: [action, secs] }) => {
      if (action === 'play' || action === 'pause') player.setPaused(action === 'pause');
      else if (action === 'toggle') player.track && player.setPaused(!player.status.paused);
      else if (action === 'next') player.next();
      else if (action === 'previous') player.prev();
      else if (action === 'seek') player.seek(secs);
      else if (action === 'skip') player.skip(secs);
    });
    return () => {
      clearInterval(id);
      seen.disconnect();
      unlisten.then((f) => f());
    };
  });

  const openSettings = () => showPage('settings');
  const items = $derived(result?.items ?? []);
  const count = $derived(page === 'library' && 'view' in route ? items.length : 0);
  type Grid = 'grid' | 'artists' | 'albums';
  const savedSort = (k: Grid, fallback: CardSort): CardSort => {
    const v = localStorage.getItem(`sort:${k}`);
    return v === 'recent' || v === 'title' || v === 'added' ? v : fallback;
  };
  let cardSort = $state<Record<Grid, CardSort>>({ grid: savedSort('grid', 'recent'), artists: savedSort('artists', 'title'), albums: savedSort('albums', 'title') });
  const setSort = (k: Grid, v: CardSort) => localStorage.setItem(`sort:${k}`, (cardSort[k] = v));
  const gridKind = $derived(result?.kind === 'grid' || result?.kind === 'artists' || result?.kind === 'albums' ? result.kind : null);
  const filterNoun = $derived(gridKind === 'grid' ? 'playlists' : (gridKind ?? ''));
  let showFormat = $state(localStorage.getItem('fmt') !== '0');
  $effect(() => localStorage.setItem('fmt', showFormat ? '1' : '0'));
  const format = $derived(showFormat && player.track && player.status.rate ? `${(player.track.Media?.[0]?.audioCodec ?? '').toUpperCase()} · ${player.status.rate / 1000} kHz` : '');
  const shown = $derived(result?.kind === 'tracks' ? sortTracks(result.items, sort) : []);
  const playAll = $derived(result?.kind === 'artist' ? result.items : shown);
  const detail = $derived(page === 'library' && !('view' in route || 'search' in route));
  const coverPath = $derived(page !== 'library' ? undefined : result?.kind === 'artist' ? result.artist.thumb : result?.kind === 'tracks' ? result.cover : pl?.composite);
  const mark = (list: Track[]) => (list === player.from && player.current != null && player.order[player.current] < list.length ? player.order[player.current] : null);
</script>

<svelte:window
  {onkeydown}
  {onfocusin}
  onpointerdown={() => document.body.classList.remove('keys')}
  onmouseup={(e) => {
    if ((e.button !== 3 && e.button !== 4) || menu || ask || page !== 'library' || !(e.button === 3 ? trail : ahead).length) return;
    e.preventDefault();
    closeNow();
    e.button === 3 ? back() : forward();
  }}
/>

<Sidebar root={'search' in route ? 'search' : root} settings={page === 'settings'} inert={nowOpen} onnav={nav} onsettings={openSettings} />

<main inert={nowOpen} bind:this={mainEl}>
  <div class="topbar" class:shown={scrolled} aria-hidden="true">{page === 'settings' ? 'Settings' : heading}</div>
  <header class:hero={!!coverPath} class:has-cover={detail} class:round={'artist' in route}>
    {#if coverPath}<div class="hero-bg" aria-hidden="true"><Art path={coverPath} px={640} fade={400} /></div>{/if}
    {#if page === 'library' && trail.length}
      {@const before = trail[trail.length - 1].title || 'Back'}
      <button id="back" aria-label="Back to {before}" onclick={back}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg><span>{before}</span>
      </button>
    {/if}
    <div class="head-main">
    {#if detail}<Art path={coverPath} px={640} />{/if}
    <div class="head-text">
    <div class="title-row">
      <h1 id="heading" tabindex="-1" bind:this={headingEl}>{page === 'settings' ? 'Settings' : heading}{count ? " " : ""}{#if count}<span class="count">({count})</span>{/if}</h1>
      {#if page === 'library' && cfg && 'search' in route}
        <input type="search" id="search-field" class="filter" aria-label="Search artists, albums and tracks" placeholder="Artists, albums, tracks" value={route.search}
          oninput={(e) => (route = { search: e.currentTarget.value })}
          onkeydown={(e) => e.key === 'Escape' && e.currentTarget.value && ((route = { search: '' }), e.stopPropagation(), e.preventDefault())} />
      {:else if page === 'library' && cfg && !loading && !error && gridKind && items.length}
        {@const k = gridKind}
        <select class="filter sort-by" aria-label="Sort {filterNoun}" value={cardSort[k]} onchange={(e) => setSort(k, e.currentTarget.value as CardSort)}>
          <option value="recent">Recently played</option>
          <option value="title">A–Z</option>
          <option value="added">Recently added</option>
        </select>
        <input type="search" class="filter" aria-label="Filter {filterNoun}" placeholder="Filter {filterNoun}" bind:value={gridQuery}
          onkeydown={(e) => e.key === 'Escape' && gridQuery && ((gridQuery = ''), e.stopPropagation(), e.preventDefault())} />
      {/if}
      {#if page === 'library' && ((pl && !loading) || playAll.length)}
        <div class="header-actions">
          {#if playAll.length}
          {@const list = playAll}
          <button class="btn filled" id="play-all" onclick={() => play(list, 0, false)}>
            <Icon name="play" />Play
          </button>
          <button class="btn outline" id="shuffle-all" onclick={() => play(list, Math.floor(Math.random() * list.length), true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></svg>Shuffle
          </button>
          {/if}
          {#if pl}
            {@const p = pl}
            <button class="icon-btn" id="pl-more" aria-label="Playlist options" title="Playlist options" aria-haspopup="menu" aria-expanded={plMore && !!menu} onclick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              playlistMenu(p, r.left, r.bottom + 4);
              plMore = true;
            }}>
              <Icon name="more" />
            </button>
          {/if}
        </div>
      {/if}
    </div>
    {#if page === 'library' && result?.kind === 'tracks' && result.albumArtist}
      {@const a = result.albumArtist}
      <p class="byline"><button class="link" onclick={() => go({ artist: a.id, title: a.title })}>{a.title}</button></p>
    {/if}
    {#if !('view' in route && ['playlists', 'artists', 'albums'].includes(route.view))}
      <p id="summary" hidden={page === 'settings'}>{result?.summary ?? ''}</p>
    {/if}
    </div>
    </div>
  </header>
  <div id="content" aria-busy={page === 'library' && loading}>
    {#if page === 'settings'}
      <Settings {cfg} {showFormat} onformat={(on) => (showFormat = on)} onsave={save} oncancel={cfg ? () => showPage('library') : null} />
    {:else if !cfg}
      <StateView line={COPY.connect[0]} detail={COPY.connect[1]} actions={[{ label: 'Open settings', kind: 'filled', run: openSettings }]} />
    {:else if 'search' in route}
      <SearchView query={route.search} onopen={go} onplay={(list, i) => play(list, i, player.shuffle)} onplaycard={playRoute} onmenu={trackMenu} onartist={toArtist} onalbum={toAlbum} currentKey={player.track?.ratingKey ?? null} />
    {:else if loading}
      <Skeleton cards={'view' in route && route.view !== 'recent' && route.view !== 'history'} />
    {:else if error}
      <StateView line={COPY.error[0]} detail={error} actions={[
        { label: 'Retry', kind: 'filled', run: () => open(route) },
        { label: 'Open settings', kind: 'outline', run: openSettings },
      ]} />
    {:else if result && !items.length}
      <StateView line={COPY[result.empty][0]} detail={COPY[result.empty][1]} />
    {:else if result?.kind === 'grid'}
      <CardGrid items={sortCards(result.items, cardSort.grid, played)} card={playlistCard} noun="playlists" query={gridQuery} onopen={(p) => go({ playlist: p })} onplay={(p) => playRoute({ playlist: p })} onmenu={playlistMenu} />
    {:else if result?.kind === 'artists'}
      <CardGrid items={sortCards(result.items, cardSort.artists)} card={artistCard} noun="artists" query={gridQuery} onopen={(a) => go(artistRoute(a))} onplay={(a) => playRoute(artistRoute(a))} />
    {:else if result?.kind === 'albums'}
      <CardGrid items={sortCards(result.items, cardSort.albums)} card={albumCard} noun="albums" query={gridQuery} onopen={(a) => go(albumRoute(a))} onplay={(a) => playRoute(albumRoute(a))} />
    {:else if result?.kind === 'artist'}
      <ArtistView {result} onplay={(list, i) => play(list, i, player.shuffle)} onopen={go} onplaycard={playRoute} onmenu={trackMenu} onartist={toArtist} onalbum={toAlbum} currentKey={player.track?.ratingKey ?? null} currentIndex={mark(result.top)} />
    {:else if result?.kind === 'tracks'}
      <TrackList
        tracks={shown}
        {sort}
        onsort={(s) => (sort = s)}
        currentKey={player.track?.ratingKey ?? null}
        currentIndex={mark(shown)}
        onmenu={(i, x, y) => trackMenu(shown[i], x, y, pl)}
        onplay={(i) => play(shown, i, player.shuffle)}
        onartist={toArtist}
        onalbum={toAlbum}
        here={'album' in route ? { album: route.album } : undefined}
      />
    {/if}
  </div>
</main>

{#if queueOpen && !nowOpen && player.track && player.current != null}
  <Queue track={player.track} queue={player.queue} current={player.current} onjump={jump} onclose={() => (queueOpen = false)} onmenu={queueMenu} onartist={toArtist} onalbum={toAlbum} />
{/if}

{#if nowOpen && player.track && player.current != null}
  <NowPlaying track={player.track} queue={player.queue} current={player.current} onjump={jump} onclose={closeNow} onmenu={queueMenu} onartist={toArtist} onalbum={toAlbum} position={player.status.position} onseek={player.seek} {format} />
{/if}

<PlayerBar
  track={player.track}
  hasNext={player.hasNext}
  status={player.status}
  {format}
  shuffle={player.shuffle}
  repeat={player.repeat}
  error={player.status.error}
  buffering={player.pending != null && !player.pending.quiet}
  {queueOpen}
  onqueue={() => (queueOpen = !queueOpen)}
  onpause={player.setPaused}
  onprev={player.prev}
  onnext={player.next}
  onseek={player.seek}
  onshuffle={player.setShuffle}
  onrepeat={(r) => (player.repeat = r)}
  onnow={openNow}
  onartist={toArtist}
  onalbum={toAlbum}
/>

{#if menu}
  <Menu {...menu} onclose={() => (menu = null)} />
{/if}

{#if ask}
  <PlaylistDialogs {ask} onclose={() => (ask = null)} onadd={addTo} onrename={rename} ondelete={remove} />
{/if}

<div class="notice" class:shown={notice} role="status">{notice}</div>
