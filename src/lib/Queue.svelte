<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { fly } from 'svelte/transition';
  import Icon from './Icon.svelte';
  import TrackList from './TrackList.svelte';
  import type { Track } from './plex';

  type Props = { track: Track; queue: Track[]; current: number; onjump: (i: number) => void; onclose: () => void; onmenu: (i: number, x: number, y: number) => void; onartist?: (t: Track) => void; onalbum?: (t: Track) => void };
  let { track, queue, current, onjump, onclose, onmenu, onartist, onalbum }: Props = $props();
  let closeBtn: HTMLButtonElement;
  const out = { x: 24, duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160 };
  onMount(() => {
    closeBtn.focus();
    return () => tick().then(() => {
      if (document.activeElement !== document.body) return;
      const b = document.getElementById('queue-btn') as HTMLButtonElement | null;
      (b && !b.disabled ? b : document.getElementById('heading'))?.focus();
    });
  });
</script>

<aside class="queue-panel" aria-label="Queue" out:fly={out}>
  <div class="queue-head">
    <h2>Queue</h2>
    <button class="icon-btn" aria-label="Close queue" bind:this={closeBtn} onclick={onclose}>
      <Icon name="close" />
    </button>
  </div>
  <TrackList tracks={queue} currentKey={track.ratingKey} currentIndex={current} onplay={onjump} follow {onmenu} {onartist} {onalbum} />
</aside>
