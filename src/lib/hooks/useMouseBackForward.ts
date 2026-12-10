import { useEffect, useEffectEvent } from 'react';
import { useAppStore } from '../app/provider';
import type { Navigation } from '../app/nav';

export function useMouseBackForward(navigation: Navigation) {
  const app = useAppStore();

  const move = useEffectEvent((e: MouseEvent) => {
    const nav = app.getState();

    if (e.button === 3 && nav.nowOpen && !nav.menu && !nav.ask) {
      e.preventDefault();
      navigation.back();

      return;
    }

    if ((e.button !== 3 && e.button !== 4) || nav.menu || nav.ask || nav.page !== 'library' || !(e.button === 3 ? nav.trail : nav.ahead).length) return;
    e.preventDefault();
    if (e.button === 3) navigation.back();
    else navigation.forward();
  });

  useEffect(() => {
    const onup = (e: MouseEvent) => move(e);

    addEventListener('mouseup', onup);

    return () => removeEventListener('mouseup', onup);
  }, []);
}
