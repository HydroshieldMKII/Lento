<script lang="ts">
  import { onMount } from 'svelte';
  import { fly } from 'svelte/transition';
  import Icon from '../layout/Icon.svelte';
  import TrackList from '../library/TrackList.svelte';
  import type { Track } from '../../api';
  import { reduced, refocus } from '../../ui';

  type Props = {
    track: Track;
    queue: Track[];
    current: number;
    onjump: (i: number) => void;
    onclose: () => void;
    onmenu: (i: number, x: number, y: number) => void;
    onartist?: (t: Track) => void;
    onalbum?: (t: Track) => void;
  };
  let { track, queue, current, onjump, onclose, onmenu, onartist, onalbum }: Props = $props();
  let closeBtn: HTMLButtonElement;
  const out = { x: 24, duration: reduced() ? 0 : 160 };
  onMount(() => {
    closeBtn.focus();
    return () => refocus('queue-btn');
  });
</script>

<aside class="queue-panel" aria-label="Queue" out:fly={out}>
  <div class="queue-head">
    <h2>Queue</h2>
    <button type="button" class="icon-btn" aria-label="Close queue" bind:this={closeBtn} onclick={onclose}>
      <Icon name="close" />
    </button>
  </div>
  <TrackList tracks={queue} currentKey={track.ratingKey} currentIndex={current} onplay={onjump} follow {onmenu} {onartist} {onalbum} />
</aside>
