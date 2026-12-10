import { invoke } from '@tauri-apps/api/core';
import { useLayoutEffect, useRef, useState } from 'react';

type Line = { at: number; text: string };

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour12: false });

export default function DebugLogs() {
  const [lines, setLines] = useState<Line[] | null>(null);
  const [copied, setCopied] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const text = (lines ?? []).map((l) => `${time(l.at)}  ${l.text}`).join('\n');

  useLayoutEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [lines]);

  const load = () =>
    invoke<Line[]>('logs').then(
      (l) => setLines(Array.isArray(l) ? l : []),
      () => setLines([]),
    );

  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => setCopied(true),
      () => {},
    );

  return (
    <details className="settings logs" onToggle={(e) => e.currentTarget.open && void load()}>
      <summary>Debug logs</summary>
      {lines &&
        (lines.length ? (
          <pre ref={box} tabIndex={0}>
            {text}
          </pre>
        ) : (
          <p className="help">Nothing logged yet.</p>
        ))}
      <div className="form-actions">
        <button type="button" className="btn outline" onClick={() => void load()}>
          Refresh
        </button>
        <button type="button" className="btn outline" disabled={!lines?.length} onClick={() => void copy()} onBlur={() => setCopied(false)}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </details>
  );
}
