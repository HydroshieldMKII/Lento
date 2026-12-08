<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { player } from '../../player/player.svelte';

  type Info = {
    output: { host: string; device: string; rate: number; channels: number } | null;
    hardware: { name: string; rate: number; format: string; channels: number }[];
    rate_matching: string[];
  };
  let info = $state.raw<Info | null>(null);
  $effect(() => {
    const read = () =>
      invoke<Info>('audio_info').then(
        (i) => (info = i),
        () => {},
      );
    void read();
    const id = setInterval(read, 1000);
    return () => clearInterval(id);
  });
  const khz = (hz: number) => `${hz / 1000} kHz`;
  const file = $derived(
    player.track && player.status.rate ? `${(player.track.Media?.[0]?.audioCodec ?? '').toUpperCase()} · ${khz(player.status.rate)}` : 'Nothing playing',
  );
</script>

<section class="settings audio-info" aria-labelledby="audio-title">
  <h2 id="audio-title">Audio</h2>
  <dl>
    <dt>File</dt>
    <dd>{file}</dd>
    <dt>Lento output</dt>
    <dd>{info?.output ? `${khz(info.output.rate)} · ${info.output.channels} ch · 32-bit float · ${info.output.host} · ${info.output.device}` : 'Closed'}</dd>
    <dt>Hardware</dt>
    {#each info?.hardware ?? [] as h (h.name)}
      <dd>
        {h.name}: {khz(h.rate)} · {h.format} · {h.channels} ch{player.status.rate
          ? h.rate === player.status.rate
            ? ' · matches the file'
            : ' · differs from the file'
          : ''}
      </dd>
    {:else}
      <dd>No running device reported</dd>
    {/each}
    <dt>Rate matching</dt>
    {#each info?.rate_matching ?? [] as r (r)}<dd><code>{r}</code></dd>{:else}<dd>Not set</dd>{/each}
  </dl>
</section>
