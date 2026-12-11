import { Fragment, useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent } from 'react';
import type { MenuItem } from '../../ui';

type Props = { x: number; y: number; items: MenuItem[]; onclose: () => void };

export default function Menu({ x, y, items, onclose }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useEffectEvent(onclose);

  useLayoutEffect(() => {
    const el = ref.current;

    if (!el) return;
    const opener = document.activeElement as HTMLElement | null;
    const r = el.getBoundingClientRect();

    el.style.left = `${Math.max(8, Math.min(x, innerWidth - r.width - 8))}px`;
    const above = y + r.height > innerHeight - 8 ? document.querySelector('[aria-haspopup][aria-expanded="true"]')?.getBoundingClientRect() : undefined;

    el.style.top = `${Math.max(8, above ? above.top - r.height - 4 : Math.min(y, innerHeight - r.height - 8))}px`;
    el.querySelector('button')?.focus();

    const away = (e: PointerEvent) => {
      if (el.contains(e.target as Node)) return;
      if (e.target instanceof Element && e.target.closest('[aria-expanded="true"]')) return;
      close();
    };

    const wheel = (e: WheelEvent) => {
      if (!el.contains(e.target as Node)) close();
    };

    const gone = () => close();

    addEventListener('pointerdown', away, true);
    addEventListener('wheel', wheel, { capture: true, passive: true });
    addEventListener('resize', gone);
    addEventListener('blur', gone);

    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('wheel', wheel, true);
      removeEventListener('resize', gone);
      removeEventListener('blur', gone);
      if (document.activeElement === document.body || el.contains(document.activeElement)) opener?.focus({ preventScroll: true });
    };
  }, [x, y]);

  function onKeyDown(e: KeyboardEvent) {
    const all = [...(ref.current?.querySelectorAll('button') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const first = step > 0 ? 0 : all.length - 1;

      all[i < 0 ? first : (i + step + all.length) % all.length]?.focus();
    } else if (e.key === 'Home' || e.key === 'End') all[e.key === 'Home' ? 0 : all.length - 1]?.focus();
    else if (e.key === 'Escape' || e.key === 'Tab') onclose();
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const key = e.key.toLowerCase();
      const next = [...all.slice(i + 1), ...all.slice(0, i + 1)].find((b) => b.textContent.trim().toLowerCase().startsWith(key));

      next?.focus();
    } else return;
    e.preventDefault();
    e.stopPropagation();
  }

  return (
    <div className="menu" role="menu" tabIndex={-1} ref={ref} onKeyDown={onKeyDown} style={{ left: x, top: y }}>
      {items.map((it, k) => (
        <Fragment key={it.label}>
          {k > 0 && (it.group ?? 0) !== (items[k - 1]?.group ?? 0) && <hr className="menu-sep" />}
          <button
            type="button"
            role="menuitem"
            className={it.danger ? 'danger' : undefined}
            onPointerMove={(e) => e.currentTarget.focus({ preventScroll: true })}
            onClick={() => {
              onclose();
              it.run();
            }}
          >
            {it.label}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
