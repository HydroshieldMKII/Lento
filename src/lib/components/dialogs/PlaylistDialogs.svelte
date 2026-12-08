<script lang="ts">
  import { untrack } from 'svelte';
  import type { Playlist, Track } from '../../api';
  import type { Ask } from '../../app/editor.svelte';
  import Dialog from './Dialog.svelte';

  type Props = {
    ask: Ask;
    onclose: () => void;
    onadd: (p: Playlist | null, tracks: Track[], name: string) => void;
    onrename: (p: Playlist, name: string) => void;
    ondelete: (p: Playlist) => void;
  };
  let { ask, onclose, onadd, onrename, ondelete }: Props = $props();
  let name = $state(untrack(() => (ask.kind === 'rename' ? ask.p.title : '')));
</script>

{#if ask.kind === 'add'}
  {@const tracks = ask.tracks}
  <Dialog title="Add to playlist" {onclose}>
    {#if !ask.lists}
      <p class="dialog-note">Loading playlists…</p>
    {:else if ask.lists.length}
      <div class="dialog-list">
        {#each ask.lists as p (p.ratingKey)}<button type="button" class="dialog-item" title={p.title} onclick={() => onadd(p, tracks, name)}>
            {p.title}
          </button>{/each}
      </div>
    {/if}
    <form
      class="dialog-form"
      onsubmit={(e) => {
        e.preventDefault();
        onadd(null, tracks, name);
      }}
    >
      <label>New playlist<input bind:value={name} placeholder="Name" required /></label>
      <div class="form-actions">
        <button type="button" class="btn ghost" onclick={onclose}>Cancel</button>
        <button type="submit" class="btn filled">Create</button>
      </div>
    </form>
  </Dialog>
{:else if ask.kind === 'rename'}
  {@const p = ask.p}
  <Dialog title="Rename playlist" {onclose}>
    <form
      class="dialog-form"
      onsubmit={(e) => {
        e.preventDefault();
        onrename(p, name);
      }}
    >
      <label>Name<input bind:value={name} required /></label>
      <div class="form-actions">
        <button type="button" class="btn ghost" onclick={onclose}>Cancel</button>
        <button type="submit" class="btn filled">Save</button>
      </div>
    </form>
  </Dialog>
{:else}
  {@const p = ask.p}
  <Dialog title="Delete playlist" {onclose}>
    <p class="dialog-note">Delete “{p.title}” from your Plex server? Its tracks stay in the library.</p>
    <div class="form-actions">
      <button type="button" class="btn ghost" onclick={onclose}>Cancel</button>
      <button type="button" class="btn filled danger" onclick={() => ondelete(p)}>Delete</button>
    </div>
  </Dialog>
{/if}
