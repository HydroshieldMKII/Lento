import { useEffect, useRef, useState } from 'react';
import { loadLyrics, lyricsCache as cache, type Lyrics as Text, type Track } from '../../api';
import { useShared } from '../../app/context';
import { reduced } from '../../ui';

type Props = { track: Track; position: number; onseek: (at: number) => void };
type Loaded = { key: string; lyrics: Text | null; failed: boolean };

const still = reduced();

function lyricsFor(key: string, load: () => Promise<Text | null>) {
  let p = cache.get(key);
  if (!p) {
    p = load();
    cache.set(key, p);
    const oldest = cache.keys().next().value;
    if (cache.size > 50 && oldest !== undefined) cache.delete(oldest);
  }
  return p;
}

function currentLine(lyrics: Text | null, position: number) {
  if (!lyrics?.timed) return -1;
  let i = -1;
  lyrics.lines.forEach((l, k) => {
    if (l.at != null && l.at <= position + 0.3) i = k;
  });
  return i;
}

export default function Lyrics({ track, position, onseek }: Props) {
  const { cfg } = useShared();
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const cacheKey = `${cfg?.url}|${track.ratingKey}`;
  const key = `${cacheKey}|${retry}`;

  useEffect(() => {
    if (!cfg) return;
    let live = true;
    lyricsFor(cacheKey, () => loadLyrics(cfg, track)).then(
      (lyrics) => {
        if (live) setLoaded({ key, lyrics, failed: false });
      },
      () => {
        cache.delete(cacheKey);
        if (live) setLoaded({ key, lyrics: null, failed: true });
      },
    );
    return () => {
      live = false;
    };
  }, [cfg, track, cacheKey, key]);

  const phase = loaded?.key !== key ? 'loading' : loaded.failed ? 'failed' : 'ready';
  const lyrics = phase === 'ready' ? (loaded?.lyrics ?? null) : null;
  const now = currentLine(lyrics, position);

  const listRef = useRef<HTMLOListElement>(null);
  const pausedUntil = useRef(0);
  const hold = () => {
    pausedUntil.current = Date.now() + 4000;
  };

  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelectorAll<HTMLElement>('li')[now];
    if (!list || !el || Date.now() < pausedUntil.current) return;
    const top = el.offsetTop - list.clientHeight * 0.28;
    list.scrollTo({ top: Math.max(0, top), behavior: still ? 'auto' : 'smooth' });
  }, [now]);

  if (lyrics) {
    return (
      <ol
        className={lyrics.timed ? 'lyrics timed' : 'lyrics'}
        ref={listRef}
        onWheel={hold}
        onTouchMove={hold}
        onPointerDown={hold}
        onKeyDown={hold}
        aria-label="Lyrics"
      >
        {lyrics.lines.map((l, i) => (
          <li key={i} aria-current={i === now ? 'true' : undefined}>
            {lyrics.timed && l.at != null && l.text ? (
              <button type="button" onClick={() => onseek(l.at ?? 0)}>
                {l.text}
              </button>
            ) : (
              l.text || ' '
            )}
          </li>
        ))}
      </ol>
    );
  }

  return (
    <div className="lyrics lyrics-note" role="status">
      {phase === 'loading' && 'Loading lyrics…'}
      {phase === 'failed' && (
        <>
          Could not load lyrics{' '}
          <button type="button" className="link" onClick={() => setRetry(retry + 1)}>
            Retry
          </button>
        </>
      )}
      {phase === 'ready' && 'No lyrics for this track'}
    </div>
  );
}
