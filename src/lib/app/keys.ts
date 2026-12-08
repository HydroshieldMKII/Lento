import { player } from '../player/player.svelte';
import type { Nav } from './nav.svelte';

export function keys(nav: Nav, blocked: () => boolean) {
  let tabbed = false;
  let keyFocus = false;
  return {
    onfocusin: () => {
      keyFocus = tabbed;
      tabbed = false;
    },
    onpointerdown: () => {
      tabbed = false;
      document.body.classList.remove('keys');
    },
    oncontextmenu: (e: MouseEvent) => {
      if (!import.meta.env.DEV && !(e.target instanceof Element && e.target.closest('input:not([type=range], [type=checkbox]), textarea'))) e.preventDefault();
    },
    onmouseup: (e: MouseEvent) => {
      if ((e.button !== 3 && e.button !== 4) || blocked() || nav.page !== 'library' || !(e.button === 3 ? nav.trail : nav.ahead).length) return;
      e.preventDefault();
      if (e.button === 3) void nav.back();
      else void nav.forward();
    },
    onkeydown: (e: KeyboardEvent) => {
      if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
        tabbed = true;
        document.body.classList.add('keys');
      }
      if (e.target instanceof Element && e.target.closest('dialog, .menu')) return;
      const tag = (e.target as HTMLElement).tagName;
      const typing = tag === 'TEXTAREA' || (tag === 'INPUT' && (e.target as HTMLInputElement).type !== 'range');
      if (e.key === '/' && nav.cfg && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) {
        e.preventDefault();
        void nav.go({ search: '' });
        if ('search' in nav.route) document.getElementById('search-field')?.focus();
        return;
      }
      if (e.key === 'Escape' && nav.nowOpen) {
        nav.closeNow();
        return;
      }
      if (e.key === 'Escape' && nav.queueOpen) {
        nav.queueOpen = false;
        return;
      }
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || !player.track || e.repeat) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.code === 'Space' && !(tag === 'BUTTON' && keyFocus)) player.setPaused(!player.status.paused);
      else if (e.key === 'ArrowLeft') {
        if (mod) void player.prev();
        else player.skip(-10);
      } else if (e.key === 'ArrowRight') {
        if (mod) void player.next();
        else player.skip(10);
      } else return;
      e.preventDefault();
    },
  };
}
