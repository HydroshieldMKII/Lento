import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

type Line = { at: number; text: string };

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour12: false });
const same = (a: Line[], b: Line[]) => a.length === b.length && a.at(-1)?.at === b.at(-1)?.at && a.at(-1)?.text === b.at(-1)?.text;

export default function DebugLogs() {
  const [lines, setLines] = useState<Line[]>([]);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const pinned = useRef(true);
  const text = lines.map((l) => `${time(l.at)}  ${l.text}`).join('\n');

  useEffect(() => {
    const read = () =>
      invoke<Line[]>('logs').then(
        (next) => {
          const b = box.current;

          pinned.current = !b || b.scrollHeight - b.scrollTop - b.clientHeight < 8;
          setLines((old) => (Array.isArray(next) && !same(old, next) ? next : old));
        },
        () => {},
      );

    void read();
    const id = setInterval(read, 1000);

    return () => clearInterval(id);
  }, []);

  useLayoutEffect(() => {
    if (box.current && pinned.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);

  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => {},
    );

  return (
    <section className="settings logs" aria-labelledby="logs-title">
      <div className="logs-head">
        <h2 id="logs-title">Debug logs</h2>
        <button type="button" className="btn outline" disabled={!lines.length} onClick={() => void copy()} onBlur={() => setCopied(false)}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {lines.length ? (
        <pre ref={box} tabIndex={0} aria-label="Log lines">
          {text}
        </pre>
      ) : (
        <p className="help">Nothing logged yet.</p>
      )}
    </section>
  );
}
