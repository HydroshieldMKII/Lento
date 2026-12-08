<script lang="ts">
  import { onMount, type Snippet } from 'svelte';

  let { title, onclose, children }: { title: string; onclose: () => void; children: Snippet } = $props();
  let el: HTMLDialogElement;
  onMount(() => {
    const opener = document.activeElement as HTMLElement | null;
    el.showModal();
    el.querySelector('input')?.select();
    return () => opener?.isConnected && opener.focus();
  });
</script>

<dialog class="dialog" bind:this={el} aria-labelledby="dialog-title" {onclose}>
  <h2 id="dialog-title">{title}</h2>
  {@render children()}
</dialog>
