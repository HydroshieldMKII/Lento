<script lang="ts">
  import Art from './Art.svelte';
  import { plural, type Playlist } from './plex';

  let { playlists, onopen, onplay }: { playlists: Playlist[]; onopen: (p: Playlist) => void; onplay: (p: Playlist) => void } = $props();
</script>

<ul class="grid">
  {#each playlists as p (p.ratingKey)}
    <li>
      <button class="card" onclick={() => onopen(p)}>
        <Art path={p.composite} px={328} />
        <span class="t" title={p.title}>{p.title}</span>
        <span class="a">{plural(p.leafCount ?? 0, 'track')}</span>
      </button>
      <button class="card-play" aria-label="Play {p.title}" onclick={() => onplay(p)}>
        <svg class="solid" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.3v13.4a1 1 0 0 0 1.5.86l11-6.7a1 1 0 0 0 0-1.72l-11-6.7A1 1 0 0 0 8 5.3z" /></svg>
      </button>
    </li>
  {/each}
</ul>
