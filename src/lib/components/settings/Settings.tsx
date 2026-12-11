import { useRef, useState, type SubmitEvent } from 'react';
import type { Cfg } from '../../api';
import { useApp, useAppStore } from '../../app/provider';
import { readPref, SCALES, writePref, type Theme } from '../../prefs';
import { DETAILS, PULSE_MODES, type Detail, type PulseMode } from '../../pulse';
import { MOD } from '../../ui';
import Icon from '../layout/Icon';
import AudioInfo from './AudioInfo';
import DebugLogs from './DebugLogs';
import SignIn from './SignIn';
import VisualPreview from './VisualPreview';

type Props = {
  cfg: Cfg | null;
  onsave: (c: Cfg) => Promise<string | null>;
};

const STYLE_NAMES: Record<PulseMode, string> = { glow: 'Glow', halo: 'Halo', dots: 'Dots', disc: 'Disc', vhs: 'VHS' };
const DETAIL_NAMES: Record<Detail, string> = { low: 'Low', medium: 'Medium', high: 'High' };

const KEYS = [
  ['Space', 'Play or pause'],
  ['← →', 'Back or ahead 10 seconds'],
  [`${MOD}+← →`, 'Previous or next track'],
  [`${MOD}+↑ ↓`, 'Volume'],
  ['M', 'Mute'],
  ['/', 'Search'],
  ['Alt+← →', 'Go back or forward'],
  ['Alt+↑ ↓', 'Move the focused track in the queue'],
  ['Esc', 'Close Now Playing, the queue or a menu'],
];

export default function Settings({ cfg, onsave }: Props) {
  const [url, setUrl] = useState(cfg?.url ?? readPref('cfg')?.url ?? '');
  const [token, setToken] = useState(cfg?.token ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [style, setStyle] = useState(() => readPref('np-style'));

  const [detail, setDetail] = useState(() => readPref('np-detail'));

  const pickStyle = (m: PulseMode) => {
    setStyle(m);
    writePref('np-style', m);
  };

  const pickDetail = (d: Detail) => {
    setDetail(d);
    writePref('np-detail', d);
  };

  const edits = useRef(0);
  const theme = useApp((s) => s.theme);
  const scale = useApp((s) => s.scale);
  const fmt = useApp((s) => s.fmt);
  const quality = useApp((s) => s.quality);
  const { setTheme, setScale, setFmt, setQuality } = useAppStore().getState();

  async function connect(c: Cfg) {
    const at = edits.current;
    const failed = await onsave(c);

    if (at === edits.current) {
      setSaved(!failed);

      if (!failed) {
        setError('');
        setUrl(c.url);
        setToken(c.token);
      }
    }

    return failed;
  }

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    const at = edits.current;
    const failed = await connect({ url: url.trim(), token: token.trim() });

    if (at === edits.current) setError(failed ?? '');
    setBusy(false);
  }

  return (
    <>
      <form
        className="settings"
        aria-labelledby="settings-title"
        onSubmit={(e) => void submit(e)}
        onInput={() => {
          edits.current++;
          setError('');
          setSaved(false);
        }}
      >
        <h2 id="settings-title">Plex server</h2>
        <SignIn onsave={connect} onstart={() => setSaved(false)} />
        <p className={saved ? 'help form-ok' : 'help'} role="status">
          {saved ? (
            <>
              <Icon name="check" />
              Connection successful
            </>
          ) : (
            'Or enter the address and token yourself.'
          )}
        </p>
        <label>
          Server URL
          <input name="url" type="url" placeholder="http://192.168.1.10:32400" required value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label>
          Plex token
          <input name="token" type="password" autoComplete="off" required value={token} onChange={(e) => setToken(e.target.value)} />
        </label>
        <p className="help">
          To find your token, open any item in Plex Web, then ⋯ → Get Info → View XML, and copy the <code>X-Plex-Token</code> value from the address bar.
        </p>
        {error && (
          <p className="form-error" role="alert">
            Could not connect: {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="btn outline" disabled={busy} aria-busy={busy}>
            {busy ? 'Connecting…' : 'Save'}
          </button>
        </div>
      </form>
      <section className="settings" aria-labelledby="look-title">
        <h2 id="look-title">Appearance</h2>
        <label className="pref">
          Theme
          <select className="filter sort-by" value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
            <option value="auto">Automatic</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <label className="pref">
          Scale
          <select className="filter sort-by" value={scale} onChange={(e) => setScale(Number(e.target.value))}>
            {SCALES.map((s) => (
              <option key={s} value={s}>
                {s * 100}%
              </option>
            ))}
          </select>
        </label>
        <label className="pref">
          Now playing visual
          <select className="filter sort-by" value={style} onChange={(e) => pickStyle(e.target.value as PulseMode)}>
            {PULSE_MODES.map((m) => (
              <option key={m} value={m}>
                {STYLE_NAMES[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="pref">
          Visual detail
          <select className="filter sort-by" value={detail} onChange={(e) => pickDetail(e.target.value as Detail)}>
            {DETAILS.map((d) => (
              <option key={d} value={d}>
                {DETAIL_NAMES[d]}
              </option>
            ))}
          </select>
        </label>
        <VisualPreview mode={style} detail={detail} />
        <label className="pref check">
          Show audio format
          <input type="checkbox" checked={fmt} onChange={(e) => setFmt(e.currentTarget.checked)} />
        </label>
        <label className="pref check">
          Show quality in track lists
          <input type="checkbox" checked={quality} onChange={(e) => setQuality(e.currentTarget.checked)} />
        </label>
      </section>
      <section className="settings" aria-labelledby="keys-title">
        <h2 id="keys-title">Keyboard</h2>
        <dl className="keys-list">
          {KEYS.map(([keys, what]) => (
            <div key={what}>
              <dt>{keys}</dt>
              <dd>{what}</dd>
            </div>
          ))}
        </dl>
      </section>
      <AudioInfo />
      <DebugLogs />
      {import.meta.env.VITE_BUILD && (
        <div className="settings">
          <p className="help">Build {import.meta.env.VITE_BUILD}</p>
        </div>
      )}
    </>
  );
}
