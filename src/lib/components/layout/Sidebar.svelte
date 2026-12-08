<script lang="ts">
  import { LABELS } from '../../api';
  import Icon, { type Shape } from './Icon.svelte';

  type Root = keyof typeof LABELS;
  type Props = { root: Root; settings: boolean; inert: boolean; onnav: (r: Root) => void; onsettings: () => void };
  let { root, settings, inert, onnav, onsettings }: Props = $props();
  const c = (cx: number, cy: number, r: number) => ({ cx, cy, r });
  const items: [Root, Shape[]][] = [
    ['search', [c(11, 11, 7), { d: 'm20 20-3.5-3.5' }]],
    ['playlists', [{ d: 'M21 15V6' }, c(18.5, 15.5, 2.5), { d: 'M12 12H3' }, { d: 'M16 6H3' }, { d: 'M12 18H3' }]],
    ['artists', [c(12, 8, 4), { d: 'M4 21a8 8 0 0 1 16 0' }]],
    ['albums', [c(12, 12, 9), c(12, 12, 2.5)]],
    ['recent', [{ d: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z' }, { d: 'M19 16v4M17 18h4' }]],
    ['history', [c(12, 12, 9), { d: 'M12 7v5l3 2' }]],
  ];
</script>

<aside {inert}>
  <div class="brand"><span class="brand-mark" aria-hidden="true"></span><span>Lento</span></div>
  <nav aria-label="Library">
    {#each items as [key, icon] (key)}
      <button
        type="button"
        class="nav"
        aria-label={LABELS[key]}
        title={key === 'search' ? 'Search (/)' : LABELS[key]}
        aria-current={!settings && root === key ? 'page' : undefined}
        onclick={() => onnav(key)}
      >
        <Icon shapes={icon} />
        <span class="label">{LABELS[key]}</span>
      </button>
    {/each}
  </nav>
  <div class="spacer"></div>
  <button type="button" class="nav" id="settings-btn" aria-label="Settings" title="Settings" aria-current={settings ? 'page' : undefined} onclick={onsettings}>
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="3" /><path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
      />
    </svg>
    <span class="label">Settings</span>
  </button>
</aside>
