import { invoke } from '@tauri-apps/api/core';
import { useEffect, useState } from 'react';
import { useApp, usePlayer, usePlayerStore } from '../../app/provider';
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
  const media = usePlayer(trackOf)?.Media?.[0];
  const volume = useApp((s) => (s.muted ? 0 : s.volume));
  const depth = media?.Part?.[0]?.Stream?.find((x) => x.streamType === 2)?.bitDepth;

  const source = [
    media?.audioCodec?.toUpperCase(),
    khz(rate),
    depth && `${depth}-bit`,
    media?.audioChannels && `${media.audioChannels} ch`,
    media?.bitrate && `${media.bitrate} kbps`,
  ];

  const out = info?.output;
  const hardware = info?.hardware ?? [];
  const matching = info?.rate_matching ?? [];

  const pick = (v: string) => {
    setDevice(v);
    writePref('device', v);
    player.getState().setDevice(v || null);
  };

  const off = [...new Set(hardware.filter((h) => h.rate !== rate).map((h) => `${khz(rate)} → ${khz(h.rate)} on ${h.name}`))];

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
        <dt>Source</dt>
        <dd>{media && rate ? source.filter(Boolean).join(' · ') : 'Nothing playing'}</dd>
        <dt>Lento output</dt>
        <dd>{out ? `${khz(out.rate)} · 32-bit float · ${out.channels} ch · ${out.host} · ${out.device}` : 'Closed'}</dd>
        <dt>Hardware</dt>
        {hardware.length ? (
          hardware.map((h, i) => (
            <dd key={i}>
              {h.name}: {khz(h.rate)} · {h.format} · {h.channels} ch
            </dd>
          ))
        ) : (
          <dd>No running device reported</dd>
        )}
        {rate > 0 && hardware.length > 0 && (
          <>
            <dt>Resampling</dt>
            {off.length ? off.map((o) => <dd key={o}>By the system: {o}</dd>) : <dd>None, the hardware runs at the source rate</dd>}
          </>
        )}
        <dt>Volume</dt>
        <dd>{volume === 100 ? '100% · samples unchanged' : `${volume}% · scaled in software`}</dd>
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
