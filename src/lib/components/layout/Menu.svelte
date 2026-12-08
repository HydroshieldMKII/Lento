<script lang="ts">
  import { onMount } from 'svelte';
  import type { MenuItem } from '../../ui';

  type Props = { x: number; y: number; items: MenuItem[]; onclose: () => void };
  let { x, y, items, onclose }: Props = $props();
  let el: HTMLDivElement;

  onMount(() => {
    const opener = document.activeElement as HTMLElement | null;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
    el.querySelector('button')?.focus();
    const away = (e: PointerEvent) => {
      if (el.contains(e.target as Node)) return;
      if (e.target instanceof Element && e.target.closest('[aria-expanded="true"]')) {
        const ac = new AbortController();
        addEventListener('click', (c) => c.stopPropagation(), { capture: true, signal: ac.signal });
        addEventListener('pointerup', () => setTimeout(() => ac.abort()), { capture: true, once: true });
      }
      onclose();
    };
    const wheel = (e: WheelEvent) => el.contains(e.target as Node) || onclose();
    addEventListener('pointerdown', away, true);
    addEventListener('wheel', wheel, { capture: true, passive: true });
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('wheel', wheel, true);
      if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
    };
  });

  function onkeydown(e: KeyboardEvent) {
    const all = [...el.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    const step = e.key === 'ArrowDown' ? 1 : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') all[i < 0 ? (step > 0 ? 0 : all.length - 1) : (i + step + all.length) % all.length]?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') onclose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<div class="menu" role="menu" tabindex="-1" bind:this={el} {onkeydown} style:left="{x}px" style:top="{y}px">
  {#each items as it (it.label)}
    <button
      type="button"
      role="menuitem"
      class:danger={it.danger}
      onclick={() => {
        onclose();
        it.run();
      }}
    >
      {it.label}
    </button>
  {/each}
</div>
