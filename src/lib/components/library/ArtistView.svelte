<script lang="ts">
  import CardGrid from './CardGrid.svelte';
  import TrackList from './TrackList.svelte';
  import { albumCard, albumRoute, type Album, type Loaded, type Track } from '../../api';

  type AlbumRoute = { album: string; title?: string };
  type Props = {
    result: Extract<Loaded, { kind: 'artist' }>;
    onplay: (tracks: Track[], i: number) => void;
    onopen: (r: AlbumRoute) => void;
    onplaycard: (r: AlbumRoute) => void;
    onmenu: (t: Track, x: number, y: number) => void;
    onartist: (t: Track) => void;
    onalbum: (t: Track) => void;
    currentKey: string | null;
    currentIndex: number | null;
  };
  let { result, onplay, onopen, onplaycard, onmenu, onartist, onalbum, currentKey, currentIndex }: Props = $props();
</script>

<h2 class="section-h">Popular</h2>
<TrackList
  tracks={result.top}
  {currentKey}
  {currentIndex}
  onplay={(i: number) => onplay(result.top, i)}
  onmenu={(i: number, x: number, y: number) => {
    const t = result.top[i];
    if (t) onmenu(t, x, y);
  }}
  {onartist}
  {onalbum}
  here={{ artist: result.artist.ratingKey }}
/>
{#if result.releases.length}
  <h2 class="section-h">Releases</h2>
  <CardGrid
    items={result.releases}
    card={(a: Album) => albumCard(a, false)}
    noun="releases"
    onopen={(a: Album) => onopen(albumRoute(a))}
    onplay={(a: Album) => onplaycard(albumRoute(a))}
  />
{/if}
