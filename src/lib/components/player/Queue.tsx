import { useEffect, useEffectEvent, useRef } from 'react';
import type { Track } from '../../api';
import Icon from '../layout/Icon';
import TrackList from '../library/TrackList';

export type QueueProps = {
  track: Track;
  queue: Track[];
  current: number;
  onjump: (i: number) => void;
  onclose: () => void;
  onmenu: (i: number, x: number, y: number) => void;
  onmove: (from: number, to: number) => void;
  onartist?: (t: Track) => void;
  onalbum?: (t: Track) => void;
  closing?: boolean;
};

export default function Queue({ track, queue, current, onjump, onclose, onmenu, onmove, onartist, onalbum, closing }: QueueProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const close = useEffectEvent(onclose);

  useEffect(() => {
    if (!document.body.classList.contains('now-playing')) closeRef.current?.focus();
  }, []);

  useEffect(() => {
    if (closing) return;

    const away = (e: PointerEvent) => {
      if (e.target instanceof Element && e.target.closest('main, aside:not(.queue-panel)')) close();
    };

    addEventListener('pointerdown', away, true);

    return () => removeEventListener('pointerdown', away, true);
  }, [closing]);

  return (
    <aside className={closing ? 'queue-panel closing' : 'queue-panel'} aria-label="Queue" inert={closing}>
      <div className="queue-head">
        <h2>Queue</h2>
        <button type="button" className="icon-btn" aria-label="Close queue" title="Close (Esc)" ref={closeRef} onClick={onclose}>
          <Icon name="close" />
        </button>
      </div>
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
    </aside>
  );
}
