import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { loadLyrics, type Lyrics as Text, type Track } from '../../api';
import { useShared } from '../../app/context';
import { glide, reduced } from '../../ui';

type Props = { track: Track; position: number; onseek: (at: number) => void };

type Line = Text['lines'][number];

const still = reduced();
const GAP = 5;

function withIntro(lyrics: Text | null): Line[] {
  const first = lyrics?.timed ? lyrics.lines[0]?.at : null;

  return lyrics && first != null && first >= GAP ? [{ at: 0, text: '' }, ...lyrics.lines] : (lyrics?.lines ?? []);
}

function currentLine(lines: Line[], position: number) {
  let i = -1;

  lines.forEach((l, k) => {
    if (l.at != null && l.at <= position + 0.3) i = k;
  });

  return i;
}

function gapAfter(lines: Line[], i: number) {
  const at = lines[i]?.at;
  const next = lines[i + 1]?.at;

  return !lines[i]?.text && at != null && next != null ? next - at : 0;
}

export default function Lyrics({ track, position, onseek }: Props) {
  const { cfg } = useShared();

  const query = useQuery({
    queryKey: ['lyrics', track.ratingKey],
    queryFn: cfg ? () => loadLyrics(cfg, track) : skipToken,
    staleTime: Infinity,
  });

  const phase = query.isSuccess ? 'ready' : query.isError && !query.isFetching ? 'failed' : 'loading';
  const lyrics = query.data ?? null;
  const lines = withIntro(lyrics);
  const now = lyrics?.timed ? currentLine(lines, position) : -1;

  const listRef = useRef<HTMLOListElement>(null);
  const pausedUntil = useRef(0);
  const browsing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stop = useRef(() => {});
  const placed = useRef(false);
  const [held, setHeld] = useState(0);

  const hold = () => {
    stop.current();
    pausedUntil.current = Date.now() + 4000;
    listRef.current?.classList.add('browsing');
    clearTimeout(browsing.current);

    browsing.current = setTimeout(() => {
      listRef.current?.classList.remove('browsing');
      if (lyrics?.timed) setHeld((n) => n + 1);
    }, 4000);
  };

  const seek = (at: number) => {
    clearTimeout(browsing.current);
    pausedUntil.current = 0;
    listRef.current?.classList.remove('browsing');
    onseek(at);
  };

  useEffect(
    () => () => {
      clearTimeout(browsing.current);
      stop.current();
    },
    [],
  );

  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelectorAll<HTMLElement>('li')[now];

    if (!list || Date.now() < pausedUntil.current) return;
    const to = el ? Math.max(0, el.offsetTop - list.clientHeight * 0.28) : 0;
    const from = list.scrollTop;

    stop.current();

    if (still || !placed.current || Math.abs(to - from) < 1) {
      list.scrollTop = to;
      placed.current = true;

      return;
    }

    stop.current = glide(list, to);
  }, [now, held]);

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
        {lines.map((l, i) => {
          const gap = lyrics.timed ? gapAfter(lines, i) : 0;
          const done = i === now ? (position + 0.5 - (l.at ?? 0)) / gap : Number(i < now);

          return (
            <li
              key={i}
              aria-current={i === now ? 'true' : undefined}
              aria-label={gap >= GAP ? 'Instrumental' : undefined}
              style={lyrics.timed ? ({ '--d': Math.min(Math.abs(i - now), 4) } as CSSProperties) : undefined}
            >
              {gap >= GAP ? (
                <span className={i < now ? 'dots gone' : 'dots'} aria-hidden="true">
                  {[0, 1, 2].map((k) => (
                    <i key={k} style={{ '--p': Math.min(1, Math.max(0, done * 3 - k)) } as CSSProperties}></i>
                  ))}
                </span>
              ) : lyrics.timed && l.at != null && l.text ? (
                <button type="button" onClick={() => seek(l.at ?? 0)}>
                  {l.text}
                </button>
              ) : (
                l.text || ' '
              )}
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <div className={phase === 'loading' ? 'lyrics lyrics-note wait' : 'lyrics lyrics-note'} role="status">
      {phase === 'loading' && 'Loading lyrics…'}
      {phase === 'failed' && (
        <>
          Could not load lyrics{' '}
          <button type="button" className="link" onClick={() => void query.refetch()}>
            Retry
          </button>
        </>
      )}
      {phase === 'ready' && 'No lyrics for this track'}
    </div>
  );
}
