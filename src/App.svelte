<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { onMount, setContext } from 'svelte';
  import { sortTracks, type CardSort, type Cfg, type Repeat } from './lib/api';
  import { Actions } from './lib/app/actions.svelte';
  import { Editor } from './lib/app/editor.svelte';
  import { keys } from './lib/app/keys';
  import { Nav } from './lib/app/nav.svelte';
  import { Notice } from './lib/app/notice.svelte';
  import { keep, saved, savedSort, type Grid } from './lib/app/prefs';
  import Content from './lib/components/library/Content.svelte';
  import PlaylistDialogs from './lib/components/dialogs/PlaylistDialogs.svelte';
  import Art from './lib/components/layout/Art.svelte';
  import Icon from './lib/components/layout/Icon.svelte';
  import Menu from './lib/components/layout/Menu.svelte';
  import Sidebar from './lib/components/layout/Sidebar.svelte';
  import NowPlaying from './lib/components/player/NowPlaying.svelte';
  import PlayerBar from './lib/components/player/PlayerBar.svelte';
  import Queue from './lib/components/player/Queue.svelte';
  import { mediaControls } from './lib/player/media.svelte';
  import { player, type Saved } from './lib/player/player.svelte';

  const nav = new Nav(saved('cfg', null));
  const notice = new Notice();
  const editor = new Editor(nav, notice);
  const actions = new Actions(nav, notice, editor);
  const { onkeydown, onfocusin, onpointerdown, onmouseup, oncontextmenu } = keys(nav, () => Boolean(actions.menu) || Boolean(editor.ask));

  player.cfg = () => nav.cfg;
  player.shuffle = localStorage.getItem('shuffle') === '1';
  const savedRepeat = localStorage.getItem('repeat');
  player.repeat = savedRepeat === 'all' || savedRepeat === 'one' ? savedRepeat : 'off';
  const { source, order, current = -1, fromLen = 0 } = saved<Partial<Saved> | null>('queue', null) ?? {};
  const fits = (i: number) => Number.isInteger(i) && i >= 0 && i < (source?.length ?? 0);
  if (nav.cfg && Array.isArray(source) && Array.isArray(order) && current < order.length && fits(current) && order.every(fits)) {
    player.resume({ source, order, current, fromLen }, saved('at', 0));
  } else localStorage.removeItem('queue');

  let scrolled = $state(false);
  let served = $state.raw<Cfg | null>(null);
  setContext('cfg', () => nav.cfg);
  setContext('served', () => served);
  setContext('menuOpen', () => Boolean(actions.menu));

  $effect(() => void document.body.classList.toggle('np-open', nav.nowOpen && Boolean(player.track) && player.current != null));
  $effect(() => {
    document.body.classList.toggle('paused', player.status.paused || player.current == null);
  });
  $effect(() => {
    if (!nav.nowOpen) nav.held = null;
  });
  $effect(() => {
    if (nav.nowOpen && !player.track) nav.closeNow();
    if (nav.queueOpen && !player.track) nav.queueOpen = false;
  });
  $effect(() => {
    localStorage.setItem('shuffle', player.shuffle ? '1' : '0');
  });
  $effect(() => keep('queue', JSON.stringify(player.saved()), 1_000_000));
  $effect(() => keep('at', String(player.status.position), 32));
  $effect(() => {
    const c = nav.cfg;
    if (c) {
      invoke('set_server', { url: c.url, token: c.token }).then(
        () => (served = c),
        () => {},
      );
    }
  });
  mediaControls(player, () => nav.cfg);
  $effect(() => {
    localStorage.setItem('repeat', player.repeat);
    invoke('repeat', { mode: player.repeat }).catch(() => {});
  });

  onMount(() => {
    invoke('stop').catch(() => {});
    nav.headingEl.focus();
    void nav.open({ view: 'playlists' });
    if (!nav.cfg) void nav.showPage('settings');
    const seen = new IntersectionObserver(
      (es) => {
        const e = es[0];
        if (e) scrolled = !e.isIntersecting;
      },
      { root: nav.mainEl, rootMargin: '-48px 0px 0px 0px' },
    );
    seen.observe(nav.headingEl);
    const id = setInterval(() => player.poll().catch(() => {}), 500);
    return () => {
      clearInterval(id);
      seen.disconnect();
    };
  });

  const openSettings = () => nav.showPage('settings');
  const items = $derived(nav.result?.items ?? []);
  const count = $derived(nav.page === 'library' && 'view' in nav.route ? items.length : 0);
  const cardSort = $state<Record<Grid, CardSort>>({
    grid: savedSort('grid', 'recent'),
    artists: savedSort('artists', 'title'),
    albums: savedSort('albums', 'title'),
  });
  const setSort = (k: Grid, v: CardSort) => localStorage.setItem(`sort:${k}`, (cardSort[k] = v));
  const gridKind = $derived(nav.result?.kind === 'grid' || nav.result?.kind === 'artists' || nav.result?.kind === 'albums' ? nav.result.kind : null);
  const filterNoun = $derived(gridKind === 'grid' ? 'playlists' : (gridKind ?? ''));
  let showFormat = $state(localStorage.getItem('fmt') !== '0');
  $effect(() => localStorage.setItem('fmt', showFormat ? '1' : '0'));
  const format = $derived(
    showFormat && player.track && player.status.rate ? `${(player.track.Media?.[0]?.audioCodec ?? '').toUpperCase()} · ${player.status.rate / 1000} kHz` : '',
  );
  const shown = $derived(nav.result?.kind === 'tracks' ? sortTracks(nav.result.items, nav.sort) : []);
  const playAll = $derived(nav.result?.kind === 'artist' ? nav.result.items : shown);
  const detail = $derived(nav.page === 'library' && !('view' in nav.route || 'search' in nav.route));
  const coverPath = $derived(
    nav.page !== 'library'
      ? undefined
      : nav.result?.kind === 'artist'
        ? nav.result.artist.thumb
        : nav.result?.kind === 'tracks'
          ? nav.result.cover
          : nav.pl?.composite,
  );
</script>

<svelte:window {onkeydown} {onfocusin} {onpointerdown} {onmouseup} {oncontextmenu} />

<Sidebar root={'search' in nav.route ? 'search' : nav.root} settings={nav.page === 'settings'} inert={nav.nowOpen} onnav={nav.nav} onsettings={openSettings} />

<main inert={nav.nowOpen} bind:this={nav.mainEl}>
  <div class="topbar" class:shown={scrolled} aria-hidden="true">{nav.page === 'settings' ? 'Settings' : nav.heading}</div>
  <header class:hero={Boolean(coverPath)} class:has-cover={detail} class:round={'artist' in nav.route}>
    {#if coverPath}<div class="hero-bg" aria-hidden="true"><Art path={coverPath} px={640} fade={400} /></div>{/if}
    {#if nav.page === 'library' && nav.trail.length}
      {@const before = nav.trail.at(-1)?.title || 'Back'}
      <button type="button" id="back" aria-label="Back to {before}" onclick={nav.back}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg><span>{before}</span>
      </button>
    {/if}
    <div class="head-main">
      {#if detail}<Art path={coverPath} px={640} />{/if}
      <div class="head-text">
        <div class="title-row">
          <h1 id="heading" tabindex="-1" bind:this={nav.headingEl}>
            {nav.page === 'settings' ? 'Settings' : nav.heading}{count ? ' ' : ''}{#if count}<span class="count">({count})</span>{/if}
          </h1>
          {#if nav.page === 'library' && nav.cfg && 'search' in nav.route}
            <input
              type="search"
              id="search-field"
              class="filter"
              aria-label="Search artists, albums and tracks"
              placeholder="Artists, albums, tracks"
              value={nav.route.search}
              oninput={(e) => (nav.route = { search: e.currentTarget.value })}
              onkeydown={(e) => {
                if (e.key !== 'Escape' || !e.currentTarget.value) return;
                nav.route = { search: '' };
                e.stopPropagation();
                e.preventDefault();
              }}
            />
          {:else if nav.page === 'library' && nav.cfg && !nav.loading && !nav.error && gridKind && items.length}
            {@const k = gridKind}
            <select class="filter sort-by" aria-label="Sort {filterNoun}" value={cardSort[k]} onchange={(e) => setSort(k, e.currentTarget.value as CardSort)}>
              <option value="recent">Recently played</option>
              <option value="title">A–Z</option>
              <option value="added">Recently added</option>
            </select>
            <input
              type="search"
              class="filter"
              aria-label="Filter {filterNoun}"
              placeholder="Filter {filterNoun}"
              bind:value={nav.gridQuery}
              onkeydown={(e) => {
                if (e.key !== 'Escape' || !nav.gridQuery) return;
                nav.gridQuery = '';
                e.stopPropagation();
                e.preventDefault();
              }}
            />
          {/if}
          {#if nav.page === 'library' && ((nav.pl && !nav.loading) || playAll.length)}
            <div class="header-actions">
              {#if playAll.length}
                {@const list = playAll}
                <button type="button" class="btn filled" id="play-all" onclick={() => actions.play(list, 0, false)}>
                  <Icon name="play" />Play
                </button>
                <button type="button" class="btn outline" id="shuffle-all" onclick={() => actions.play(list, Math.floor(Math.random() * list.length), true)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></svg>Shuffle
                </button>
              {/if}
              {#if nav.pl}
                {@const p = nav.pl}
                <button
                  type="button"
                  class="icon-btn"
                  id="pl-more"
                  aria-label="Playlist options"
                  title="Playlist options"
                  aria-haspopup="menu"
                  aria-expanded={actions.plMore && Boolean(actions.menu)}
                  onclick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    actions.playlistMenu(p, r.left, r.bottom + 4);
                    actions.plMore = true;
                  }}
                >
                  <Icon name="more" />
                </button>
              {/if}
            </div>
          {/if}
        </div>
        {#if nav.page === 'library' && nav.result?.kind === 'tracks' && nav.result.albumArtist}
          {@const a = nav.result.albumArtist}
          <p class="byline"><button type="button" class="link" onclick={() => nav.go({ artist: a.id, title: a.title })}>{a.title}</button></p>
        {/if}
        {#if !('view' in nav.route && ['playlists', 'artists', 'albums'].includes(nav.route.view))}
          <p id="summary" hidden={nav.page === 'settings'}>{nav.result?.summary ?? ''}</p>
        {/if}
      </div>
    </div>
  </header>
  <div id="content" aria-busy={nav.page === 'library' && nav.loading}>
    <Content {nav} {actions} {cardSort} {shown} {showFormat} onformat={(on: boolean) => (showFormat = on)} {openSettings} />
  </div>
</main>

{#if nav.queueOpen && !nav.nowOpen && player.track && player.current != null}
  <Queue
    track={player.track}
    queue={player.queue}
    current={player.current}
    onjump={actions.jump}
    onclose={() => (nav.queueOpen = false)}
    onmenu={actions.queueMenu}
    onartist={actions.toArtist}
    onalbum={actions.toAlbum}
  />
{/if}

{#if nav.nowOpen && player.track && player.current != null}
  <NowPlaying
    track={player.track}
    queue={player.queue}
    current={player.current}
    onjump={actions.jump}
    onclose={nav.closeNow}
    onmenu={actions.queueMenu}
    onartist={actions.toArtist}
    onalbum={actions.toAlbum}
    position={player.status.position}
    onseek={player.seek}
    {format}
  />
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
  queueOpen={nav.queueOpen}
  onqueue={() => (nav.queueOpen = !nav.queueOpen)}
  onpause={player.setPaused}
  onprev={player.prev}
  onnext={player.next}
  onseek={player.seek}
  onshuffle={player.setShuffle}
  onrepeat={(r: Repeat) => (player.repeat = r)}
  onnow={nav.openNow}
  onartist={actions.toArtist}
  onalbum={actions.toAlbum}
/>

{#if actions.menu}
  <Menu {...actions.menu} onclose={() => (actions.menu = null)} />
{/if}

{#if editor.ask}
  <PlaylistDialogs ask={editor.ask} onclose={() => (editor.ask = null)} onadd={editor.addTo} onrename={editor.rename} ondelete={editor.remove} />
{/if}

<div class="notice" class:shown={notice.text} role="status">{notice.text}</div>
