<script lang="ts">
  import CardGrid from './CardGrid.svelte';
  import TrackList from './TrackList.svelte';
  import { albumCard, albumRoute, type Loaded, type Track } from './plex';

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
<TrackList tracks={result.top} {currentKey} {currentIndex} onplay={(i) => onplay(result.top, i)} onmenu={(i, x, y) => onmenu(result.top[i], x, y)} {onartist} {onalbum} here={{ artist: result.artist.ratingKey }} />
{#if result.releases.length}
  <h2 class="section-h">Releases</h2>
  <CardGrid items={result.releases} card={(a) => albumCard(a, false)} noun="releases" onopen={(a) => onopen(albumRoute(a))} onplay={(a) => onplaycard(albumRoute(a))} />
{/if}
