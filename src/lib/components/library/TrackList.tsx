import { memo, useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { added, time, trackArt, type Sort, type SortKey, type Track } from '../../api';
import { useShared } from '../../app/context';
import { reduced } from '../../ui';
import Art from '../layout/Art';
import Icon from '../layout/Icon';

type Props = {
  tracks: Track[];
  currentKey: string | null;
  currentIndex: number | null;
  onplay: (i: number) => void;
  sort?: Sort;
  onsort?: (s: Sort) => void;
  follow?: boolean;
  onmenu?: (i: number, x: number, y: number) => void;
  onartist?: (t: Track) => void;
  onalbum?: (t: Track) => void;
  here?: { artist?: string; album?: string } | undefined;
};

const H = 52;
const STEP = 16;
const still = reduced();

function scrollerOf(el: HTMLElement) {
  for (let e: HTMLElement | null = el; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return e;
  return document.documentElement;
}

function playingRow(tracks: Track[], currentKey: string | null, currentIndex: number | null) {
  if (currentIndex != null && tracks[currentIndex]?.ratingKey === currentKey) return currentIndex;
  if (currentKey == null) return -1;
  return tracks.findIndex((t) => t.ratingKey === currentKey);
}

function TrackList({ tracks, currentKey, currentIndex, onplay, sort = null, onsort, follow = false, onmenu, onartist, onalbum, here }: Props) {
  const { menuOpen } = useShared();
  const [menuFor, setMenuFor] = useState(-1);
  if (!menuOpen && menuFor !== -1) setMenuFor(-1);

  const listRef = useRef<HTMLOListElement>(null);
  const [range, setRange] = useState({ from: 0, to: STEP * 4 });
  const at = playingRow(tracks, currentKey, currentIndex);
  const n = tracks.length;

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const box = scrollerOf(list);
    const page = box === document.documentElement;
    const scroller = page ? window : box;
    const measure = () => {
      const top = list.getBoundingClientRect().top - (page ? 0 : box.getBoundingClientRect().top) - (box === list ? list.scrollTop : 0);
      const a = Math.floor(-top / H / STEP) * STEP - STEP;
      const b = Math.ceil((box.clientHeight - top) / H / STEP) * STEP + STEP;
      const from = Math.min(n, Math.max(0, a));
      const to = Math.min(n, Math.max(from + STEP, b));
      const held = document.activeElement?.closest('li[aria-posinset]');
      const k = held && list.contains(held) ? Number(held.getAttribute('aria-posinset')) - 1 : -1;
      if (k >= 0 && (k < from || k >= to)) list.focus({ preventScroll: true });
      setRange((r) => (r.from === from && r.to === to ? r : { from, to }));
    };
    measure();
    scroller.addEventListener('scroll', measure, { passive: true });
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => {
      scroller.removeEventListener('scroll', measure);
      ro.disconnect();
    };
  }, [n]);

  const first = useRef(true);
  useEffect(() => {
    if (!follow) return;
    const behavior = first.current || still ? 'instant' : 'smooth';
    first.current = false;
    if (at >= 0) listRef.current?.scrollTo({ top: Math.max(0, at - 1) * H, behavior });
  }, [follow, currentKey, at]);

  function menuAt(e: MouseEvent, i: number) {
    if (!onmenu) return;
    e.preventDefault();
    setMenuFor(i);
    if (e.clientX || e.clientY) {
      onmenu(i, e.clientX, e.clientY);
      return;
    }
    const r = e.currentTarget.getBoundingClientRect();
    onmenu(i, r.left + 48, r.bottom);
  }

  function press(e: MouseEvent, t: Track, i: number) {
    const go = (e.target as Element).closest('[data-go]')?.getAttribute('data-go');
    if (go) (go === 'artist' ? onartist : onalbum)?.(t);
    else onplay(i);
  }

  function cycle(key: SortKey): Sort {
    if (sort?.key !== key) return { key, desc: false };
    return sort.desc ? null : { key, desc: true };
  }

  const column = (key: SortKey, label: string, cls: string) => {
    const order = sort?.key === key ? (sort.desc ? 'descending' : 'ascending') : null;
    return (
      <button
        type="button"
        className={`sort ${cls}`}
        aria-label={`${label}${order ? `, sorted ${order}` : ''}`}
        title={`Sort by ${label.toLowerCase()}`}
        onClick={() => onsort?.(cycle(key))}
      >
        {key === 'duration' ? (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </svg>
        ) : (
          label
        )}
        {order && (
          <svg className={sort?.desc ? 'arrow desc' : 'arrow'} viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 15 6-6 6 6" />
          </svg>
        )}
      </button>
    );
  };

  const { from, to } = range;
  const pad = { '--above': `${from * H}px`, '--below': `${Math.max(0, n - to) * H}px` } as CSSProperties;

  return (
    <>
      {onsort && (
        <div className="row thead">
          <button type="button" className="sort lead" aria-label="List order" title="List order" onClick={() => onsort(null)}>
            #
          </button>
          {column('title', 'Title', 't')}
          {column('album', 'Album', 'album')}
          {column('added', 'Added', 'added')}
          {column('duration', 'Duration', 'dur')}
        </div>
      )}
      <ol className="tracks" tabIndex={-1} ref={listRef} style={pad}>
        {tracks.slice(from, to).map((t, j) => {
          const i = from + j;
          const classes = [follow && currentIndex != null && i < currentIndex && 'played', menuFor === i && menuOpen && 'menu-open'].filter(Boolean);
          const toArtist = onartist && t.grandparentRatingKey && t.grandparentRatingKey !== here?.artist;
          const toAlbum = onalbum && t.parentRatingKey && t.parentRatingKey !== here?.album;
          return (
            <li key={i} aria-setsize={n} aria-posinset={i + 1} aria-current={i === at} className={classes.join(' ') || undefined}>
              <button type="button" className="row" onClick={(e) => press(e, t, i)} onContextMenu={(e) => menuAt(e, i)}>
                <span className="lead">
                  <span className="num">{i + 1}</span>
                  <Icon name="play" className="hover-play" />
                  <span className="eq" aria-hidden="true">
                    <i></i>
                    <i></i>
                    <i></i>
                  </span>
                </span>
                <Art path={trackArt(t)} px={104} />
                <span className="meta">
                  <span className="t" title={t.title}>
                    {t.title ?? ''}
                  </span>
                  <span className="a" title={t.grandparentTitle} data-go={toArtist ? 'artist' : undefined}>
                    {t.grandparentTitle ?? ''}
                  </span>
                </span>
                <span className="album" title={t.parentTitle} data-go={toAlbum ? 'album' : undefined}>
                  {t.parentTitle ?? ''}
                </span>
                <span className="added">{added(t)}</span>
                <span className="dur">{time((t.duration ?? 0) / 1000)}</span>
              </button>
              {onmenu && (
                <button
                  type="button"
                  className="more icon-btn"
                  tabIndex={-1}
                  aria-label={`More options for ${t.title ?? 'this track'}`}
                  aria-haspopup="menu"
                  aria-expanded={menuFor === i && menuOpen}
                  onClick={(e) => menuAt(e, i)}
                >
                  <Icon name="more" />
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}

export default memo(TrackList);
