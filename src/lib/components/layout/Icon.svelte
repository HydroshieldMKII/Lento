<script lang="ts" module>
  export type Shape = { d: string } | { cx: number; cy: number; r: number };
</script>

<script lang="ts">
  const marks: Record<'play' | 'more' | 'close', Shape[]> = {
    play: [{ d: 'M8 5.3v13.4a1 1 0 0 0 1.5.86l11-6.7a1 1 0 0 0 0-1.72l-11-6.7A1 1 0 0 0 8 5.3z' }],
    more: [
      { cx: 5, cy: 12, r: 1.8 },
      { cx: 12, cy: 12, r: 1.8 },
      { cx: 19, cy: 12, r: 1.8 },
    ],
    close: [{ d: 'M18 6 6 18M6 6l12 12' }],
  };
  let { name, shapes, class: cls = '' }: { name?: keyof typeof marks; shapes?: Shape[]; class?: string } = $props();
  const drawn = $derived(shapes ?? (name ? marks[name] : []));
</script>

<svg class={[name && name !== 'close' && 'solid', cls]} viewBox="0 0 24 24" aria-hidden="true">
  {#each drawn as s, i (i)}
    {#if 'd' in s}<path d={s.d} />{:else}<circle cx={s.cx} cy={s.cy} r={s.r} />{/if}
  {/each}
</svg>
