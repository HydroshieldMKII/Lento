import { invoke } from '@tauri-apps/api/core';
import { useEffect } from 'react';
import { useAppStore, usePlayerStore } from '../app/provider';
import { mediaControls } from './media';
import { persistPlayer } from './persist';

export function usePlayerSync() {
  const store = usePlayerStore();
  const app = useAppStore();

  useEffect(() => {
    invoke('stop').catch(() => {});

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
