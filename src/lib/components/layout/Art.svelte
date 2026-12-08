<script lang="ts">
  import { getContext } from 'svelte';
  import { coverSrc, type Cfg } from '../../api';
  import { reduced } from '../../ui';

  let { path, px, id, fade = 0 }: { path?: string; px: 104 | 328 | 480 | 640; id?: string; fade?: number } = $props();
  const cfg = getContext<() => Cfg | null>('served');
  const src = $derived.by(() => {
    const c = cfg();
    return path && c ? coverSrc(c, path, px) : null;
  });
  const still = reduced();
  const hold = (_: Element, o: { duration: number }) => ({ duration: o.duration, css: (t: number) => `opacity: ${Math.min(1, t * 2)}` });
</script>

<span class="art" {id}>
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
  {#if src}
    {#key src}
      <img
        alt=""
        loading="lazy"
        decoding="async"
        {src}
        class:fading={fade > 0}
        style:--fade={fade ? `${fade}ms` : null}
        onload={(e) => fade && e.currentTarget.classList.add('shown')}
        onerror={(e) => e.currentTarget.remove()}
        out:hold={{ duration: still ? 0 : fade * 2 }}
      />
    {/key}
  {/if}
</span>
