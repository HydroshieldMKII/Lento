import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { added, quality, time, trackArt, type Sort, type SortKey, type Track } from '../../api';
import { useApp, useAppStore } from '../../app/provider';
import { useScrollAnchor } from '../../app/scroll';
import { glide, reduced, scrolls } from '../../ui';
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
  const showQuality = useApp((s) => s.quality);
  const [tabRow, setTabRow] = useState<number | null>(null);
  const at = playingRow(tracks, currentKey, currentIndex);
  const n = tracks.length;

  const [measured, setMargin] = useState<number | null>(null);
  const margin = measured ?? 0;
  const measure = useCallback((el: HTMLElement, box: HTMLElement) => setMargin(offsetIn(el, box)), []);
  const [ref, list] = useBox(measure);
  const keep = useKeep();
  const reorder = useReorder(n, H, onmove);
  const { drag } = reorder;

  const padStart = scope === 'queue' ? 0 : onsort ? UNDER_HEADER : 48;

  const virtualizer = useVirtualizer({
    ...sizing,
    count: n,
    getScrollElement: () => (list.current ? scrollerOf(list.current) : null),
    estimateSize: () => H,
    overscan: 10,
    scrollMargin: margin,
    scrollPaddingStart: padStart,
    scrollPaddingEnd: scope === 'queue' ? 48 : 0,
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

  const before = useRef({ tracks, sort });

  useLayoutEffect(() => {
    const { tracks: prev, sort: sorted } = before.current;
    const el = list.current;

    before.current = { tracks, sort };
    if (!anchored || !el || prev === tracks || sorted !== sort || prev.length < 2) return;
    const k = tracks.findIndex((t, i) => t.ratingKey === prev[0]?.ratingKey && tracks[i + 1]?.ratingKey === prev[1]?.ratingKey);
    const scroller = scrollerOf(el);

    if (k > 0 && scroller.scrollTop > 0) scroller.scrollTop += k * H;
  }, [tracks, sort, anchored, list]);

  const first = useRef(true);
  const stop = useRef(() => {});
  const heldUntil = useRef(0);
  const followed = useRef('');
  const release = useRef(0);
  const [released, setReleased] = useState(0);

  const hold = () => {
    stop.current();
    if (!follow) return;
    heldUntil.current = Date.now() + 4000;
    clearTimeout(release.current);

    release.current = window.setTimeout(() => {
      heldUntil.current = 0;
      setReleased((n) => n + 1);
    }, 4000);
  };

  useEffect(() => () => clearTimeout(release.current), []);

  useEffect(() => {
    const el = list.current;

    if (!follow || !el || el.classList.contains('reordering') || Date.now() < heldUntil.current) return;
    const mark = `${currentKey}:${at}`;

    if (!first.current && released && mark === followed.current) return;
    followed.current = mark;
    const top = Math.max(0, at - 1) * H;
    const jump = first.current || reduced() || Math.abs(top - el.scrollTop) > el.clientHeight;

    first.current = false;
    stop.current();
    if (at < 0) return;
    if (jump) el.scrollTo({ top, behavior: 'instant' });
    else stop.current = glide(el, top);

    return () => stop.current();
  }, [follow, currentKey, at, list, released]);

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
  const rendered = (i: number | null) => i != null && rows.some((r) => r.index === i);
  const tabStop = rendered(tabRow) ? tabRow : rendered(at) ? at : (rows.find((r) => r.start >= (virtualizer.scrollOffset ?? 0) + padStart) ?? rows[0])?.index;

  const keys = (e: KeyboardEvent<HTMLOListElement>) => {
    reorder.list.onKeyDown(e);
    const from = Number((e.target as Element).closest('li')?.getAttribute('aria-posinset')) - 1;
    const steps: Record<string, number> = { ArrowUp: from - 1, ArrowDown: from + 1, Home: 0, End: n - 1 };
    const to = steps[e.key];

    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || to == null || from < 0 || to < 0 || to >= n) return;
    e.preventDefault();
    const box = e.currentTarget;

    virtualizer.scrollToIndex(to);
    requestAnimationFrame(() => box.querySelector<HTMLElement>(`[aria-posinset="${to + 1}"] .row`)?.focus({ preventScroll: true }));
  };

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
      <ol
        className={['tracks', drag && 'reordering', !onsort && 'no-added'].filter(Boolean).join(' ')}
        ref={ref}
        onWheel={hold}
        onPointerDownCapture={hold}
        onKeyDownCapture={(e) => {
          if (scrolls(e)) hold();
        }}
        {...reorder.list}
        onKeyDown={keys}
      >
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
          const label = showQuality ? quality(t) : '';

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
              <button
                type="button"
                className="row"
                tabIndex={i === tabStop ? 0 : -1}
                onFocus={() => setTabRow(i)}
                onClick={() => onplay(i)}
                onContextMenu={(e) => menuAt(e, i)}
              >
                <span className="lead">
                  <span className="num">{i + 1}</span>
                  <Icon name="play" className="hover-play" />
                  <span className="eq" aria-hidden="true">
                    <i></i>
                    <i></i>
                    <i></i>
                  </span>
                </span>
                <Art key={t.ratingKey} path={trackArt(t)} px={104} />
                <span className="meta">
                  <span className="t" title={t.title}>
                    {t.title ?? ''}
                  </span>
                  <span className="sub">
                    <span className={toArtist ? 'a go' : 'a'} title={t.grandparentTitle} onClick={toArtist ? (e) => go(e, () => onartist(t)) : undefined}>
                      {t.grandparentTitle ?? ''}
                    </span>
                    {label && <span className="q">{label}</span>}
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
                  title="More options"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();

                    if (open) app.getState().closeMenu();
                    else onmenu(i, r.left, r.bottom + 4, `${scope}:${i}`);
                  }}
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
