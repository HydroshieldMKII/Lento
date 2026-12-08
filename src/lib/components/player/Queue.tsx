import { useEffect, useRef } from 'react';
import type { Track } from '../../api';
import { refocus } from '../../ui';
import Icon from '../layout/Icon';
import TrackList from '../library/TrackList';

type Props = {
  track: Track;
  queue: Track[];
  current: number;
  onjump: (i: number) => void;
  onclose: () => void;
  onmenu: (i: number, x: number, y: number) => void;
  onartist?: (t: Track) => void;
  onalbum?: (t: Track) => void;
};

export default function Queue({ track, queue, current, onjump, onclose, onmenu, onartist, onalbum }: Props) {
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    return () => void refocus('queue-btn');
  }, []);

  return (
    <aside className="queue-panel" aria-label="Queue">
      <div className="queue-head">
        <h2>Queue</h2>
        <button type="button" className="icon-btn" aria-label="Close queue" ref={closeRef} onClick={onclose}>
          <Icon name="close" />
        </button>
      </div>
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
    </aside>
  );
}
