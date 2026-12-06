<script lang="ts">
  import { onMount, tick } from 'svelte';
  import Art from './Art.svelte';
  import TrackList from './TrackList.svelte';
  import { trackArt, type Track } from './plex';

  type Props = { track: Track; queue: Track[]; current: number; onjump: (i: number) => void; onclose: () => void };
  let { track, queue, current, onjump, onclose }: Props = $props();
  let closeBtn: HTMLButtonElement;
  const art = $derived(trackArt(track));

  onMount(() => closeBtn.focus());
  // keep the playing row in sight as the queue moves on
  $effect(() => {
    void current;
    tick().then(() => document.querySelector('.np-queue [aria-current="true"]')?.scrollIntoView({ block: 'nearest' }));
  });
</script>

<div class="np-bg" aria-hidden="true"><Art path={art} px={640} /></div>
<section class="np" aria-label="Now playing">
  <button class="icon-btn np-close" aria-label="Close now playing" bind:this={closeBtn} onclick={onclose}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
  </button>
  <div class="np-now">
    <Art path={art} px={640} />
    <h2>{track.title ?? ''}</h2>
    <p>{track.grandparentTitle ?? ''}</p>
    <p class="a">{track.parentTitle ?? ''}</p>
  </div>
  <div class="np-queue">
    <h3>Queue</h3>
    <TrackList tracks={queue} currentKey={track.ratingKey} currentIndex={current} onplay={onjump} />
  </div>
</section>
