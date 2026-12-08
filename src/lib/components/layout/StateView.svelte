<script lang="ts">
  type Action = { label: string; kind: 'filled' | 'outline'; run: () => void };
  let { line, detail, actions = [] }: { line: string; detail?: string; actions?: Action[] } = $props();
</script>

<div class="state">
  <p class="line">{line}</p>
  {#if detail}<p class="detail">{detail}</p>{/if}
  {#if actions.length}
    <div class="actions">
      {#each actions as a (a.label)}<button type="button" class="btn {a.kind}" onclick={a.run}>{a.label}</button>{/each}
    </div>
  {/if}
</div>
