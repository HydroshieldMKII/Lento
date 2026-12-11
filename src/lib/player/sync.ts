import { invoke } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { useAppStore, usePlayerStore } from '../app/provider';
import { mediaControls } from './media';
import { readPref } from '../prefs';
import { persistPlayer } from './persist';

export function usePlayerSync() {
  const store = usePlayerStore();
  const app = useAppStore();

  useEffect(() => {
    invoke('stop').catch(() => {});

    const device = readPref('device');

    if (device) store.getState().setDevice(device);

    let tick = 0;

    const id = setInterval(() => {
      const s = store.getState();

      if (s.status.paused && !s.pending && ++tick % 4) return;
      s.poll().catch(() => {});
    }, 500);

    const stops = [persistPlayer(store), mediaControls(store, app)];

    return () => {
      clearInterval(id);
      stops.forEach((stop) => stop());
    };
  }, [store, app]);
}
