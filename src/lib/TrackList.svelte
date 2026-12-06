<script lang="ts">
  import Art from './Art.svelte';
  import { time, trackArt, type Track } from './plex';

  let { tracks, currentKey, currentIndex, onplay }: { tracks: Track[]; currentKey: string | null; currentIndex: number | null; onplay: (i: number) => void } = $props();
</script>

<ol class="tracks">
  {#each tracks as t, i (i)}
    <li aria-current={String(i === currentIndex && t.ratingKey === currentKey) as 'true' | 'false'}>
      <button class="row" onclick={() => onplay(i)}>
        <span class="lead">
          <span class="num">{i + 1}</span>
          <span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>
        </span>
        <Art path={trackArt(t)} px={104} />
        <span class="meta">
          <span class="t" title={t.title}>{t.title ?? ''}</span>
          <span class="a" title={t.grandparentTitle}>{t.grandparentTitle ?? ''}</span>
        </span>
        <span class="album" title={t.parentTitle}>{t.parentTitle ?? ''}</span>
        <span class="dur">{time((t.duration ?? 0) / 1000)}</span>
      </button>
    </li>
  {/each}
</ol>
