<script lang="ts">
  import type { View } from './plex';

  let { view, host, onnav, onserver }: { view: View; host: string; onnav: (v: View) => void; onserver: () => void } = $props();
</script>

<aside>
  <div class="brand"><span class="brand-mark" aria-hidden="true"></span><span>Tonearm</span></div>
  <nav aria-label="Library">
    <button class="nav" aria-label="Playlists" aria-pressed={view === 'playlists'} onclick={() => onnav('playlists')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15V6" /><circle cx="18.5" cy="15.5" r="2.5" /><path d="M12 12H3" /><path d="M16 6H3" /><path d="M12 18H3" /></svg>
      <span class="label">Playlists</span>
    </button>
    <button class="nav" aria-label="Recently added" aria-pressed={view === 'recent'} onclick={() => onnav('recent')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z" /><path d="M19 16v4M17 18h4" /></svg>
      <span class="label">Recently added</span>
    </button>
    <button class="nav" aria-label="History" aria-pressed={view === 'history'} onclick={() => onnav('history')}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      <span class="label">History</span>
    </button>
  </nav>
  <div class="spacer"></div>
  <button class="nav" id="server-btn" aria-label="Server settings" onclick={onserver}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="7" rx="2" /><rect x="3" y="13" width="18" height="7" rx="2" /><path d="M7 7.5h.01M7 16.5h.01" /></svg>
    <span class="label"><span>Server</span><small id="server-host">{host}</small></span>
  </button>
</aside>
