import { invoke } from '@tauri-apps/api/core';
import { artUrlFor, type Cfg } from './plex';

// "path@px" -> promise of an object URL: rows sharing an album cover share one request.
const cache = new Map<string, Promise<string>>();

export function artUrl(cfg: Cfg, path: string, px: number) {
  const key = `${path}@${px}`;
  let p = cache.get(key);
  if (!p) {
    // Uint8Array accepts both an ArrayBuffer and a plain byte array, whichever the IPC gives
    p = invoke<ArrayBuffer | number[]>('art', { url: artUrlFor(cfg, path, px), token: cfg.token }).then((reply) =>
      URL.createObjectURL(new Blob([new Uint8Array(reply)])),
    );
    p.catch(() => cache.delete(key)); // a later scroll retries
    cache.set(key, p);
  }
  return p;
}

export function clearArt() {
  for (const p of cache.values()) p.then((u) => URL.revokeObjectURL(u), () => {});
  cache.clear();
}

const callbacks = new WeakMap<Element, () => void>();
let io: IntersectionObserver | undefined;
// Rooted at <main>, the scroll container, so the 300 px margin really loads covers ahead of view.
const observer = () =>
  (io ??= new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io!.unobserve(e.target);
        callbacks.get(e.target)?.();
        callbacks.delete(e.target);
      }
    },
    { root: document.querySelector('main'), rootMargin: '300px 0px' },
  ));

/** Svelte action: calls `onvisible` once, when the node comes within 300 px of the visible part of <main>. */
export function lazy(node: HTMLElement, onvisible: () => void) {
  // outside the scroll container (the player bar) it is always in view
  if (!document.querySelector('main')?.contains(node)) return onvisible();
  callbacks.set(node, onvisible);
  observer().observe(node);
  return {
    destroy() {
      io?.unobserve(node);
      callbacks.delete(node);
    },
  };
}
