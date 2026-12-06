<script lang="ts">
  import { getContext } from 'svelte';
  import { coverSrc, type Cfg } from './plex';

  let { path, px, id }: { path?: string; px: 104 | 328 | 640; id?: string } = $props();
  const cfg = getContext<() => Cfg | null>('cfg');
  const src = $derived.by(() => {
    const c = cfg();
    return path && c ? coverSrc(c, path, px) : null;
  });
</script>

<!-- The webview loads, caches and decodes covers itself; lazy loading keeps off-screen rows idle. -->
<span class="art" {id}>
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
  {#if src}
    {#key src}
      <img alt="" loading="lazy" decoding="async" {src} onerror={(e) => e.currentTarget.remove()} />
    {/key}
  {/if}
</span>
