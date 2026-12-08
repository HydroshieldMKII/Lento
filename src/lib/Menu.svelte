<script lang="ts">
  import { onMount } from 'svelte';

  export type Item = { label: string; run: () => void; danger?: boolean };
  type Props = { x: number; y: number; items: Item[]; onclose: () => void };
  let { x, y, items, onclose }: Props = $props();
  let el: HTMLDivElement;

  onMount(() => {
    const opener = document.activeElement as HTMLElement | null;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
    el.querySelector('button')?.focus();
    const away = (e: PointerEvent) => !el.contains(e.target as Node) && onclose();
    addEventListener('pointerdown', away, true);
    return () => {
      removeEventListener('pointerdown', away, true);
      if (document.activeElement === document.body) opener?.focus();
    };
  });

  function onkeydown(e: KeyboardEvent) {
    const all = [...el.querySelectorAll('button')];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length].focus();
    else if (e.key === 'Escape' || e.key === 'Tab') onclose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<div class="menu" role="menu" tabindex="-1" bind:this={el} {onkeydown} style:left="{x}px" style:top="{y}px">
  {#each items as it (it.label)}
    <button role="menuitem" class:danger={it.danger} onclick={() => (onclose(), it.run())}>{it.label}</button>
  {/each}
</div>
