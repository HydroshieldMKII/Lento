import { useVirtualizer } from '@tanstack/react-virtual';
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { fold, type Card } from '../../api';
import { useApp, useAppStore } from '../../app/provider';
import { useScrollAnchor } from '../../app/scroll';
import StateView from '../layout/StateView';
import { cardPx } from '../../ui';
import Art from '../layout/Art';
import Icon from '../layout/Icon';
import { offsetIn, scrollerOf, sizing, spaced, useBox, useKeep, useRowHeight } from './virtual';

type Props<T> = {
  items: T[];
  card: (x: T) => Card;
  noun: string;
  onopen: (x: T) => void;
  onplay: (x: T) => unknown;
  onmenu?: (x: T, px: number, py: number, owner: string) => void;
  query?: string;
  anchored?: boolean;
};

const GAP = 24;
const PAD = 8;
const UNDER_TOPBAR = 48;

export default function CardGrid<T>({ items, card, noun, onopen, onplay, onmenu, query = '', anchored = false }: Props<T>) {
  const app = useAppStore();
  const owner = useApp((s) => s.menu?.owner);
  const [busy, setBusy] = useState<string | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const px = cardPx();

  const cards = useMemo(
    () =>
      items.map((x) => {
        const c = card(x);

        return { x, c, f: fold(c.title) };
      }),
    [items, card],
  );

  const q = fold(query.trim());
  const shown = q ? cards.filter(({ f }) => f.includes(q)) : cards;

  const [cols, setCols] = useState(0);
  const [margin, setMargin] = useState(0);

  const measure = useCallback((el: HTMLElement, box: HTMLElement) => {
    setCols(getComputedStyle(el).gridTemplateColumns.split(' ').length);
    setMargin(offsetIn(el, box) + PAD);
  }, []);

  const [ref, grid] = useBox(measure);
  const keep = useKeep();
  const height = useRowHeight(280);
  const rowCount = cols ? Math.ceil(shown.length / cols) : 0;

  const virtualizer = useVirtualizer({
    ...sizing,
    count: rowCount,
    gap: GAP,
    getScrollElement: () => (grid.current ? scrollerOf(grid.current) : null),
    estimateSize: height.estimate,
    measureElement: height.measure,
    getItemKey: (i) => `${cols}:${i}`,
    overscan: 2,
    scrollMargin: margin,
    scrollPaddingStart: UNDER_TOPBAR,
    rangeExtractor: keep.extract,
  });

  const wanted = useRef<number | null>(null);

  const registration = useMemo(
    () =>
      anchored
        ? {
            anchor: () => (virtualizer.getVirtualItemForOffset((virtualizer.scrollOffset ?? 0) + UNDER_TOPBAR)?.index ?? 0) * cols,
            scrollTo: (i: number) => {
              if (rowCount) virtualizer.scrollToIndex(Math.floor(i / cols), { align: 'start' });
              else wanted.current = i;
            },
          }
        : null,
    [anchored, virtualizer, cols, rowCount],
  );

  useScrollAnchor(registration);

  useLayoutEffect(() => {
    if (!rowCount || wanted.current == null) return;
    virtualizer.scrollToIndex(Math.floor(wanted.current / cols), { align: 'start' });
    wanted.current = null;
  }, [rowCount, cols, virtualizer]);

  const rows = virtualizer.getVirtualItems();
  const total = virtualizer.getTotalSize();
  const first = (rows[0]?.index ?? 0) * cols;
  const last = Math.min(shown.length, ((rows.at(-1)?.index ?? 0) + 1) * cols) - 1;
  const seen = (rows.find((r) => r.start >= (virtualizer.scrollOffset ?? 0) + UNDER_TOPBAR) ?? rows[0])?.index ?? 0;
  const tabStop = focused != null && focused >= first && focused <= last ? focused : seen * cols;

  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    const from = Number((e.target as Element).closest('.card')?.getAttribute('data-at') ?? -1);

    const steps: Record<string, number> = {
      ArrowLeft: from - 1,
      ArrowRight: from + 1,
      ArrowUp: from - cols,
      ArrowDown: from + cols,
      Home: 0,
      End: shown.length - 1,
    };

    const to = steps[e.key];

    if (from < 0 || to == null || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    if (to < 0 || to >= shown.length) return;
    const box = e.currentTarget;

    virtualizer.scrollToIndex(Math.floor(to / cols));
    requestAnimationFrame(() => box.querySelector<HTMLElement>(`[data-at="${to}"]`)?.focus({ preventScroll: true }));
  };

  return (
    <>
      <div className="grid-empty" role="status">
        {shown.length ? null : <StateView line={`No ${noun} match “${query.trim()}”`} detail="Try a shorter or different filter." />}
      </div>
      {shown.length > 0 && (
        <div className="grid" ref={ref} onKeyDown={keys}>
          {rows.map((row, k) => (
            <ul key={row.key} data-index={row.index} ref={virtualizer.measureElement} style={spaced(rows, k, total, margin, GAP)} {...keep.track(row.index)}>
              {shown.slice(row.index * cols, (row.index + 1) * cols).map(({ x, c }, j) => {
                const at = row.index * cols + j;
                const key = `card:${c.key}`;
                const open = owner === key;

                return (
                  <li key={c.key} className={open ? 'menu-open' : undefined}>
                    <button
                      type="button"
                      className={c.round ? 'card round' : 'card'}
                      data-at={at}
                      tabIndex={at === tabStop ? 0 : -1}
                      onFocus={() => setFocused(at)}
                      onClick={() => onopen(x)}
                      onContextMenu={(e) => {
                        if (!onmenu) return;
                        e.preventDefault();
                        const r = e.currentTarget.getBoundingClientRect();

                        onmenu(x, e.clientX || r.left + 24, e.clientY || r.top + 24, key);
                      }}
                    >
                      <Art path={c.thumb} px={px} />
                      <span className="t" title={c.title}>
                        {c.title}
                      </span>
                      <span className="a" title={c.sub}>
                        {c.sub}
                      </span>
                    </button>
                    {onmenu && (
                      <button
                        type="button"
                        className="icon-btn card-more"
                        tabIndex={-1}
                        aria-label={`More options for ${c.title}`}
                        title="More options"
                        aria-haspopup="menu"
                        aria-expanded={open}
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();

                          if (open) app.getState().closeMenu();
                          else onmenu(x, r.left, r.bottom + 4, key);
                        }}
                      >
                        <Icon name="more" />
                      </button>
                    )}
                    <button
                      type="button"
                      className="card-play"
                      tabIndex={-1}
                      aria-label={`Play ${c.title}`}
                      aria-busy={busy === key}
                      onClick={() => {
                        const started = onplay(x);

                        if (!(started instanceof Promise)) return;
                        setBusy(key);
                        void started.finally(() => setBusy((b) => (b === key ? null : b)));
                      }}
                    >
                      <Icon name="play" />
                    </button>
                  </li>
                );
              })}
            </ul>
          ))}
        </div>
      )}
    </>
  );
}
