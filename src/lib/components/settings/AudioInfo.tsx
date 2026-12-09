import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { usePlayer, usePlayerStore } from '../../app/provider';
import { trackOf } from '../../player/player';
import { readPref, writePref } from '../../prefs';

type Info = {
  output: { host: string; device: string; rate: number; channels: number } | null;
  hardware: { name: string; rate: number; format: string; channels: number }[];
  rate_matching: string[];
};

type Device = { id: string; name: string };

const khz = (hz: number) => `${hz / 1000} kHz`;

export default function AudioInfo() {
  const [info, setInfo] = useState<Info | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [device, setDevice] = useState(readPref('device'));
  const player = usePlayerStore();

  useEffect(() => {
    invoke<Device[]>('audio_devices').then(
      (d) => setDevices(Array.isArray(d) ? d : []),
      () => {},
    );
  }, []);

  useEffect(() => {
    const read = () => invoke<Info>('audio_info').then(setInfo, () => {});

    void read();
    const id = setInterval(read, 1000);

    return () => clearInterval(id);
  }, []);

  const rate = usePlayer((s) => s.status.rate);
  const track = usePlayer(trackOf);
  const codec = (track?.Media?.[0]?.audioCodec ?? '').toUpperCase();
  const file = track && rate ? `${codec} · ${khz(rate)}` : 'Nothing playing';
  const out = info?.output;
  const hardware = info?.hardware ?? [];
  const matching = info?.rate_matching ?? [];

  const pick = (v: string) => {
    setDevice(v);
    writePref('device', v);
    player.getState().setDevice(v || null);
  };

  const match = (hz: number) => {
    if (!rate) return '';

    return hz === rate ? ' · matches the file' : ' · differs from the file';
  };

  return (
    <section className="settings audio-info" aria-labelledby="audio-title">
      <h2 id="audio-title">Audio</h2>
      <label className="pref">
        Output device
        <select className="filter sort-by" value={device} onChange={(e) => pick(e.target.value)}>
          <option value="">System default</option>
          {device && !devices.some((d) => d.id === device) && <option value={device}>{device} (unavailable)</option>}
          {devices.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </label>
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
