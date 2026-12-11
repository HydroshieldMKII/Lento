import type { RefObject } from 'react';

export type MenuItem = { label: string; run: () => void; danger?: boolean; group?: number };

export const cardPx = () => (devicePixelRatio > 1.5 ? 480 : 328);

const SCROLLING = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Tab']);

export const scrolls = (e: { key: string }) => SCROLLING.has(e.key);

export const MOD = navigator.userAgent.includes('Mac') ? '⌘' : 'Ctrl';

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const tokens = new Map<string, string>();

const token = (name: string) => {
  const known = tokens.get(name);

  if (known) return known;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  if (value) tokens.set(name, value);

  return value;
};

export const ms = (name: string, fallback: number) => parseFloat(token(name)) * 1000 || fallback;

export const easing = (name: '--ease' | '--ease-in') => token(name) || 'ease';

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
