import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { scrollerOf } from './virtual';

type Drag = { from: number; to: number };
type Armed = { i: number; y: number; top: number; scroller: HTMLElement };

const indexOf = (target: EventTarget) => Number((target as Element).closest('li')?.getAttribute('aria-posinset')) - 1;

export function useReorder(n: number, rowHeight: number, onmove?: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const armed = useRef<Armed | null>(null);
  const swallow = useRef(false);
  const active = drag != null;

  useEffect(() => {
    if (!active) return;

    const abort = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      armed.current = null;
      setDrag(null);
    };

    window.addEventListener('keydown', abort, true);

    return () => window.removeEventListener('keydown', abort, true);
  }, [active]);

  const list = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      const target = e.target as Element;

      swallow.current = false;
      armed.current = null;
      if (e.button !== 0 || !onmove || !target.closest('.row') || target.closest('.more')) return;
      const scroller = scrollerOf(e.currentTarget);

      armed.current = { i: indexOf(target), y: e.clientY, top: scroller.scrollTop, scroller };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const a = armed.current;

      if ((e.buttons & 1) === 0) {
        armed.current = null;
        if (active) setDrag(null);

        return;
      }

      if (!a || Math.abs(e.clientY - a.y) <= 6) return;
      if (!active) (e.currentTarget as Partial<HTMLElement>).setPointerCapture?.(e.pointerId);
      const moved = (e.clientY - a.y + a.scroller.scrollTop - a.top) / rowHeight;
      const to = Math.min(n - 1, Math.max(0, a.i + Math.round(moved)));

      setDrag((d) => (d?.from === a.i && d.to === to ? d : { from: a.i, to }));
    },
    onPointerUp: () => {
      armed.current = null;
      if (!drag) return;
      if (drag.from !== drag.to) onmove?.(drag.from, drag.to);
      swallow.current = true;
      setDrag(null);
    },
    onPointerCancel: () => {
      armed.current = null;
      setDrag(null);
    },
    onClickCapture: (e: MouseEvent) => {
      if (!swallow.current) return;
      swallow.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const target = e.target as Element;

      if (!onmove || drag || !e.altKey || !target.matches('.row') || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
      e.preventDefault();
      const i = indexOf(target);
      const to = e.key === 'ArrowUp' ? i - 1 : i + 1;

      if (to < 0 || to >= n) return;
      const box = e.currentTarget;

      onmove(i, to);
      requestAnimationFrame(() => box.querySelector<HTMLElement>(`[aria-posinset="${to + 1}"] .row`)?.focus());
    },
  };

  return { drag, list };
}
