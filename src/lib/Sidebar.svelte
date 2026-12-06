<script lang="ts">
  import type { View } from './plex';

  type Props = { view: View; settings: boolean; inert: boolean; onnav: (v: View) => void; onsettings: () => void };
  let { view, settings, inert, onnav, onsettings }: Props = $props();
</script>

<aside {inert}>
  <div class="brand"><span class="brand-mark" aria-hidden="true"></span><span>Lento</span></div>
  <nav aria-label="Library">
    <button class="nav" aria-label="Playlists" aria-pressed={!settings && view === 'playlists'} onclick={() => onnav('playlists')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15V6" /><circle cx="18.5" cy="15.5" r="2.5" /><path d="M12 12H3" /><path d="M16 6H3" /><path d="M12 18H3" /></svg>
      <span class="label">Playlists</span>
    </button>
    <button class="nav" aria-label="Recently added" aria-pressed={!settings && view === 'recent'} onclick={() => onnav('recent')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z" /><path d="M19 16v4M17 18h4" /></svg>
      <span class="label">Recently added</span>
    </button>
    <button class="nav" aria-label="History" aria-pressed={!settings && view === 'history'} onclick={() => onnav('history')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      <span class="label">History</span>
    </button>
  </nav>
  <div class="spacer"></div>
  <button class="nav" id="settings-btn" aria-label="Settings" aria-pressed={settings} onclick={onsettings}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
    <span class="label">Settings</span>
  </button>
</aside>
