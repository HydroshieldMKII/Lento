<script lang="ts">
  import { getContext, tick } from 'svelte';
  import Art from '../layout/Art.svelte';
  import Icon from '../layout/Icon.svelte';
  import { added, time, trackArt, type Sort, type SortKey, type Track } from '../../api';
  import { reduced } from '../../ui';

  type Props = {
    tracks: Track[];
    currentKey: string | null;
    currentIndex: number | null;
    onplay: (i: number) => void;
    sort?: Sort;
    onsort?: (s: Sort) => void;
    follow?: boolean;
    onmenu?: (i: number, x: number, y: number) => void;
    onartist?: (t: Track) => void;
    onalbum?: (t: Track) => void;
    here?: { artist?: string; album?: string };
  };
  let { tracks, currentKey, currentIndex, onplay, sort = null, onsort, follow = false, onmenu, onartist, onalbum, here }: Props = $props();

  const menuOpen = getContext<() => boolean>('menuOpen');
  let menuFor = $state(-1);
  $effect(() => {
    if (!menuOpen()) menuFor = -1;
  });
  function menuAt(e: MouseEvent, i: number) {
    if (!onmenu) return;
    e.preventDefault();
    menuFor = i;
    const r = (e.currentTarget as Element).getBoundingClientRect();
    onmenu(i, e.clientX || e.clientY ? e.clientX : r.left + 48, e.clientX || e.clientY ? e.clientY : r.bottom);
  }

  function press(e: MouseEvent, t: Track, i: number) {
    const go = (e.target as Element).closest('[data-go]')?.getAttribute('data-go');
    if (go) (go === 'artist' ? onartist : onalbum)?.(t);
    else onplay(i);
  }

  const cycle = (key: SortKey): Sort => (sort?.key !== key ? { key, desc: false } : sort.desc ? null : { key, desc: true });
  const order = (key: SortKey) => (sort?.key === key ? (sort.desc ? 'descending' : 'ascending') : null);

  const at = $derived(
    currentIndex != null && tracks[currentIndex]?.ratingKey === currentKey
      ? currentIndex
      : currentKey == null
        ? -1
        : tracks.findIndex((t) => t.ratingKey === currentKey),
  );

  const H = 52,
    STEP = 16;
  let list: HTMLOListElement;
  let from = $state(0);
  let to = $state(STEP * 4);
  const rows = $derived(tracks.slice(from, to));

  function scrollerOf(el: HTMLElement) {
    for (let e: HTMLElement | null = el; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
    return document.documentElement;
  }
  $effect(() => {
    const n = tracks.length;
    const box = scrollerOf(list);
    const page = box === document.documentElement;
    const scroller = page ? window : box;
    const measure = () => {
      const top = list.getBoundingClientRect().top - (page ? 0 : box.getBoundingClientRect().top) - (box === list ? list.scrollTop : 0);
      const a = Math.floor(-top / H / STEP) * STEP - STEP;
      const b = Math.ceil((box.clientHeight - top) / H / STEP) * STEP + STEP;
      const f = Math.min(n, Math.max(0, a));
      const t = Math.min(n, Math.max(f + STEP, b));
      const held = document.activeElement?.closest('li[aria-posinset]');
      const k = held && list.contains(held) ? Number(held.getAttribute('aria-posinset')) - 1 : -1;
      if (k >= 0 && (k < f || k >= t)) list.focus({ preventScroll: true });
      from = f;
      to = t;
    };
    measure();
    scroller.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => {
      scroller.removeEventListener('scroll', measure);
      ro.disconnect();
    };
  });

  const still = reduced();
  let first = true;
  $effect(() => {
    if (!follow) return;
    void currentKey;
    void at;
    const behavior = first || still ? 'instant' : 'smooth';
    first = false;
    void tick().then(() => {
      if (at >= 0) list.scrollTo({ top: Math.max(0, at - 1) * H, behavior });
    });
  });
</script>

{#snippet column(key: SortKey, label: string, cls: string)}
  <button
    type="button"
    class="sort {cls}"
    aria-label="{label}{order(key) ? `, sorted ${order(key)}` : ''}"
    title="Sort by {label.toLowerCase()}"
    onclick={() => onsort?.(cycle(key))}
  >
    {#if key === 'duration'}
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    {:else}{label}{/if}
    {#if order(key)}<svg class="arrow" class:desc={sort?.desc} viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>{/if}
  </button>
{/snippet}

{#if onsort}
  <div class="row thead">
    <button type="button" class="sort lead" aria-label="List order" title="List order" onclick={() => onsort(null)}>#</button>
    {@render column('title', 'Title', 't')}
    {@render column('album', 'Album', 'album')}
    {@render column('added', 'Added', 'added')}
    {@render column('duration', 'Duration', 'dur')}
  </div>
{/if}

<ol class="tracks" tabindex="-1" bind:this={list} style:--above="{from * H}px" style:--below="{(tracks.length - to) * H}px">
  {#each rows as t, j (from + j)}
    {@const i = from + j}
    <li
      aria-setsize={tracks.length}
      aria-posinset={i + 1}
      aria-current={String(i === at) as 'true' | 'false'}
      class:played={follow && currentIndex != null && i < currentIndex}
      class:menu-open={menuFor === i && menuOpen()}
    >
      <button type="button" class="row" onclick={(e) => press(e, t, i)} oncontextmenu={(e) => menuAt(e, i)}>
        <span class="lead">
          <span class="num">{i + 1}</span>
          <Icon name="play" class="hover-play" />
          <span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>
        </span>
        <Art path={trackArt(t)} px={104} />
        <span class="meta">
          <span class="t" title={t.title}>{t.title ?? ''}</span>
          <span
            class="a"
            title={t.grandparentTitle}
            data-go={onartist && t.grandparentRatingKey && t.grandparentRatingKey !== here?.artist ? 'artist' : undefined}
          >
            {t.grandparentTitle ?? ''}
          </span>
        </span>
        <span class="album" title={t.parentTitle} data-go={onalbum && t.parentRatingKey && t.parentRatingKey !== here?.album ? 'album' : undefined}>
          {t.parentTitle ?? ''}
        </span>
        <span class="added">{added(t)}</span>
        <span class="dur">{time((t.duration ?? 0) / 1000)}</span>
      </button>
      {#if onmenu}
        <button
          type="button"
          class="more icon-btn"
          tabindex="-1"
          aria-label="More options for {t.title ?? 'this track'}"
          aria-haspopup="menu"
          aria-expanded={menuFor === i && menuOpen()}
          onclick={(e) => menuAt(e, i)}
        >
          <Icon name="more" />
        </button>
      {/if}
    </li>
  {/each}
</ol>
