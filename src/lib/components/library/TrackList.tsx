import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { added, time, trackArt, type Sort, type SortKey, type Track } from '../../api';
import { useApp, useAppStore } from '../../app/provider';
import { useScrollAnchor } from '../../app/scroll';
import { glide, reduced } from '../../ui';
import Art from '../layout/Art';
import Icon from '../layout/Icon';
import { useReorder } from './reorder';
import { offsetIn, scrollerOf, sizing, spaced, useBox, useKeep } from './virtual';

type Props = {
  tracks: Track[];
  currentKey: string | null;
  currentIndex: number | null;
  onplay: (i: number) => void;
  sort?: Sort;
  onsort?: (s: Sort) => void;
  follow?: boolean;
  scope?: 'main' | 'queue';
  anchored?: boolean;
  onmenu?: (i: number, x: number, y: number, owner: string) => void;
  onmove?: (from: number, to: number) => void;
  onartist?: (t: Track) => void;
  onalbum?: (t: Track) => void;
  here?: { artist?: string; album?: string } | undefined;
};

const H = 52;
const UNDER_HEADER = 88;
const still = reduced();

function playingRow(tracks: Track[], currentKey: string | null, currentIndex: number | null) {
  if (currentIndex != null && tracks[currentIndex]?.ratingKey === currentKey) return currentIndex;
  if (currentKey == null) return -1;

  return tracks.findIndex((t) => t.ratingKey === currentKey);
}

function TrackList({
  tracks,
  currentKey,
  currentIndex,
  onplay,
  sort = null,
  onsort,
  follow = false,
  scope = 'main',
  anchored = false,
  onmenu,
  onmove,
  onartist,
  onalbum,
  here,
}: Props) {
  const app = useAppStore();
  const owner = useApp((s) => s.menu?.owner);
  const at = playingRow(tracks, currentKey, currentIndex);
  const n = tracks.length;

  const [measured, setMargin] = useState<number | null>(null);
  const margin = measured ?? 0;
  const measure = useCallback((el: HTMLElement, box: HTMLElement) => setMargin(offsetIn(el, box)), []);
  const [ref, list] = useBox(measure);
  const keep = useKeep();
  const reorder = useReorder(n, H, onmove);
  const { drag } = reorder;

  const virtualizer = useVirtualizer({
    ...sizing,
    count: n,
    getScrollElement: () => (list.current ? scrollerOf(list.current) : null),
    estimateSize: () => H,
    overscan: 10,
    scrollMargin: margin,
    rangeExtractor: keep.extract,
    initialOffset: follow ? Math.max(0, at - 1) * H : 0,
  });

  const wanted = useRef<number | null>(null);

  const registration = useMemo(
    () =>
      anchored
        ? {
            anchor: () => Math.min(n - 1, Math.max(0, Math.floor(((virtualizer.scrollOffset ?? 0) + UNDER_HEADER - margin) / H))),
            scrollTo: (i: number) => {
              if (measured == null) wanted.current = i;
              else virtualizer.scrollToOffset(margin + i * H - UNDER_HEADER);
            },
          }
        : null,
    [anchored, virtualizer, margin, measured, n],
  );

  useScrollAnchor(registration);

  useLayoutEffect(() => {
    if (measured == null || wanted.current == null) return;
    virtualizer.scrollToOffset(measured + wanted.current * H - UNDER_HEADER);
    wanted.current = null;
  }, [measured, virtualizer]);

  const first = useRef(true);
  const stop = useRef(() => {});

  useEffect(() => {
    const el = list.current;

    if (!follow || !el || el.classList.contains('reordering')) return;
    const top = Math.max(0, at - 1) * H;
    const jump = first.current || still || Math.abs(top - el.scrollTop) > el.clientHeight;

    first.current = false;
    stop.current();
    if (at < 0) return;
    if (jump) el.scrollTo({ top, behavior: 'instant' });
    else stop.current = glide(el, top);
  }, [follow, currentKey, at, list]);

  function menuAt(e: MouseEvent, i: number) {
    if (!onmenu) return;
    e.preventDefault();
    const key = `${scope}:${i}`;

    if (e.clientX || e.clientY) {
      onmenu(i, e.clientX, e.clientY, key);

      return;
    }

    const r = e.currentTarget.getBoundingClientRect();

    onmenu(i, r.left + 48, r.bottom, key);
  }

  function go(e: MouseEvent, run: () => void) {
    e.stopPropagation();
    run();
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
        {key === 'duration' ? <Icon name="clock" /> : label}
        {order && <Icon name="up" className={sort?.desc ? 'arrow desc' : 'arrow'} />}
      </button>
    );
  };

  const rows = virtualizer.getVirtualItems();
  const total = virtualizer.getTotalSize();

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
      <ol className={drag ? 'tracks reordering' : 'tracks'} ref={ref} onWheel={() => stop.current()} {...reorder.list}>
        {rows.map((row, k) => {
          const i = row.index;
          const t = tracks[i];

          if (!t) return null;
          const open = owner === `${scope}:${i}`;

          const classes = [
            follow && currentIndex != null && i < currentIndex && 'played',
            open && 'menu-open',
            drag?.from === i && 'dragging',
            drag?.to === i && drag.to < drag.from && 'drop-before',
            drag?.to === i && drag.to > drag.from && 'drop-after',
          ].filter(Boolean);

          const toArtist = onartist && t.grandparentRatingKey && t.grandparentRatingKey !== here?.artist;
          const toAlbum = onalbum && t.parentRatingKey && t.parentRatingKey !== here?.album;

          return (
            <li
              key={i}
              aria-setsize={n}
              aria-posinset={i + 1}
              aria-current={i === at}
              className={classes.join(' ') || undefined}
              style={spaced(rows, k, total, margin)}
              {...keep.track(i)}
            >
              <button type="button" className="row" onClick={() => onplay(i)} onContextMenu={(e) => menuAt(e, i)}>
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
                  <span className={toArtist ? 'a go' : 'a'} title={t.grandparentTitle} onClick={toArtist ? (e) => go(e, () => onartist(t)) : undefined}>
                    {t.grandparentTitle ?? ''}
                  </span>
                </span>
                <span className={toAlbum ? 'album go' : 'album'} title={t.parentTitle} onClick={toAlbum ? (e) => go(e, () => onalbum(t)) : undefined}>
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
                  aria-expanded={open}
                  onClick={(e) => (open ? app.getState().closeMenu() : menuAt(e, i))}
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
