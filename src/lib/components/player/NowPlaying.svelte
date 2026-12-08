<script lang="ts">
  import { onMount } from 'svelte';
  import { fade } from 'svelte/transition';
  import Art from '../layout/Art.svelte';
  import Icon from '../layout/Icon.svelte';
  import Lyrics from './Lyrics.svelte';
  import TrackList from '../library/TrackList.svelte';
  import { trackArt, type Track } from '../../api';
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

  onMount(() => {
    closeBtn.focus();
    document.body.classList.add('now-playing');
    return () => {
      document.body.classList.remove('now-playing');
      void refocus('np-open');
    };
  });
</script>

<div class="np-bg" aria-hidden="true" out:fade={out}><Art path={art} px={640} fade={500} /></div>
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
