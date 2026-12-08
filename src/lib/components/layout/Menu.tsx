import { useEffect, useEffectEvent, useRef, type KeyboardEvent } from 'react';
import type { MenuItem } from '../../ui';

type Props = { x: number; y: number; items: MenuItem[]; onclose: () => void };

export default function Menu({ x, y, items, onclose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onclose);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const opener = document.activeElement as HTMLElement | null;
    const r = el.getBoundingClientRect();
    el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    el.style.top = `${Math.max(8, Math.min(y, innerHeight - r.height - 8))}px`;
    el.querySelector('button')?.focus();
    const away = (e: PointerEvent) => {
      if (el.contains(e.target as Node)) return;
      if (e.target instanceof Element && e.target.closest('[aria-expanded="true"]')) {
        const ac = new AbortController();
        addEventListener('click', (c) => c.stopPropagation(), { capture: true, signal: ac.signal });
        addEventListener('pointerup', () => setTimeout(() => ac.abort()), { capture: true, once: true });
      }
      close();
    };
    const wheel = (e: WheelEvent) => {
      if (!el.contains(e.target as Node)) close();
    };
    addEventListener('pointerdown', away, true);
    addEventListener('wheel', wheel, { capture: true, passive: true });
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('wheel', wheel, true);
      if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
    };
  }, [x, y]);

  function onKeyDown(e: KeyboardEvent) {
    const all = [...(ref.current?.querySelectorAll('button') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const first = step > 0 ? 0 : all.length - 1;
      all[i < 0 ? first : (i + step + all.length) % all.length]?.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') onclose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <div className="menu" role="menu" tabIndex={-1} ref={ref} onKeyDown={onKeyDown} style={{ left: x, top: y }}>
      {items.map((it) => (
        <button
          key={it.label}
          type="button"
          role="menuitem"
          className={it.danger ? 'danger' : undefined}
          onClick={() => {
            onclose();
            it.run();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
