import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import { scrollerOf } from './virtual';

type Drag = { from: number; to: number };
type Armed = { i: number; y: number; top: number; scroller: HTMLElement; at: number; box: HTMLElement | null; frame: number; stamp: number };

const disarm = (armed: { current: Armed | null }) => {
  if (armed.current) cancelAnimationFrame(armed.current.frame);
  armed.current = null;
};

const indexOf = (target: EventTarget) => Number((target as Element).closest('li')?.getAttribute('aria-posinset')) - 1;

export function useReorder(n: number, rowHeight: number, onmove?: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const armed = useRef<Armed | null>(null);
  const swallow = useRef(false);
  const active = drag != null;

  useEffect(() => () => disarm(armed), []);

  useEffect(() => {
    if (!active) return;

    const abort = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      disarm(armed);
      setDrag(null);
    };

    window.addEventListener('keydown', abort, true);

    return () => window.removeEventListener('keydown', abort, true);
  }, [active]);

  const place = (a: Armed) => {
    const dy = a.at - a.y + a.scroller.scrollTop - a.top;
    const to = Math.min(n - 1, Math.max(0, a.i + Math.round(dy / rowHeight)));

    a.box?.style.setProperty('--drag-y', `${dy}px`);
    setDrag((d) => (d?.from === a.i && d.to === to ? d : { from: a.i, to }));
  };

  const edgeScroll = (a: Armed, elapsed: number) => {
    const edge = a.scroller.getBoundingClientRect();
    const head = a.box?.previousElementSibling?.classList.contains('thead') ? a.box.previousElementSibling.getBoundingClientRect().bottom : edge.top;
    const top = Math.max(edge.top, head);
    const depth = !edge.height ? 0 : a.at < top + 40 ? a.at - top - 40 : a.at > edge.bottom - 40 ? a.at - edge.bottom + 40 : 0;

    a.frame = 0;
    if (!depth || armed.current !== a) return;
    const before = a.scroller.scrollTop;

    a.scroller.scrollTop += Math.sign(depth) * Math.min(1, Math.abs(depth) / 40) * 0.72 * Math.min(32, elapsed);
    if (a.scroller.scrollTop === before) return;
    place(a);

    a.frame = requestAnimationFrame((t) => {
      const dt = a.stamp ? t - a.stamp : 16;

      a.stamp = t;
      edgeScroll(a, dt);
    });
  };

  const list = {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      const target = e.target as Element;

      swallow.current = false;
      disarm(armed);
      if (e.button !== 0 || !onmove || !target.closest('.row') || target.closest('.more')) return;
      const scroller = scrollerOf(e.currentTarget);

      armed.current = { i: indexOf(target), y: e.clientY, top: scroller.scrollTop, scroller, at: e.clientY, box: null, frame: 0, stamp: 0 };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const a = armed.current;

      if ((e.buttons & 1) === 0) {
        disarm(armed);
        if (active) setDrag(null);

        return;
      }

      if (!a || Math.abs(e.clientY - a.y) <= 6) return;
      if (!active) (e.currentTarget as Partial<HTMLElement>).setPointerCapture?.(e.pointerId);
      a.at = e.clientY;
      a.box = e.currentTarget;
      place(a);

      if (!a.frame) {
        a.stamp = 0;
        edgeScroll(a, 16);
      }
    },
    onPointerUp: () => {
      disarm(armed);
      if (!drag) return;
      if (drag.from !== drag.to) onmove?.(drag.from, drag.to);
      swallow.current = true;
      setDrag(null);
    },
    onPointerCancel: () => {
      disarm(armed);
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
