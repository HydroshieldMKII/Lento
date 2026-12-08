<script lang="ts">
  import { LABELS } from './plex';

  type Root = keyof typeof LABELS;
  type Props = { root: Root; settings: boolean; inert: boolean; onnav: (r: Root) => void; onsettings: () => void };
  let { root, settings, inert, onnav, onsettings }: Props = $props();
  const items: [Root, string][] = [
    ['search', '<circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />'],
    ['playlists', '<path d="M21 15V6" /><circle cx="18.5" cy="15.5" r="2.5" /><path d="M12 12H3" /><path d="M16 6H3" /><path d="M12 18H3" />'],
    ['artists', '<circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" />'],
    ['albums', '<circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.5" />'],
    ['recent', '<path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z" /><path d="M19 16v4M17 18h4" />'],
    ['history', '<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />'],
  ];
</script>

<aside {inert}>
  <div class="brand"><span class="brand-mark" aria-hidden="true"></span><span>Lento</span></div>
  <nav aria-label="Library">
    {#each items as [key, icon] (key)}
      <button class="nav" aria-label={LABELS[key]} title={key === 'search' ? 'Search (/)' : LABELS[key]} aria-current={!settings && root === key ? 'page' : undefined} onclick={() => onnav(key)}>
        <svg viewBox="0 0 24 24" aria-hidden="true">{@html icon}</svg>
        <span class="label">{LABELS[key]}</span>
      </button>
    {/each}
  </nav>
  <div class="spacer"></div>
  <button class="nav" id="settings-btn" aria-label="Settings" title="Settings" aria-current={settings ? 'page' : undefined} onclick={onsettings}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
    <span class="label">Settings</span>
  </button>
</aside>
