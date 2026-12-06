<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import Art from './Art.svelte';
  import { byline, time, trackArt, type Repeat, type Status, type Track } from './plex';

  type Props = {
    track: Track | null;
    status: Status;
    shuffle: boolean;
    repeat: Repeat;
    error: string | null;
    onpause: (paused: boolean) => void;
    onprev: () => void;
    onnext: () => void;
    onseek: (at: number) => void;
    onshuffle: (on: boolean) => void;
    onrepeat: (mode: Repeat) => void;
    onnow: () => void;
  };
  let { track, status, shuffle, repeat, error, onpause, onprev, onnext, onseek, onshuffle, onrepeat, onnow }: Props = $props();
  const nextRepeat: Record<Repeat, Repeat> = { off: 'all', all: 'one', one: 'off' };

  let dragging = $state(false);
  let dragValue = $state(0);
  let volume = $state(Number(localStorage.getItem('volume') ?? 100));

  const length = $derived(track ? Math.floor((track.duration ?? 0) / 1000) : 0);
  const position = $derived(!track ? 0 : dragging ? dragValue : status.position);
  const paused = $derived(!track || status.paused);
  const title = $derived(track ? (track.title ?? '') : error || 'Not playing');
  const format = $derived(track && status.rate ? `${(track.Media?.[0]?.audioCodec ?? '').toUpperCase()} · ${status.rate / 1000} kHz` : '');
  const pct = (value: number, max: number) => `${max > 0 ? (value / max) * 100 : 0}%`;

  $effect(() => {
    localStorage.setItem('volume', String(volume));
    invoke('volume', { volume: volume / 100 });
  });
</script>

<footer aria-label="Player">
  <div class="now">
    <Art id="player-art" path={track ? trackArt(track) : undefined} px={104} />
    <div class="meta">
      <span class="t" id="title" {title}>{title}</span>
      <span class="a" title={track ? byline(track) : ''}>{track ? byline(track) : ''}</span>
    </div>
  </div>
  <div class="center">
    <div class="controls">
      <button class="icon-btn mode" id="shuffle" aria-label="Shuffle" aria-pressed={shuffle} title="Shuffle: {shuffle ? 'on' : 'off'}" onclick={() => onshuffle(!shuffle)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></svg>
      </button>
      <button class="icon-btn" id="prev" aria-label="Previous" disabled={!track} onclick={onprev}>
        <svg class="solid" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="2.2" height="14" rx="1" /><path d="M19 5.8v12.4a1 1 0 0 1-1.5.9L8.6 12.9a1 1 0 0 1 0-1.8l8.9-6.2a1 1 0 0 1 1.5.9z" /></svg>
      </button>
      <button id="toggle" aria-label={paused ? 'Play' : 'Pause'} disabled={!track} onclick={() => onpause(!status.paused)}>
        {#if paused}
          <svg class="solid" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.3v13.4a1 1 0 0 0 1.5.86l11-6.7a1 1 0 0 0 0-1.72l-11-6.7A1 1 0 0 0 8 5.3z" /></svg>
        {:else}
          <svg class="solid" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="4.5" width="4" height="15" rx="1.2" /><rect x="14" y="4.5" width="4" height="15" rx="1.2" /></svg>
        {/if}
      </button>
      <button class="icon-btn" id="next" aria-label="Next" disabled={!track} onclick={onnext}>
        <svg class="solid" viewBox="0 0 24 24" aria-hidden="true"><rect x="16.8" y="5" width="2.2" height="14" rx="1" /><path d="M5 5.8v12.4a1 1 0 0 0 1.5.9l8.9-6.2a1 1 0 0 0 0-1.8L6.5 4.9A1 1 0 0 0 5 5.8z" /></svg>
      </button>
      <button class="icon-btn mode" id="repeat" aria-label="Repeat: {repeat}" aria-pressed={repeat !== 'off'} title="Repeat: {repeat}" onclick={() => onrepeat(nextRepeat[repeat])}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m17 2 4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="m7 22-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" /></svg>
        {#if repeat === 'one'}<span class="one" aria-hidden="true">1</span>{/if}
      </button>
    </div>
    <div class="seekrow">
      <span id="pos">{time(position)}</span>
      <input
        id="seek" type="range" min="0" max={length} step="1" value={position} aria-label="Seek" disabled={!track}
        style:--p={pct(position, length)}
        oninput={(e) => { dragging = true; dragValue = Number(e.currentTarget.value); }}
        onchange={(e) => { dragging = false; onseek(Number(e.currentTarget.value)); }}
      />
      <span id="dur">{time(length)}</span>
    </div>
  </div>
  <div class="right">
    <button class="icon-btn" id="np-open" aria-label="Now playing" disabled={!track} onclick={onnow}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" /></svg>
    </button>
    <span id="fmt" hidden={!format}>{format}</span>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" /></svg>
    <input id="vol" type="range" min="0" max="100" bind:value={volume} aria-label="Volume" style:--p={pct(volume, 100)} />
  </div>
</footer>
