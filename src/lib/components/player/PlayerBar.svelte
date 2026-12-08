<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { tick } from 'svelte';
  import Art from '../layout/Art.svelte';
  import Icon from '../layout/Icon.svelte';
  import { byline, time, trackArt, type Repeat, type Status, type Track } from '../../api';

  type Props = {
    track: Track | null;
    hasNext: boolean;
    status: Status;
    format: string;
    shuffle: boolean;
    repeat: Repeat;
    error: string | null;
    buffering: boolean;
    queueOpen: boolean;
    onqueue: () => void;
    onpause: (paused: boolean) => void;
    onprev: () => void;
    onnext: () => void;
    onseek: (at: number) => void;
    onshuffle: (on: boolean) => void;
    onrepeat: (mode: Repeat) => void;
    onnow: () => void;
    onartist?: (t: Track) => void;
    onalbum?: (t: Track) => void;
  };
  let {
    track,
    hasNext,
    status,
    format,
    shuffle,
    repeat,
    error,
    buffering,
    queueOpen,
    onqueue,
    onpause,
    onprev,
    onnext,
    onseek,
    onshuffle,
    onrepeat,
    onnow,
    onartist,
    onalbum,
  }: Props = $props();
  const nextRepeat: Record<Repeat, Repeat> = { off: 'all', all: 'one', one: 'off' };

  let dragging = $state(false);
  let dragValue = $state(0);
  const stored = Number(localStorage.getItem('volume') ?? 100);
  let volume = $state(Number.isFinite(stored) ? Math.min(100, Math.max(0, stored)) : 100);
  let muted = $state(false);

  const length = $derived(track ? Math.floor((track.duration ?? 0) / 1000) : 0);
  const position = $derived(!track ? 0 : dragging ? dragValue : status.position);
  const paused = $derived(!track || status.paused);
  const title = $derived(track ? (track.title ?? '') : error || 'Not playing');
  const pct = (value: number, max: number) => `${max > 0 ? (value / max) * 100 : 0}%`;

  $effect(() => {
    if (!hasNext && document.activeElement?.id === 'next') document.getElementById('toggle')?.focus();
  });

  $effect(() => {
    if (!track) {
      void tick().then(() => {
        if (document.activeElement === document.body) document.getElementById('heading')?.focus({ preventScroll: true });
      });
    }
  });
  const release = () => setTimeout(() => (dragging = false));
  $effect(() => {
    void track?.ratingKey;
    dragging = false;
  });

  let ring = $state(false);
  $effect(() => {
    if (!buffering) {
      ring = false;
      return;
    }
    const id = setTimeout(() => (ring = true), 2000);
    return () => clearTimeout(id);
  });

  $effect(() => {
    localStorage.setItem('volume', String(volume));
    invoke('volume', { volume: muted ? 0 : volume / 100 }).catch(() => {});
  });
</script>

<footer aria-label="Player">
  <div class="now">
    <button type="button" class="art-btn" aria-label="Open now playing" title="Now playing" disabled={!track} onclick={onnow}>
      <Art id="player-art" path={track ? trackArt(track) : undefined} px={104} fade={200} />
    </button>
    <div class="meta">
      <span class="t" id="title" {title}>{title}</span>
      {#if track && (onartist ?? onalbum)}
        <span class="a links" title={byline(track)}>
          {#if onartist && track.grandparentRatingKey}<button type="button" class="link" onclick={() => onartist(track)}>
              {track.grandparentTitle ?? ''}
            </button>{:else}<span>
              {track.grandparentTitle ?? ''}
            </span>{/if}
          {#if track.grandparentTitle && track.parentTitle}<span class="sep">&nbsp;·&nbsp;</span>{/if}
          {#if onalbum && track.parentRatingKey}<button type="button" class="link" onclick={() => onalbum(track)}>
              {track.parentTitle ?? ''}
            </button>{:else}<span>
              {track.parentTitle ?? ''}
            </span>{/if}
        </span>
      {:else}
        <span class="a" title={track ? byline(track) : ''}>{track ? byline(track) : ''}</span>
      {/if}
      {#if format}<span class="fmt" id="fmt">{format}</span>{/if}
    </div>
  </div>
  <div class="center">
    <div class="controls">
      <button
        type="button"
        class="icon-btn mode"
        id="shuffle"
        aria-label="Shuffle"
        aria-pressed={shuffle}
        title="Shuffle: {shuffle ? 'on' : 'off'}"
        onclick={() => onshuffle(!shuffle)}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" /></svg>
      </button>
      <button type="button" class="icon-btn" id="prev" aria-label="Previous" title="Previous (Ctrl+←)" disabled={!track} onclick={onprev}>
        <svg class="solid" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="5" y="5" width="2.2" height="14" rx="1" /><path d="M19 5.8v12.4a1 1 0 0 1-1.5.9L8.6 12.9a1 1 0 0 1 0-1.8l8.9-6.2a1 1 0 0 1 1.5.9z" />
        </svg>
      </button>
      <button
        type="button"
        id="toggle"
        aria-label={paused ? 'Play' : 'Pause'}
        title="{paused ? 'Play' : 'Pause'} (Space)"
        aria-busy={buffering}
        class:busy={ring}
        disabled={!track}
        onclick={() => onpause(!status.paused)}
      >
        {#if paused}
          <Icon name="play" />
        {:else}
          <svg class="solid" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="6" y="4.5" width="4" height="15" rx="1.2" /><rect x="14" y="4.5" width="4" height="15" rx="1.2" />
          </svg>
        {/if}
      </button>
      <button type="button" class="icon-btn" id="next" aria-label="Next" title="Next (Ctrl+→)" disabled={!track || !hasNext} onclick={onnext}>
        <svg class="solid" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="16.8" y="5" width="2.2" height="14" rx="1" /><path d="M5 5.8v12.4a1 1 0 0 0 1.5.9l8.9-6.2a1 1 0 0 0 0-1.8L6.5 4.9A1 1 0 0 0 5 5.8z" />
        </svg>
      </button>
      <button
        type="button"
        class="icon-btn mode"
        id="repeat"
        aria-label="Repeat: {repeat}"
        aria-pressed={repeat !== 'off'}
        title="Repeat: {repeat}"
        onclick={() => onrepeat(nextRepeat[repeat])}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m17 2 4 4-4 4" /><path d="M3 11v-1a4 4 0 0 1 4-4h14" /><path d="m7 22-4-4 4-4" /><path d="M21 13v1a4 4 0 0 1-4 4H3" />
        </svg>
        {#if repeat === 'one'}<span class="one" aria-hidden="true">1</span>{/if}
      </button>
    </div>
    <div class="seekrow">
      <span id="pos">{time(position)}</span>
      <input
        id="seek"
        type="range"
        min="0"
        max={length}
        step="1"
        value={position}
        aria-label="Seek"
        aria-valuetext="{time(position)} of {time(length)}"
        disabled={!track}
        style:--p={pct(position, length)}
        oninput={(e) => {
          dragging = true;
          dragValue = Number(e.currentTarget.value);
        }}
        onchange={(e) => {
          dragging = false;
          onseek(Number(e.currentTarget.value));
        }}
        onpointerup={release}
        onpointercancel={release}
      />
      <span id="dur">{time(length)}</span>
    </div>
  </div>
  <div class="right">
    <button type="button" class="icon-btn" id="np-open" aria-label="Now playing" title="Now playing" disabled={!track} onclick={onnow}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>
    </button>
    <button type="button" class="icon-btn" id="queue-btn" aria-label="Queue" title="Queue" aria-pressed={queueOpen} disabled={!track} onclick={onqueue}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h13M3 12h13M3 18h9" /><path d="M17 14v6l4-3z" /></svg>
    </button>
    <button type="button" class="icon-btn" id="mute" aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'} onclick={() => (muted = !muted)}>
      {#if muted}
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z" /><path d="m16 9 6 6M22 9l-6 6" /></svg>
      {:else}
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M11 5 6 9H3v6h3l5 4z" /><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" />
        </svg>
      {/if}
    </button>
    <input
      id="vol"
      type="range"
      min="0"
      max="100"
      value={muted ? 0 : volume}
      aria-label="Volume"
      style:--p={pct(muted ? 0 : volume, 100)}
      oninput={(e) => {
        volume = Number(e.currentTarget.value);
        muted = false;
      }}
    />
  </div>
</footer>
