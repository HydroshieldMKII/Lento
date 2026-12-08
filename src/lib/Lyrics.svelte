<script module lang="ts">
  import type { Lyrics } from './plex';
  const cache = new Map<string, Promise<Lyrics | null>>();
  export const forgetLyrics = () => cache.clear();
</script>

<script lang="ts">
  import { getContext, untrack } from 'svelte';
  import { loadLyrics, type Cfg, type Track } from './plex';
  import { reduced } from './ui';

  type Props = { track: Track; position: number; onseek: (at: number) => void };
  let { track, position, onseek }: Props = $props();
  const cfg = getContext<() => Cfg | null>('cfg');

  let lyrics = $state.raw<Lyrics | null>(null);
  let phase = $state<'loading' | 'ready' | 'failed'>('loading');
  let retry = $state(0);
  let list = $state<HTMLElement>();

  const rating = $derived(track.ratingKey);
  $effect(() => {
    const c = cfg(), t = untrack(() => track), key = `${c?.url}|${rating}`;
    void retry;
    if (!c) return;
    let live = true;
    phase = 'loading';
    let p = cache.get(key);
    if (!p) {
      cache.set(key, (p = loadLyrics(c, t)));
      if (cache.size > 50) cache.delete(cache.keys().next().value!);
    }
    p.then(
      (l) => live && ((lyrics = l), (phase = 'ready')),
      () => {
        cache.delete(key);
        if (live) phase = 'failed';
      },
    );
    return () => (live = false);
  });

  const now = $derived.by(() => {
    if (!lyrics?.timed) return -1;
    let i = -1;
    lyrics.lines.forEach((l, k) => l.at != null && l.at <= position + 0.3 && (i = k));
    return i;
  });

  let pausedUntil = 0;
  const hold = () => (pausedUntil = Date.now() + 4000);
  const still = reduced();
  $effect(() => {
    const el = list?.querySelectorAll<HTMLElement>('li')[now];
    if (!list || !el || Date.now() < pausedUntil) return;
    const top = el.offsetTop - list.clientHeight * 0.28;
    list.scrollTo({ top: Math.max(0, top), behavior: still ? 'auto' : 'smooth' });
  });
</script>

{#if phase === 'ready' && lyrics}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <ol class="lyrics" class:timed={lyrics.timed} bind:this={list} onwheel={hold} ontouchmove={hold} onpointerdown={hold} onkeydown={hold} aria-label="Lyrics">
    {#each lyrics.lines as l, i}
      <li aria-current={i === now ? 'true' : undefined}>
        {#if lyrics.timed && l.at != null && l.text}<button onclick={() => onseek(l.at!)}>{l.text}</button>{:else}{l.text || ' '}{/if}
      </li>
    {/each}
  </ol>
{:else}
  <div class="lyrics lyrics-note" role="status">
    {#if phase === 'loading'}Loading lyrics…
    {:else if phase === 'failed'}Could not load lyrics <button class="link" onclick={() => retry++}>Retry</button>
    {:else}No lyrics for this track{/if}
  </div>
{/if}
