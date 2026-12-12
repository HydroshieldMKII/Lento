import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readPref, writePref, type Panel } from '../../prefs';
import { coverSrc, trackArt } from '../../api';
import { useShared } from '../../app/context';
import { useBodyClass } from '../../hooks/useBodyClass';
import { easing, ms, reduced } from '../../ui';
import Art from '../layout/Art';
import Icon from '../layout/Icon';
import TrackList from '../library/TrackList';
import Lyrics from './Lyrics';
import type { QueueProps } from './Queue';
import TrackLink from './TrackLink';

type Props = QueueProps & {
  position: number;
  onseek: (at: number) => void;
  format: string;
  still?: boolean;
};

function shrink(src: CanvasImageSource, n: number) {
  const c = document.createElement('canvas');

  c.width = c.height = n;
  c.getContext('2d')?.drawImage(src, 0, 0, n, n);

  return c;
}

export function blur(data: Uint8ClampedArray, n: number, r: number) {
  const line = new Float32Array(n * 4);
  const edge = (b: number) => Math.min(n - 1, Math.max(0, b)) * 4;

  for (let pass = 0; pass < 6; pass++) {
    for (let a = 0; a < n; a++) {
      const at = (b: number) => (pass % 2 ? b * n + a : a * n + b) * 4;

      for (let b = 0; b < n; b++) line.set(data.subarray(at(b), at(b) + 4), b * 4);

      for (let k = 0; k < 4; k++) {
        let sum = 0;

        for (let i = -r; i <= r; i++) sum += line[edge(i) + k] ?? 0;

        for (let b = 0; b < n; b++) {
          data[at(b) + k] = sum / (2 * r + 1);
          sum += (line[edge(b + r + 1) + k] ?? 0) - (line[edge(b - r) + k] ?? 0);
        }
      }
    }
  }
}

function soften(c: HTMLCanvasElement, r: number) {
  const ctx = c.getContext('2d');

  if (!ctx) return c;
  const img = ctx.getImageData(0, 0, c.width, c.height);

  blur(img.data, c.width, r);
  ctx.putImageData(img, 0, 0);

  return c;
}

function paint(backdrop: HTMLCanvasElement, soft: HTMLCanvasElement | null) {
  const ctx = backdrop.getContext('2d');

  if (!ctx) return;
  const w = Math.round(innerWidth * devicePixelRatio);
  const h = Math.round(innerHeight * devicePixelRatio);

  if (backdrop.width !== w) backdrop.width = w;
  if (backdrop.height !== h) backdrop.height = h;
  ctx.clearRect(0, 0, backdrop.width, backdrop.height);
  if (!soft) return;
  const side = Math.max(backdrop.width, backdrop.height) * 1.2;

  ctx.drawImage(soft, (backdrop.width - side) / 2, (backdrop.height - side) / 2, side, side);
}

function useBackdrop(art: string | undefined) {
  const { served } = useShared();
  const ref = useRef<HTMLCanvasElement>(null);
  const over = useRef<HTMLCanvasElement>(null);
  const soft = useRef<HTMLCanvasElement | null>(null);
  const fading = useRef<Animation | null>(null);

  useEffect(() => {
    const backdrop = ref.current;

    if (!backdrop) return;
    const repaint = () => paint(backdrop, soft.current);
    let frame = 0;

    const onResize = () => {
      if (!frame) {
        frame = requestAnimationFrame(() => {
          frame = 0;
          repaint();
        });
      }
    };

    let stale = false;

    const show = (next: HTMLCanvasElement | null) => {
      if (stale) return;
      const fade = soft.current && next && backdrop.width > 0 && backdrop.height > 0 ? over.current : null;

      if (fade) {
        if (fading.current?.playState === 'running') {
          const ctx = backdrop.getContext('2d');

          if (ctx) {
            ctx.globalAlpha = Number(getComputedStyle(fade).opacity);
            ctx.drawImage(fade, 0, 0);
            ctx.globalAlpha = 1;
          }

          fading.current.cancel();
        }

        fade.width = backdrop.width;
        fade.height = backdrop.height;
        fade.getContext('2d')?.drawImage(backdrop, 0, 0);
      }

      soft.current = next;
      repaint();
      if (fade) fading.current = fade.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms('--slow', 300), easing: easing('--ease') });
    };

    addEventListener('resize', onResize);

    if (served && art) {
      const img = new Image();
      const draw = () => show(img.naturalWidth ? soften(shrink(shrink(img, 16), 160), 10) : null);

      repaint();
      img.src = coverSrc(served, art, 104);

      img
        .decode()
        .then(draw, draw)
        .catch(() => {});
    } else show(null);

    return () => {
      stale = true;
      cancelAnimationFrame(frame);
      removeEventListener('resize', onResize);
    };
  }, [served, art]);

  return { backdrop: ref, over };
}

export default function NowPlaying({
  track,
  queue,
  current,
  onjump,
  onclose,
  onmenu,
  onmove,
  onartist,
  onalbum,
  closing,
  position,
  onseek,
  format,
  still,
}: Props) {
  const [panel, setPanel] = useState<Panel>(() => readPref('np-panel'));

  const pick = (p: Panel) => {
    setPanel(p);
    writePref('np-panel', p);
  };

  const art = trackArt(track);
  const { backdrop, over } = useBackdrop(art);
  const closeRef = useRef<HTMLButtonElement>(null);
  const nowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const cover = nowRef.current?.querySelector<HTMLElement>(':scope > .np-cover');
    const small = document.getElementById('player-art')?.getBoundingClientRect();

    if (still || reduced() || !cover || !small?.width) return;
    const big = cover.getBoundingClientRect();

    if (!big.width) return;
    const footer = document.querySelector('footer');
    const lift = closing && footer ? new DOMMatrix(getComputedStyle(footer).transform).m42 : 0;
    const from = `translate(${small.left - big.left}px, ${small.top - lift - big.top}px) scale(${small.width / big.width})`;
    const frames = closing ? [{ transform: 'none' }, { transform: from }] : [{ transform: from }, { transform: 'none' }];

    cover.animate(frames, {
      duration: closing ? ms('--medium', 200) : ms('--slow', 300),
      easing: easing(closing ? '--ease-in' : '--ease'),
      fill: 'forwards',
    });
  }, [closing, still]);

  useBodyClass('now-playing', true);

  return (
    <>
      <div className={['np-bg', still && 'still', closing && 'closing'].filter(Boolean).join(' ')} aria-hidden="true">
        <canvas ref={backdrop}></canvas>
        <canvas className="np-over" ref={over}></canvas>
      </div>
      <button type="button" className="icon-btn np-close" aria-label="Close now playing" title="Close (Esc)" ref={closeRef} inert={closing} onClick={onclose}>
        <Icon name="down" />
      </button>
      <section className="np" aria-label="Now playing" inert={closing}>
        <div className="np-now" ref={nowRef}>
          <div className="np-cover">
            <Art path={art} px={640} fade={ms('--slow', 300)} />
          </div>
          <h2 key={`t${track.ratingKey}`} className="swap">
            {track.title ?? ''}
          </h2>
          <p className="by swap" key={`b${track.ratingKey}`}>
            <TrackLink text={track.grandparentTitle} track={track} go={track.grandparentRatingKey ? onartist : undefined} />
            {track.grandparentTitle && track.parentTitle && (
              <span className="quiet" aria-hidden="true">
                &nbsp;·&nbsp;
              </span>
            )}
            <span className="quiet">
              <TrackLink text={track.parentTitle} track={track} go={track.parentRatingKey ? onalbum : undefined} />
            </span>
          </p>
          {format && <p className="fmt">{format}</p>}
        </div>
        <div className="np-queue">
          <div className="np-tabs" role="group" aria-label="Show">
            <button type="button" aria-pressed={panel === 'queue'} onClick={() => pick('queue')}>
              Queue
            </button>
            <button type="button" aria-pressed={panel === 'lyrics'} onClick={() => pick('lyrics')}>
              Lyrics
            </button>
          </div>
          {panel === 'queue' ? (
            <TrackList
              tracks={queue}
              currentKey={track.ratingKey}
              currentIndex={current}
              onplay={onjump}
              follow
              scope="queue"
              onmenu={onmenu}
              onmove={onmove}
              onartist={onartist}
              onalbum={onalbum}
            />
          ) : (
            <Lyrics key={track.ratingKey} track={track} position={position} onseek={onseek} />
          )}
        </div>
      </section>
    </>
  );
}
