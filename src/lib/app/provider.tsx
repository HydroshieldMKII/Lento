import { QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useRef, useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { readCfg, readPref, writePref } from '../prefs';
import { restorePlayer } from '../player/persist';
import { createPlayerStore, type PlayerState, type PlayerStore } from '../player/player';
import { createQueryClient, persistLibrary } from './library';
import { AnchorContext, type Anchor } from './scroll';
import { createAppStore, type AppState, type AppStore } from './store';

type Stores = { app: AppStore; player: PlayerStore };

const StoresContext = createContext<Stores | null>(null);

function createStores(store?: PlayerStore) {
  const client = createQueryClient();

  persistLibrary(client);
  const cfg = readCfg();
  const stored = readPref('cfg');

  if (stored?.token && window.__lentoToken === stored.token) writePref('cfg', { url: stored.url, token: '' });
  else if (stored?.token) invoke('token_save', { token: stored.token }).catch(() => {});

  const player = store ?? createPlayerStore(() => app.getState().cfg);
  const app = createAppStore(cfg, player);

  restorePlayer(player, cfg);

  return { client, stores: { app, player } };
}

export function AppProvider({ store, children }: { store?: PlayerStore; children: ReactNode }) {
  const [{ client, stores }] = useState(() => createStores(store));
  const anchor = useRef<Anchor | null>(null);

  return (
    <QueryClientProvider client={client}>
      <StoresContext value={stores}>
        <AnchorContext value={anchor}>{children}</AnchorContext>
      </StoresContext>
    </QueryClientProvider>
  );
}

function useStores() {
  const stores = useContext(StoresContext);

  if (!stores) throw new Error('AppProvider is missing');

  return stores;
}

export const usePlayerStore = () => useStores().player;
export const useAppStore = () => useStores().app;
export const usePlayer = <T,>(selector: (state: PlayerState) => T) => useStore(usePlayerStore(), selector);
export const useApp = <T,>(selector: (state: AppState) => T) => useStore(useAppStore(), selector);
