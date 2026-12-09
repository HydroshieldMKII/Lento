import type { RefObject } from 'react';

export type MenuItem = { label: string; run: () => void; danger?: boolean };

export const cardPx = () => (devicePixelRatio > 1.5 ? 480 : 328);

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function returnFocus(opener: RefObject<HTMLButtonElement | null>, heading: RefObject<HTMLElement | null>) {
  const active = document.activeElement;

  if (active !== document.body && !active?.closest('[inert]')) return;
  const button = opener.current;

  (button && !button.disabled ? button : heading.current)?.focus();
}

export function glide(el: HTMLElement, to: number, ms = 600) {
  const from = el.scrollTop;
  const t0 = performance.now();
  let frame = 0;

  const step = (t: number) => {
    const k = Math.min(1, (t - t0) / ms);

    el.scrollTop = from + (to - from) * (1 - (1 - k) ** 3);
    if (k < 1) frame = requestAnimationFrame(step);
  };

  frame = requestAnimationFrame(step);

  return () => cancelAnimationFrame(frame);
}
