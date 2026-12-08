<script lang="ts">
  import { getContext, onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import Art from '../layout/Art.svelte';
  import Icon from '../layout/Icon.svelte';
  import Lyrics from './Lyrics.svelte';
  import TrackList from '../library/TrackList.svelte';
  import { coverSrc, trackArt, type Cfg, type Track } from '../../api';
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
    position: number;
    onseek: (at: number) => void;
    format: string;
  };
  let { track, queue, current, onjump, onclose, onmenu, onartist, onalbum, position, onseek, format }: Props = $props();
  let panel = $state<'queue' | 'lyrics'>(localStorage.getItem('np-panel') === 'lyrics' ? 'lyrics' : 'queue');
  const pick = (p: typeof panel) => localStorage.setItem('np-panel', (panel = p));
  let closeBtn: HTMLButtonElement;
  const art = $derived(trackArt(track));

  const out = { duration: reduced() ? 0 : 200 };

  const served = getContext<() => Cfg | null>('served');
  let backdrop: HTMLCanvasElement;
  let soft: HTMLCanvasElement | null = null;
  const shrink = (src: CanvasImageSource, n: number) => {
    const c = document.createElement('canvas');
    c.width = c.height = n;
    c.getContext('2d')?.drawImage(src, 0, 0, n, n);
    return c;
  };
  const paint = () => {
    const x = backdrop.getContext('2d');
    if (!x) return;
    backdrop.width = Math.round(innerWidth * devicePixelRatio);
    backdrop.height = Math.round(innerHeight * devicePixelRatio);
    if (!soft) return;
    const side = Math.max(backdrop.width, backdrop.height) * 1.2;
    x.drawImage(soft, (backdrop.width - side) / 2, (backdrop.height - side) / 2, side, side);
  };
  $effect(() => {
    const c = served();
    if (!c || !art) {
      soft = null;
      paint();
      return;
    }
    const img = new Image();
    img.onload = () => {
      soft = shrink(shrink(shrink(img, 16), 48), 160);
      paint();
    };
    img.onerror = () => {
      soft = null;
      paint();
    };
    img.src = coverSrc(c, art, 104);
    return () => (img.onload = img.onerror = null);
  });

  onMount(() => {
    closeBtn.focus();
    document.body.classList.add('now-playing');
    return () => {
      document.body.classList.remove('now-playing');
      void refocus('np-open');
    };
  });
</script>

<svelte:window onresize={paint} />
<div class="np-bg" aria-hidden="true" out:fade={out}><canvas bind:this={backdrop}></canvas></div>
<button type="button" class="icon-btn np-close" out:fade={out} aria-label="Close now playing" bind:this={closeBtn} onclick={onclose}>
  <Icon name="close" />
</button>
<section class="np" aria-label="Now playing" out:fade={out}>
  <div class="np-now">
    <Art path={art} px={640} fade={300} />
    <h2>{track.title ?? ''}</h2>
    <p class="by">
      {#if onartist && track.grandparentRatingKey}<button type="button" class="link" onclick={() => onartist(track)}>
          {track.grandparentTitle ?? ''}
        </button>{:else}{track.grandparentTitle ?? ''}{/if}{#if track.grandparentTitle && track.parentTitle}<span class="quiet" aria-hidden="true">
          &nbsp;·&nbsp;
        </span>{/if}<span class="quiet">
        {#if onalbum && track.parentRatingKey}<button type="button" class="link" onclick={() => onalbum(track)}>
            {track.parentTitle ?? ''}
          </button>{:else}{track.parentTitle ?? ''}{/if}
      </span>
    </p>
    {#if format}<p class="fmt">{format}</p>{/if}
  </div>
  <div class="np-queue">
    <div class="np-tabs" role="group" aria-label="Show">
      <button type="button" aria-pressed={panel === 'queue'} onclick={() => pick('queue')}>Queue</button>
      <button type="button" aria-pressed={panel === 'lyrics'} onclick={() => pick('lyrics')}>Lyrics</button>
    </div>
    {#if panel === 'queue'}
      <TrackList tracks={queue} currentKey={track.ratingKey} currentIndex={current} onplay={onjump} follow {onmenu} {onartist} {onalbum} />
    {:else}
      <Lyrics {track} {position} {onseek} />
    {/if}
  </div>
</section>
