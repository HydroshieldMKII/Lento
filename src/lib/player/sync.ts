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

    if (device) invoke('set_output_device', { id: device }).catch(() => {});

    const id = setInterval(
      () =>
        store
          .getState()
          .poll()
          .catch(() => {}),
      500,
    );

    const stops = [persistPlayer(store), mediaControls(store, app)];

    return () => {
      clearInterval(id);
      stops.forEach((stop) => stop());
    };
  }, [store, app]);
}
