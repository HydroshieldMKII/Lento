import { tick } from 'svelte';

export type MenuItem = { label: string; run: () => void; danger?: boolean };

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const refocus = (id: string) =>
  tick().then(() => {
    if (document.activeElement !== document.body) return;
    const b = document.getElementById(id) as HTMLButtonElement | null;
    (b && !b.disabled ? b : document.getElementById('heading'))?.focus();
  });
