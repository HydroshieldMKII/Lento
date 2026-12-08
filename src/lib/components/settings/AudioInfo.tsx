import { invoke } from '@tauri-apps/api/core';
import { observer } from 'mobx-react-lite';
import { useEffect, useState } from 'react';
import { player } from '../../player/player';

type Info = {
  output: { host: string; device: string; rate: number; channels: number } | null;
  hardware: { name: string; rate: number; format: string; channels: number }[];
  rate_matching: string[];
};

const khz = (hz: number) => `${hz / 1000} kHz`;

function AudioInfo() {
  const [info, setInfo] = useState<Info | null>(null);

  useEffect(() => {
    const read = () => invoke<Info>('audio_info').then(setInfo, () => {});
    void read();
    const id = setInterval(read, 1000);
    return () => clearInterval(id);
  }, []);

  const rate = player.status.rate;
  const codec = (player.track?.Media?.[0]?.audioCodec ?? '').toUpperCase();
  const file = player.track && rate ? `${codec} · ${khz(rate)}` : 'Nothing playing';
  const out = info?.output;
  const hardware = info?.hardware ?? [];
  const matching = info?.rate_matching ?? [];
  const match = (hz: number) => {
    if (!rate) return '';
    return hz === rate ? ' · matches the file' : ' · differs from the file';
  };

  return (
    <section className="settings audio-info" aria-labelledby="audio-title">
      <h2 id="audio-title">Audio</h2>
      <dl>
        <dt>File</dt>
        <dd>{file}</dd>
        <dt>Lento output</dt>
        <dd>{out ? `${khz(out.rate)} · ${out.channels} ch · 32-bit float · ${out.host} · ${out.device}` : 'Closed'}</dd>
        <dt>Hardware</dt>
        {hardware.length ? (
          hardware.map((h, i) => (
            <dd key={i}>
              {h.name}: {khz(h.rate)} · {h.format} · {h.channels} ch{match(h.rate)}
            </dd>
          ))
        ) : (
          <dd>No running device reported</dd>
        )}
        <dt>Rate matching</dt>
        {matching.length ? (
          matching.map((r) => (
            <dd key={r}>
              <code>{r}</code>
            </dd>
          ))
        ) : (
          <dd>Not set</dd>
        )}
      </dl>
    </section>
  );
}

export default observer(AudioInfo);
