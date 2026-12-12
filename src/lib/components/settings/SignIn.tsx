import { useEffect, useRef, useState } from 'react';
import { checkSignIn, startSignIn, type Cfg, type Pin, type Server } from '../../api';

type Phase =
  | { at: 'idle' }
  | { at: 'waiting'; pin: Pin; trouble?: string }
  | { at: 'choosing'; servers: Server[] }
  | { at: 'connecting'; name: string }
  | { at: 'error'; text: string };

const EVERY = 2000;
const GIVE_UP = 5 * 60 * 1000;
const now = () => Date.now();
const refused = (error: string) => /answered 40[134]|answered 410|not a sign-in code/.test(error);

type Props = { onsave: (c: Cfg) => Promise<string | null | undefined>; oncancel: () => void; onstart: () => void };

export default function SignIn({ onsave, oncancel, onstart }: Props) {
  const [phase, setPhase] = useState<Phase>({ at: 'idle' });
  const [starting, setStarting] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const flow = useRef<AbortController>(undefined);

  const stop = () => {
    flow.current?.abort();
    clearTimeout(timer.current);
  };

  const begin = () => {
    stop();
    flow.current = new AbortController();

    return flow.current.signal;
  };

  useEffect(() => stop, []);

  async function connect(server: Server) {
    const signal = begin();

    setPhase({ at: 'connecting', name: server.name });
    let last = 'it has no secure address';

    for (const url of server.uris) {
      last = (await onsave({ url, token: server.token })) ?? '';
      if (signal.aborted) return;

      if (!last) {
        setPhase({ at: 'idle' });

        return;
      }
    }

    setPhase({ at: 'error', text: `Could not reach ${server.name}: ${last}` });
  }

  function found(servers: Server[]) {
    if (!servers.length) setPhase({ at: 'error', text: 'No Plex server found on this account' });
    else if (servers[0] && servers.length === 1) void connect(servers[0]);
    else setPhase({ at: 'choosing', servers });
  }

  function poll(pin: Pin, signal: AbortSignal, until: number, failed = '') {
    timer.current = setTimeout(async () => {
      if (now() >= until) {
        setPhase({ at: 'error', text: failed ? `Sign-in failed: ${failed}` : 'Sign-in timed out' });

        return;
      }

      try {
        const servers = await checkSignIn(pin.id, pin.code);

        if (signal.aborted) return;

        if (servers) found(servers);
        else {
          if (failed) setPhase({ at: 'waiting', pin });
          poll(pin, signal, until);
        }
      } catch (error) {
        if (signal.aborted) return;
        const text = String(error);

        if (refused(text)) setPhase({ at: 'error', text: `Sign-in failed: ${text}` });
        else {
          setPhase({ at: 'waiting', pin, trouble: text });
          poll(pin, signal, until, text);
        }
      }
    }, EVERY);
  }

  async function start() {
    if (starting) return;
    const signal = begin();

    onstart();

    setStarting(true);

    try {
      const pin = await startSignIn();

      if (signal.aborted) return;
      setPhase({ at: 'waiting', pin });
      poll(pin, signal, now() + GIVE_UP);
    } catch (error) {
      if (!signal.aborted) setPhase({ at: 'error', text: `Sign-in failed: ${String(error)}` });
    } finally {
      setStarting(false);
    }
  }

  const cancel = () => {
    oncancel();
    stop();
    setPhase({ at: 'idle' });
  };

  if (phase.at === 'idle' || phase.at === 'error') {
    return (
      <div className="signin">
        {phase.at === 'error' && (
          <p className="form-error" role="alert">
            {phase.text}
          </p>
        )}
        <button type="button" className="btn filled" aria-disabled={starting} aria-busy={starting} onClick={() => void start()}>
          {starting ? 'Opening Plex…' : 'Sign in with Plex'}
        </button>
      </div>
    );
  }

  return (
    <div className="signin">
      <div className="signin-head">
        {phase.at === 'choosing' ? (
          <p>Choose a server</p>
        ) : (
          <p className="busy" role="status">
            {phase.at === 'waiting' ? 'Waiting for you to sign in in your browser…' : `Connecting to ${phase.name}…`}
          </p>
        )}
        <button type="button" className="btn outline" onClick={cancel}>
          Cancel
        </button>
      </div>
      {phase.at === 'waiting' && (
        <>
          {phase.trouble && <p className="help form-error">Having trouble reaching plex.tv ({phase.trouble}). Still trying…</p>}
          <p className="help">Browser did not open? Open this link yourself:</p>
          <p className="signin-url">{phase.pin.url}</p>
        </>
      )}
      {phase.at === 'choosing' && (
        <div className="signin-servers">
          {phase.servers.map((s, i) => (
            <button key={i} type="button" className="btn outline" onClick={() => void connect(s)}>
              {s.name}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
