import { invoke } from '@tauri-apps/api/core';
import { useCallback, useEffect, useRef } from 'react';
import type { Levels } from '../pulse';

const NONE: Levels = { bass: 0, mid: 0, high: 0, bands: [] };

export function useLevels(active: boolean) {
  const latest = useRef(NONE);

  useEffect(() => {
    if (!active) return;
    let frame = 0;
    let asking = false;
    let gone = false;

    const ask = () => {
      frame = requestAnimationFrame(ask);
      if (asking) return;
      asking = true;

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
  }, [active]);

  return useCallback(() => latest.current, []);
}
