import type { RefObject } from 'react';

export type MenuItem = { label: string; run: () => void; danger?: boolean };

export const cardPx = () => (devicePixelRatio > 1.5 ? 480 : 328);

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function returnFocus(opener: RefObject<HTMLButtonElement | null>, heading: RefObject<HTMLElement | null>) {
  if (document.activeElement !== document.body) return;
  const button = opener.current;

  (button && !button.disabled ? button : heading.current)?.focus();
}
