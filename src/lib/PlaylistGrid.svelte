<script lang="ts">
  import Art from './Art.svelte';
  import { plural, type Playlist } from './plex';

  let { playlists, onopen }: { playlists: Playlist[]; onopen: (p: Playlist) => void } = $props();
</script>

<ul class="grid">
  {#each playlists as p (p.ratingKey)}
    <li>
      <button class="card" onclick={() => onopen(p)}>
        <Art path={p.composite} px={328} />
        <span class="t" title={p.title}>{p.title}</span>
        <span class="a">{plural(p.leafCount ?? 0, 'track')}</span>
      </button>
    </li>
  {/each}
</ul>
