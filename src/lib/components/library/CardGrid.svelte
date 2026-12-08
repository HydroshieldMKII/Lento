<script lang="ts" generics="T">
  import { getContext } from 'svelte';
  import Art from '../layout/Art.svelte';
  import Icon from '../layout/Icon.svelte';
  import { fold, type Card } from '../../api';

  type Props = {
    items: T[];
    card: (x: T) => Card;
    noun: string;
    onopen: (x: T) => void;
    onplay: (x: T) => void;
    onmenu?: (x: T, px: number, py: number) => void;
    query?: string;
  };
  let { items, card, noun, onopen, onplay, onmenu, query = '' }: Props = $props();
  const menuOpen = getContext<() => boolean>('menuOpen');
  let menuFor = $state<string | null>(null);
  $effect(() => {
    if (!menuOpen()) menuFor = null;
  });
  const ask = (x: T, key: string, px: number, py: number) => ((menuFor = key), onmenu?.(x, px, py));

  const px = devicePixelRatio > 1.5 ? 480 : 328;
  const cards = $derived(
    items.map((x) => {
      const c = card(x);
      return { x, c, f: fold(c.title) };
    }),
  );
  const shown = $derived.by(() => {
    const q = fold(query.trim());
    return q ? cards.filter(({ f }) => f.includes(q)) : cards;
  });

  let grid = $state<HTMLElement>();
  let cols = $state(0);
  let row = $state(0);
  const sizeChunks = (ul: HTMLElement) => {
    const measure = () => {
      const h = ul.firstElementChild?.getBoundingClientRect().height;
      if (h) row = h;
      grid?.style.setProperty('--chunk', `${ul.getBoundingClientRect().height - 12}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(ul);
    return () => ro.disconnect();
  };
  $effect(() => {
    const g = grid;
    if (!g) return;
    const measure = () => (cols = getComputedStyle(g).gridTemplateColumns.split(' ').length);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(g);
    return () => ro.disconnect();
  });
  const live = $state<Record<number, boolean>>({});
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let io: IntersectionObserver | undefined;
  const drop = (k: number, ul: HTMLElement) =>
    timers.set(
      k,
      setTimeout(() => {
        timers.delete(k);
        if (ul.contains(document.activeElement)) drop(k, ul);
        else live[k] = false;
      }, 1500),
    );
  const watch = (k: number) => (ul: HTMLElement) => {
    io ??= new IntersectionObserver(
      (es) => {
        for (const { target, isIntersecting } of es) {
          const i = Number((target as HTMLElement).dataset.k);
          clearTimeout(timers.get(i));
          timers.delete(i);
          if (isIntersecting) live[i] = true;
          else if (live[i]) drop(i, target as HTMLElement);
        }
      },
      { root: ul.closest('main'), rootMargin: '100% 0px' },
    );
    ul.dataset.k = String(k);
    io.observe(ul);
    return () => {
      io?.unobserve(ul);
      clearTimeout(timers.get(k));
      timers.delete(k);
      live[k] = false;
    };
  };
  $effect(() => () => {
    io?.disconnect();
    timers.forEach(clearTimeout);
  });
  const chunks = $derived.by(() => {
    const n = cols * 32;
    return cols ? Array.from({ length: Math.ceil(shown.length / n) }, (_, i) => shown.slice(i * n, (i + 1) * n)) : [];
  });
</script>

<p class="grid-empty" role="status">{shown.length ? '' : `No ${noun} match “${query.trim()}”`}</p>
{#if shown.length}
  <div class="grid" bind:this={grid}>
    {#each chunks as chunk, k (k)}
      <ul {@attach watch(k)} {@attach k ? undefined : sizeChunks}>
        {#each chunk as { x, c } (c.key)}
          {#if !k || live[k]}
            <li class:menu-open={menuFor === c.key && menuOpen()}>
              <button
                type="button"
                class="card"
                class:round={c.round}
                onclick={() => onopen(x)}
                oncontextmenu={(e) => {
                  if (!onmenu) return;
                  e.preventDefault();
                  const r = e.currentTarget.getBoundingClientRect();
                  ask(x, c.key, e.clientX || r.left + 24, e.clientY || r.top + 24);
                }}
              >
                <Art path={c.thumb} {px} />
                <span class="t" title={c.title}>{c.title}</span>
                <span class="a">{c.sub}</span>
              </button>
              {#if onmenu}
                <button
                  type="button"
                  class="icon-btn card-more"
                  aria-label="More options for {c.title}"
                  aria-haspopup="menu"
                  aria-expanded={menuFor === c.key && menuOpen()}
                  onclick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    ask(x, c.key, r.left, r.bottom + 4);
                  }}
                >
                  <Icon name="more" />
                </button>
              {/if}
              <button type="button" class="card-play" aria-label="Play {c.title}" onclick={() => onplay(x)}>
                <Icon name="play" />
              </button>
            </li>
          {:else}
            <li aria-hidden="true" style:height="{row}px"></li>
          {/if}
        {/each}
      </ul>
    {/each}
  </div>
{/if}
