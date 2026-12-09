import { useState, type SubmitEvent } from 'react';
import { COPY, type Cfg } from '../../api';
import { useApp, useAppStore } from '../../app/provider';
import { readPref, type Theme } from '../../prefs';
import AudioInfo from './AudioInfo';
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
  const theme = useApp((s) => s.theme);
  const { setTheme } = useAppStore().getState();

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    setBusy(true);
    setError((await onsave({ url: url.trim(), token: token.trim() })) ?? '');
    setBusy(false);
  }

  return (
    <>
      <form className="settings" aria-labelledby="settings-title" onSubmit={(e) => void submit(e)} onInput={() => setError('')}>
        <h2 id="settings-title">Plex server</h2>
        {!cfg && <p className="help">{COPY.connect[1]}</p>}
        <SignIn onsave={onsave} />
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
        <label className="pref check">
          Show audio format
          <input type="checkbox" checked={showFormat} onChange={(e) => onformat(e.currentTarget.checked)} />
        </label>
      </section>
      <AudioInfo />
      {import.meta.env.VITE_BUILD && (
        <div className="settings">
          <p className="help">Build {import.meta.env.VITE_BUILD}</p>
        </div>
      )}
    </>
  );
}
