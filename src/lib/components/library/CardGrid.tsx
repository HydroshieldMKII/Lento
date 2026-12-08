import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { fold, type Card } from '../../api';
import { useShared } from '../../app/context';
import Art from '../layout/Art';
import Icon from '../layout/Icon';

type Props<T> = {
  items: T[];
  card: (x: T) => Card;
  noun: string;
  onopen: (x: T) => void;
  onplay: (x: T) => void;
  onmenu?: (x: T, px: number, py: number) => void;
  query?: string;
};

const CHUNK_ROWS = 32;

type ChunkProps = { first: boolean; row: number; count: number; onsize?: (ul: HTMLUListElement) => () => void; children: () => ReactNode };

function Chunk({ first, row, count, onsize, children }: ChunkProps) {
  const [visible, setVisible] = useState(first);
  const ref = useCallback(
    (ul: HTMLUListElement | null) => {
      if (!ul) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const hide = () => {
        timer = setTimeout(() => {
          if (ul.contains(document.activeElement)) hide();
          else setVisible(false);
        }, 1500);
      };
      const io = new IntersectionObserver(
        ([e]) => {
          clearTimeout(timer);
          if (e?.isIntersecting) setVisible(true);
          else hide();
        },
        { root: ul.closest('main'), rootMargin: '100% 0px' },
      );
      if (!first) io.observe(ul);
      const unsize = onsize?.(ul);
      return () => {
        io.disconnect();
        clearTimeout(timer);
        unsize?.();
      };
    },
    [first, onsize],
  );
  return <ul ref={ref}>{visible ? children() : Array.from({ length: count }, (_, i) => <li key={i} aria-hidden="true" style={{ height: row }}></li>)}</ul>;
}

export default function CardGrid<T>({ items, card, noun, onopen, onplay, onmenu, query = '' }: Props<T>) {
  const { menuOpen } = useShared();
  const px = devicePixelRatio > 1.5 ? 480 : 328;
  const [menuFor, setMenuFor] = useState<string | null>(null);
  if (!menuOpen && menuFor !== null) setMenuFor(null);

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
  const [row, setRow] = useState(0);
  const gridRef = useCallback((grid: HTMLDivElement | null) => {
    if (!grid) return;
    const measure = () => setCols(getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(grid);
    return () => ro.disconnect();
  }, []);
  const sizeChunks = useCallback((ul: HTMLUListElement) => {
    const measure = () => {
      const h = ul.firstElementChild?.getBoundingClientRect().height;
      if (h) setRow(h);
      ul.parentElement?.style.setProperty('--chunk', `${ul.getBoundingClientRect().height - 12}px`);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(ul);
    return () => ro.disconnect();
  }, []);

  const size = cols * CHUNK_ROWS;
  const chunks = cols ? Array.from({ length: Math.ceil(shown.length / size) }, (_, i) => shown.slice(i * size, (i + 1) * size)) : [];

  const ask = (x: T, key: string, left: number, top: number) => {
    setMenuFor(key);
    onmenu?.(x, left, top);
  };

  return (
    <>
      <p className="grid-empty" role="status">
        {shown.length ? '' : `No ${noun} match “${query.trim()}”`}
      </p>
      {shown.length > 0 && (
        <div className="grid" ref={gridRef}>
          {chunks.map((chunk, k) => (
            <Chunk key={k} first={k === 0} row={row} count={chunk.length} onsize={k === 0 ? sizeChunks : undefined}>
              {() =>
                chunk.map(({ x, c }) => {
                  const open = menuFor === c.key && menuOpen;
                  return (
                    <li key={c.key} className={open ? 'menu-open' : undefined}>
                      <button
                        type="button"
                        className={c.round ? 'card round' : 'card'}
                        onClick={() => onopen(x)}
                        onContextMenu={(e) => {
                          if (!onmenu) return;
                          e.preventDefault();
                          const r = e.currentTarget.getBoundingClientRect();
                          ask(x, c.key, e.clientX || r.left + 24, e.clientY || r.top + 24);
                        }}
                      >
                        <Art path={c.thumb} px={px} />
                        <span className="t" title={c.title}>
                          {c.title}
                        </span>
                        <span className="a">{c.sub}</span>
                      </button>
                      {onmenu && (
                        <button
                          type="button"
                          className="icon-btn card-more"
                          aria-label={`More options for ${c.title}`}
                          aria-haspopup="menu"
                          aria-expanded={open}
                          onClick={(e) => {
                            const r = e.currentTarget.getBoundingClientRect();
                            ask(x, c.key, r.left, r.bottom + 4);
                          }}
                        >
                          <Icon name="more" />
                        </button>
                      )}
                      <button type="button" className="card-play" aria-label={`Play ${c.title}`} onClick={() => onplay(x)}>
                        <Icon name="play" />
                      </button>
                    </li>
                  );
                })
              }
            </Chunk>
          ))}
        </div>
      )}
    </>
  );
}
