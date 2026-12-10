import { useRef, useState, type SubmitEvent } from 'react';
import { COPY, type Cfg } from '../../api';
import { useApp, useAppStore } from '../../app/provider';
import { readPref, SCALES, type Theme } from '../../prefs';
import Icon from '../layout/Icon';
import AudioInfo from './AudioInfo';
import DebugLogs from './DebugLogs';
import SignIn from './SignIn';

type Props = {
  cfg: Cfg | null;
  showFormat: boolean;
  onformat: (on: boolean) => void;
  onsave: (c: Cfg) => Promise<string | null>;
};

export default function Settings({ cfg, showFormat, onformat, onsave }: Props) {
  const [url, setUrl] = useState(cfg?.url ?? readPref('cfg')?.url ?? '');
  const [token, setToken] = useState(cfg?.token ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const edits = useRef(0);
  const theme = useApp((s) => s.theme);
  const scale = useApp((s) => s.scale);
  const { setTheme, setScale } = useAppStore().getState();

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
        {!cfg && <p className="help">{COPY.connect[1]}</p>}
        <SignIn onsave={connect} onstart={() => setSaved(false)} />
        <p className="form-ok" role="status">
          {saved && (
            <>
              <Icon name="check" />
              Connection successful
            </>
          )}
        </p>
        <p className="help">Or enter the address and token yourself.</p>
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
          <button type="submit" className="btn filled" disabled={busy}>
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
        <label className="pref check">
          Show audio format
          <input type="checkbox" checked={showFormat} onChange={(e) => onformat(e.currentTarget.checked)} />
        </label>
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
