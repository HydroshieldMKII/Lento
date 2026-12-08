<script lang="ts">
  import { untrack } from 'svelte';
  import { COPY, type Cfg } from '../../api';
  import AudioInfo from './AudioInfo.svelte';

  type Props = {
    cfg: Cfg | null;
    showFormat: boolean;
    onformat: (on: boolean) => void;
    onsave: (c: Cfg) => Promise<string | null>;
    oncancel: (() => void) | null;
  };
  let { cfg, showFormat, onformat, onsave, oncancel }: Props = $props();
  let url = $state(untrack(() => cfg?.url ?? ''));
  let token = $state(untrack(() => cfg?.token ?? ''));
  let busy = $state(false);
  let error = $state('');

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    busy = true;
    error = (await onsave({ url: url.trim(), token: token.trim() })) ?? '';
    busy = false;
  }
</script>

<form class="settings" aria-labelledby="settings-title" onsubmit={submit} oninput={() => (error = '')}>
  <h2 id="settings-title">Plex server</h2>
  {#if !cfg}<p class="help">{COPY.connect[1]}</p>{/if}
  <label>Server URL<input name="url" type="url" placeholder="http://192.168.1.10:32400" required bind:value={url} /></label>
  <label>Plex token<input name="token" type="password" autocomplete="off" required bind:value={token} /></label>
  <p class="help">
    To find your token, open any item in Plex Web, then ⋯ → Get Info → View XML, and copy the <code>X-Plex-Token</code> value from the address bar.
  </p>
  {#if error}<p class="form-error" role="alert">Could not connect: {error}</p>{/if}
  <div class="form-actions">
    {#if oncancel}<button type="button" class="btn ghost" id="cancel" onclick={oncancel}>Cancel</button>{/if}
    <button type="submit" class="btn filled" disabled={busy}>{busy ? 'Connecting…' : 'Save'}</button>
  </div>
</form>

<section class="settings" aria-labelledby="player-title">
  <h2 id="player-title">Player</h2>
  <label class="check"><input type="checkbox" checked={showFormat} onchange={(e) => onformat(e.currentTarget.checked)} />Show audio format</label>
</section>

<AudioInfo />
