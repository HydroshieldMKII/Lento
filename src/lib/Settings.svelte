<script lang="ts">
  import { untrack } from 'svelte';
  import type { Cfg } from './plex';

  type Props = { cfg: Cfg | null; onsave: (c: Cfg) => void; oncancel: (() => void) | null };
  let { cfg, onsave, oncancel }: Props = $props();
  // the form starts from the saved values each time the page opens
  let url = $state(untrack(() => cfg?.url ?? ''));
  let token = $state(untrack(() => cfg?.token ?? ''));

  function submit(e: SubmitEvent) {
    e.preventDefault();
    onsave({ url: url.trim(), token: token.trim() });
  }
</script>

<form class="settings" aria-labelledby="settings-title" onsubmit={submit}>
  <h2 id="settings-title">Plex server</h2>
  <label>Server URL<input name="url" type="url" placeholder="http://192.168.1.10:32400" required bind:value={url} /></label>
  <label>Plex token<input name="token" type="password" autocomplete="off" required bind:value={token} /></label>
  <p class="help">To find your token, open any item in Plex Web, then ⋯ → Get Info → View XML, and copy the <code>X-Plex-Token</code> value from the address bar.</p>
  <div class="form-actions">
    {#if oncancel}<button type="button" class="btn ghost" id="cancel" onclick={oncancel}>Cancel</button>{/if}
    <button type="submit" class="btn filled">Save</button>
  </div>
</form>
