<script lang="ts">
  import { getContext } from 'svelte';
  import { artUrl, lazy } from './art';
  import type { Cfg } from './plex';

  let { path, px, id }: { path?: string; px: 104 | 328; id?: string } = $props();
  const cfg = getContext<() => Cfg | null>('cfg');
  let visible = $state(false);
  let src = $state<string | null>(null);

  $effect(() => {
    src = null;
    const c = cfg();
    if (!visible || !path || !c) return;
    let live = true; // a late reply for a previous cover must not paint over this one
    artUrl(c, path, px).then((u) => live && (src = u), () => {});
    return () => (live = false);
  });
</script>

<span class="art" {id} use:lazy={() => (visible = true)}>
  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l12-2v13" /><circle cx="6" cy="18" r="3" /><circle cx="18" cy="16" r="3" /></svg>
  {#if src}<img alt="" {src} />{/if}
</span>
