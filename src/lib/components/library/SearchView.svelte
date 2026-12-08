<script lang="ts">
  import { getContext } from 'svelte';
  import CardGrid from './CardGrid.svelte';
  import TrackList from './TrackList.svelte';
  import { albumCard, albumRoute, artistCard, artistRoute, search, type Album, type Artist, type Cfg, type Track } from '../../api';

  type Page = { artist: string; title?: string } | { album: string; title?: string };
  type Props = {
    query: string;
    onopen: (r: Page) => void;
    onplay: (tracks: Track[], i: number) => void;
    onplaycard: (r: Page) => void;
    onmenu: (t: Track, x: number, y: number) => void;
    onartist: (t: Track) => void;
    onalbum: (t: Track) => void;
    currentKey: string | null;
  };
  let { query, onopen, onplay, onplaycard, onmenu, onartist, onalbum, currentKey }: Props = $props();
  const cfg = getContext<() => Cfg | null>('cfg');

  let res = $state.raw<(Awaited<ReturnType<typeof search>> & { q: string }) | null>(null);
  let failed = $state('');
  let seq = 0;
  $effect(() => {
    const q = query.trim(),
      c = cfg(),
      n = ++seq;
    if (!q || !c) return void ((res = null), (failed = ''));
    failed = '';
    const id = setTimeout(
      () =>
        search(c, q).then(
          (r) => n === seq && ((res = { ...r, q }), (failed = '')),
          () => n === seq && ((res = null), (failed = 'search')),
        ),
      250,
    );
    return () => clearTimeout(id);
  });
  const none = $derived(res && !res.artists.length && !res.albums.length && !res.tracks.length);
</script>

<p class="grid-empty" role="status">{failed ? 'Search failed. Try again.' : none ? `No results for “${res?.q}”` : ''}</p>
{#if res?.artists.length}
  <h2 class="section-h">Artists</h2>
  <CardGrid
    items={res.artists}
    card={artistCard}
    noun="artists"
    onopen={(a: Artist) => onopen(artistRoute(a))}
    onplay={(a: Artist) => onplaycard(artistRoute(a))}
  />
{/if}
{#if res?.albums.length}
  <h2 class="section-h">Albums</h2>
  <CardGrid items={res.albums} card={albumCard} noun="albums" onopen={(a: Album) => onopen(albumRoute(a))} onplay={(a: Album) => onplaycard(albumRoute(a))} />
{/if}
{#if res?.tracks.length}
  {@const tracks = res.tracks}
  <h2 class="section-h">Tracks</h2>
  <TrackList
    {tracks}
    {currentKey}
    currentIndex={null}
    onplay={(i: number) => onplay(tracks, i)}
    onmenu={(i: number, x: number, y: number) => {
      const t = tracks[i];
      if (t) onmenu(t, x, y);
    }}
    {onartist}
    {onalbum}
  />
{/if}
