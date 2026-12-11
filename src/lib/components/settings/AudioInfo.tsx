import { invoke } from '@tauri-apps/api/core';
import { khz } from '../../api';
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

const short = (s: string) => {
  const c = Array.from(new Intl.Segmenter().segment(s), (g) => g.segment);

  return c.length > 40 ? `${c.slice(0, 26).join('')}…${c.slice(-13).join('')}` : s;
};

export default function AudioInfo() {
  const [info, setInfo] = useState<Info | null>(null);
  const [devices, setDevices] = useState<Device[] | null>(null);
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

  const sent = out?.rate ?? rate;
  const ours = out && rate && out.rate !== rate ? `${khz(rate)} → ${khz(out.rate)}` : '';
  const off = [...new Set(hardware.filter((h) => h.rate !== sent).map((h) => `${khz(sent)} → ${khz(h.rate)} on ${h.name}`))];

  return (
    <section className="settings audio-info" aria-labelledby="audio-title">
      <h2 id="audio-title">Audio</h2>
      <label className="pref">
        Output device
        <select
          className="filter sort-by"
          value={device}
          title={devices?.find((d) => d.id === device)?.name ?? (device ? (devices ? `${device} (unavailable)` : device) : 'System default')}
          onChange={(e) => pick(e.target.value)}
        >
          <option value="">System default</option>
          {device && !devices?.some((d) => d.id === device) && <option value={device}>{short(devices ? `${device} (unavailable)` : device)}</option>}
          {devices?.map((d) => (
            <option key={d.id} value={d.id}>
              {short(d.name)}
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
        {rate > 0 && (hardware.length > 0 || ours) && (
          <>
            <dt>Resampling</dt>
            {ours && <dd>By Lento: {ours}</dd>}
            {off.map((o) => (
              <dd key={o}>By the system: {o}</dd>
            ))}
            {!ours && !off.length && <dd>None, the hardware runs at the source rate</dd>}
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
