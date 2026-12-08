<script lang="ts">
  let { cards }: { cards: boolean } = $props();
  const rows = Array.from({ length: 8 }, (_, i) => i);
</script>

{#if cards}
  <ul class="grid skeleton" aria-hidden="true">
    {#each rows as i (i)}
      <li>
        <div class="card"><span class="art skel"></span><span class="skel bar" style="width:70%"></span><span class="skel bar" style="width:35%"></span></div>
      </li>
    {/each}
  </ul>
{:else}
  <ol class="tracks skeleton" aria-hidden="true">
    {#each rows as i (i)}
      <li>
        <div class="row">
          <span></span><span class="art skel"></span>
          <span class="meta"><span class="skel bar" style="width:{55 - i * 3}%"></span><span class="skel bar" style="width:30%"></span></span>
          <span class="album"><span class="skel bar" style="width:45%"></span></span><span></span>
        </div>
      </li>
    {/each}
  </ol>
{/if}
