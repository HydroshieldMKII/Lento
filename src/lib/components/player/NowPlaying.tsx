import { useEffect, useRef, useState } from 'react';
import { coverSrc, trackArt, type Track } from '../../api';
import { useShared } from '../../app/context';
import { refocus } from '../../ui';
import Art from '../layout/Art';
import Icon from '../layout/Icon';
import TrackList from '../library/TrackList';
import Lyrics from './Lyrics';
import TrackLink from './TrackLink';

type Props = {
  track: Track;
  queue: Track[];
  current: number;
  onjump: (i: number) => void;
  onclose: () => void;
  onmenu: (i: number, x: number, y: number) => void;
  onartist?: (t: Track) => void;
  onalbum?: (t: Track) => void;
  position: number;
  onseek: (at: number) => void;
  format: string;
};
type Panel = 'queue' | 'lyrics';

function shrink(src: CanvasImageSource, n: number) {
  const c = document.createElement('canvas');
  c.width = c.height = n;
  c.getContext('2d')?.drawImage(src, 0, 0, n, n);
  return c;
}

function paint(backdrop: HTMLCanvasElement, soft: HTMLCanvasElement | null) {
  const ctx = backdrop.getContext('2d');
  if (!ctx) return;
  backdrop.width = Math.round(innerWidth * devicePixelRatio);
  backdrop.height = Math.round(innerHeight * devicePixelRatio);
  if (!soft) return;
  const side = Math.max(backdrop.width, backdrop.height) * 1.2;
  ctx.drawImage(soft, (backdrop.width - side) / 2, (backdrop.height - side) / 2, side, side);
}

function useBackdrop(art: string | undefined) {
  const { served } = useShared();
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const backdrop = ref.current;
    if (!backdrop) return;
    let soft: HTMLCanvasElement | null = null;
    const repaint = () => paint(backdrop, soft);
    addEventListener('resize', repaint);
    repaint();
    if (!served || !art) return () => removeEventListener('resize', repaint);
    const img = new Image();
    img.onload = () => {
      soft = shrink(shrink(shrink(img, 16), 48), 160);
      repaint();
    };
    img.onerror = () => {
      soft = null;
      repaint();
    };
    img.src = coverSrc(served, art, 104);
    return () => {
      img.onload = img.onerror = null;
      removeEventListener('resize', repaint);
    };
  }, [served, art]);

  return ref;
}

export default function NowPlaying({ track, queue, current, onjump, onclose, onmenu, onartist, onalbum, position, onseek, format }: Props) {
  const [panel, setPanel] = useState<Panel>(() => (localStorage.getItem('np-panel') === 'lyrics' ? 'lyrics' : 'queue'));
  const pick = (p: Panel) => {
    setPanel(p);
    localStorage.setItem('np-panel', p);
  };
  const art = trackArt(track);
  const backdrop = useBackdrop(art);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    document.body.classList.add('now-playing');
    return () => {
      document.body.classList.remove('now-playing');
      void refocus('np-open');
    };
  }, []);

  return (
    <>
      <div className="np-bg" aria-hidden="true">
        <canvas ref={backdrop}></canvas>
      </div>
      <button type="button" className="icon-btn np-close" aria-label="Close now playing" ref={closeRef} onClick={onclose}>
        <Icon name="close" />
      </button>
      <section className="np" aria-label="Now playing">
        <div className="np-now">
          <Art path={art} px={640} fade={300} />
          <h2>{track.title ?? ''}</h2>
          <p className="by">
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
              onmenu={onmenu}
              onartist={onartist}
              onalbum={onalbum}
            />
          ) : (
            <Lyrics track={track} position={position} onseek={onseek} />
          )}
        </div>
      </section>
    </>
  );
}
