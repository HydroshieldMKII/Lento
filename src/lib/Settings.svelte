<script lang="ts">
  import type { Cfg } from './plex';

  let { open, cfg, onsave, onclose }: { open: boolean; cfg: Cfg | null; onsave: (c: Cfg) => void; onclose: () => void } = $props();
  let dialog: HTMLDialogElement;
  let url = $state('');
  let token = $state('');

  $effect(() => {
    if (open && !dialog.open) {
      url = cfg?.url ?? '';
      token = cfg?.token ?? '';
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  });

  function submit(e: SubmitEvent) {
    e.preventDefault();
    onsave({ url: url.trim(), token: token.trim() });
  }
</script>

<dialog id="settings" aria-labelledby="settings-title" bind:this={dialog} onclose={onclose}>
  <form onsubmit={submit}>
    <h2 id="settings-title">Plex server</h2>
    <label>Server URL<input name="url" type="url" placeholder="http://192.168.1.10:32400" required bind:value={url} /></label>
    <label>Plex token<input name="token" type="password" autocomplete="off" required bind:value={token} /></label>
    <p class="help">To find your token, open any item in Plex Web, then ⋯ → Get Info → View XML, and copy the <code>X-Plex-Token</code> value from the address bar.</p>
    <div class="dialog-actions">
      <button type="button" class="btn ghost" id="cancel" onclick={onclose}>Cancel</button>
      <button type="submit" class="btn filled">Save</button>
    </div>
  </form>
</dialog>
