import { defaultRangeExtractor, measureElement, observeElementRect, type Range, type VirtualItem, type Virtualizer } from '@tanstack/react-virtual';
import { useCallback, useRef, type CSSProperties } from 'react';

type Scroller = Virtualizer<HTMLElement, Element>;

export function scrollerOf(el: HTMLElement): HTMLElement {
  for (let e: HTMLElement | null = el; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return e;

  return document.documentElement;
}

export const offsetIn = (el: HTMLElement, box: HTMLElement) =>
  el === box ? 0 : el.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;

const initialRect = { width: 800, height: 800 };

export const sizing = {
  initialRect,
  // jsdom and hidden scrollers report no size; keep the initial one
  observeElementRect: (v: Scroller, cb: (r: { width: number; height: number }) => void) => observeElementRect(v, (r) => cb(r.height ? r : initialRect)),
};

export function useBox(measure: (el: HTMLElement, box: HTMLElement) => void) {
  const el = useRef<HTMLElement | null>(null);

  const ref = useCallback(
    (node: HTMLElement | null) => {
      el.current = node;
      if (!node) return;
      const box = scrollerOf(node);
      const run = () => measure(node, box);

      run();
      const ro = new ResizeObserver(run);

      ro.observe(box);
      ro.observe(node);
      if (node.parentElement) ro.observe(node.parentElement);

      return () => ro.disconnect();
    },
    [measure],
  );

  return [ref, el] as const;
}

export function useKeep() {
  const focus = useRef(-1);

  const extract = useCallback((range: Range) => {
    const rows = defaultRangeExtractor(range);
    const k = focus.current;

    return k < 0 || k >= range.count || rows.includes(k) ? rows : [...rows, k].sort((a, b) => a - b);
  }, []);

  const track = (i: number) => ({
    onFocus: () => void (focus.current = i),
    onBlur: () => void (focus.current = -1),
  });

  return { extract, track };
}

export function useRowHeight(fallback: number) {
  const height = useRef(fallback);

  const measure = useCallback((el: Element, entry: ResizeObserverEntry | undefined, v: Scroller) => {
    const h = measureElement(el, entry, v);

    if (h) height.current = h;

    return height.current;
  }, []);

  return { estimate: () => height.current, measure };
}

export function spaced(items: VirtualItem[], k: number, total: number, margin: number, gap = 0): CSSProperties | undefined {
  const item = items[k];
  const prev = items[k - 1];

  if (!item) return undefined;
  const above = prev ? item.start - prev.end - gap : item.start - margin;
  const below = k === items.length - 1 ? total - (item.end - margin) : 0;

  return above || below ? { marginTop: above || undefined, marginBottom: below || undefined } : undefined;
}
