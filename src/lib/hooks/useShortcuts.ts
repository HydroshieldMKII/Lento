import { useEffect, useEffectEvent } from 'react';
import { useAppStore, usePlayerStore } from '../app/provider';
import type { Navigation } from '../app/nav';
import { trackOf } from '../player/player';

export function useShortcuts(navigation: Navigation) {
  const app = useAppStore();
  const store = usePlayerStore();

  const press = useEffectEvent((e: KeyboardEvent) => {
    const target = e.target;

    if (e.defaultPrevented) return;

    if (target instanceof Element && target.closest('dialog, .menu')) return;
    const nav = app.getState();
    const typing = target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.type !== 'range');

    const mod = e.ctrlKey || e.metaKey;

    if (e.key === '/' && nav.cfg && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
      e.preventDefault();
      navigation.go({ search: '' });
      if ('search' in app.getState().route) navigation.searchRef.current?.focus();

      return;
    }

    if (e.key === 'Escape' && nav.nowOpen) {
      navigation.back();

      return;
    }

    if (e.key === 'Escape' && nav.queueOpen) {
      nav.closeQueue();

      return;
    }

    if (e.key === 'F11' || (e.key === 'Escape' && nav.fullscreen && !typing)) {
      if (!e.repeat) nav.setFullscreen(!nav.fullscreen);
      e.preventDefault();

      return;
    }

    const history = (e.altKey && !mod && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) || (e.metaKey && (e.key === '[' || e.key === ']'));

    if (history && !typing && nav.page === 'library') {
      if (e.key === 'ArrowLeft' || e.key === '[') navigation.back();
      else navigation.forward();
      e.preventDefault();

      return;
    }

    const arrow = mod && (e.key === 'ArrowUp' || e.key === 'ArrowDown');

    if (!typing && !(target instanceof HTMLSelectElement) && !e.altKey && (arrow || (!mod && !e.repeat && e.key.toLowerCase() === 'm'))) {
      if (arrow && !(nav.muted && e.key === 'ArrowDown')) nav.setVolume((nav.muted ? 0 : nav.volume) + (e.key === 'ArrowUp' ? 5 : -5));
      else if (!arrow) nav.toggleMute();
      e.preventDefault();

      return;
    }

    const player = store.getState();
    const field = typing || target instanceof HTMLSelectElement || (target instanceof HTMLInputElement && target.id !== 'seek' && e.code !== 'Space');

    if (field || !trackOf(player) || e.repeat || e.altKey) return;

    if (e.code === 'Space' && !(target instanceof HTMLButtonElement && document.body.classList.contains('keys'))) player.setPaused(!player.status.paused);
    else if (e.key === 'ArrowLeft') {
      if (mod) void player.prev();
      else player.skip(-10);
    } else if (e.key === 'ArrowRight') {
      if (mod) void player.next();
      else player.skip(10);
    } else return;
    e.preventDefault();
  });

  useEffect(() => {
    const onkeydown = (e: KeyboardEvent) => press(e);

    addEventListener('keydown', onkeydown);

    return () => removeEventListener('keydown', onkeydown);
  }, []);
}
