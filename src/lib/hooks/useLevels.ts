import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef } from 'react';
import { FPS, type Detail, type Levels } from '../pulse';

const NONE: Levels = { bass: 0, mid: 0, high: 0, bands: [] };

export function useLevels(active: boolean, detail: Detail = 'high') {
  const latest = useRef(NONE);

  useEffect(() => {
    if (!active) return;
    let frame = 0;
    let asking = false;
    let gone = false;
    let at = -Infinity;
    const gap = 1000 / FPS[detail] - 4;

    const ask = (t: number) => {
      frame = requestAnimationFrame(ask);
      if (asking || t - at < gap) return;
      asking = true;
      at = t;

      invoke<Levels | null>('levels').then(
        (l) => {
          asking = false;
          if (!gone && Array.isArray(l?.bands)) latest.current = l;
        },
        () => {
          asking = false;
        },
      );
    };

    frame = requestAnimationFrame(ask);

    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      latest.current = NONE;
    };
  }, [active, detail]);

  return useCallback(() => latest.current, []);
}
