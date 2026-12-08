import { skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useRef, type CSSProperties } from 'react';
import { loadLyrics, type Lyrics as Text, type Track } from '../../api';
import { useShared } from '../../app/context';
import { reduced } from '../../ui';

type Props = { track: Track; position: number; onseek: (at: number) => void };

const still = reduced();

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

  const query = useQuery({
    queryKey: ['lyrics', track.ratingKey],
    queryFn: cfg ? () => loadLyrics(cfg, track) : skipToken,
    staleTime: Infinity,
  });

  const phase = query.isSuccess ? 'ready' : query.isError && !query.isFetching ? 'failed' : 'loading';
  const lyrics = query.data ?? null;
  const now = currentLine(lyrics, position);

  const listRef = useRef<HTMLOListElement>(null);
  const pausedUntil = useRef(0);
  const browsing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const glide = useRef(0);
  const placed = useRef(false);

  const hold = () => {
    cancelAnimationFrame(glide.current);
    pausedUntil.current = Date.now() + 4000;
    listRef.current?.classList.add('browsing');
    clearTimeout(browsing.current);
    browsing.current = setTimeout(() => listRef.current?.classList.remove('browsing'), 4000);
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
      cancelAnimationFrame(glide.current);
    },
    [],
  );

  useEffect(() => {
    const list = listRef.current;
    const el = list?.querySelectorAll<HTMLElement>('li')[now];

    if (!list || !el || Date.now() < pausedUntil.current) return;
    const to = Math.max(0, el.offsetTop - list.clientHeight * 0.28);
    const from = list.scrollTop;

    cancelAnimationFrame(glide.current);

    if (still || !placed.current || Math.abs(to - from) < 1) {
      list.scrollTop = to;
      placed.current = true;

      return;
    }

    const t0 = performance.now();

    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / 600);

      list.scrollTop = from + (to - from) * (1 - (1 - k) ** 3);
      if (k < 1) glide.current = requestAnimationFrame(step);
    };

    glide.current = requestAnimationFrame(step);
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
          <li
            key={i}
            aria-current={i === now ? 'true' : undefined}
            style={lyrics.timed ? ({ '--d': Math.min(Math.abs(i - now), 4) } as CSSProperties) : undefined}
          >
            {lyrics.timed && l.at != null && l.text ? (
              <button type="button" onClick={() => seek(l.at ?? 0)}>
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
          <button type="button" className="link" onClick={() => void query.refetch()}>
            Retry
          </button>
        </>
      )}
      {phase === 'ready' && 'No lyrics for this track'}
    </div>
  );
}
