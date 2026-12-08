<script lang="ts">
  import { getContext, tick } from 'svelte';
  import Art from './Art.svelte';
  import Icon from './Icon.svelte';
  import { added, time, trackArt, type Sort, type SortKey, type Track } from './plex';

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

  const at = $derived(currentIndex != null && tracks[currentIndex]?.ratingKey === currentKey ? currentIndex : currentKey == null ? -1 : tracks.findIndex((t) => t.ratingKey === currentKey));

  let list: HTMLOListElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let first = true;
  $effect(() => {
    if (!follow) return;
    void currentKey;
    const behavior = first || reduced ? 'instant' : 'smooth';
    first = false;
    tick().then(() => {
      const row = list?.querySelector('[aria-current="true"]');
      if (!row) return;
      const el = (row.previousElementSibling ?? row) as HTMLElement;
      list.scrollTo({ top: el.offsetTop - (el.offsetParent === list ? 0 : list.offsetTop), behavior });
    });
  });
</script>

{#snippet column(key: SortKey, label: string, cls: string)}
  <button class="sort {cls}" aria-label="{label}{order(key) ? `, sorted ${order(key)}` : ''}" title="Sort by {label.toLowerCase()}" onclick={() => onsort?.(cycle(key))}>
    {#if key === 'duration'}
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    {:else}{label}{/if}
    {#if order(key)}<svg class="arrow" class:desc={sort?.desc} viewBox="0 0 24 24" aria-hidden="true"><path d="m6 15 6-6 6 6" /></svg>{/if}
  </button>
{/snippet}

{#if onsort}
  <div class="row thead">
    <button class="sort lead" aria-label="List order" title="List order" onclick={() => onsort(null)}>#</button>
    {@render column('title', 'Title', 't')}
    {@render column('album', 'Album', 'album')}
    {@render column('added', 'Added', 'added')}
    {@render column('duration', 'Duration', 'dur')}
  </div>
{/if}

<ol class="tracks" bind:this={list}>
  {#each tracks as t, i (i)}
    <li aria-current={String(i === at) as 'true' | 'false'} class:played={follow && currentIndex != null && i < currentIndex} class:menu-open={menuFor === i && menuOpen()}>
      <button class="row" onclick={(e) => press(e, t, i)} oncontextmenu={(e) => menuAt(e, i)}>
        <span class="lead">
          <span class="num">{i + 1}</span>
          <Icon name="play" class="hover-play" />
          <span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>
        </span>
        <Art path={trackArt(t)} px={104} />
        <span class="meta">
          <span class="t" title={t.title}>{t.title ?? ''}</span>
          <span class="a" title={t.grandparentTitle} data-go={onartist && t.grandparentRatingKey && t.grandparentRatingKey !== here?.artist ? 'artist' : undefined}>{t.grandparentTitle ?? ''}</span>
        </span>
        <span class="album" title={t.parentTitle} data-go={onalbum && t.parentRatingKey && t.parentRatingKey !== here?.album ? 'album' : undefined}>{t.parentTitle ?? ''}</span>
        <span class="added">{added(t)}</span>
        <span class="dur">{time((t.duration ?? 0) / 1000)}</span>
      </button>
      {#if onmenu}
        <button class="more icon-btn" tabindex="-1" aria-label="More options for {t.title ?? 'this track'}" onclick={(e) => menuAt(e, i)}>
          <Icon name="more" />
        </button>
      {/if}
    </li>
  {/each}
</ol>
