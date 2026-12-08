import { invoke } from '@tauri-apps/api/core';
import type { Cfg } from '../api';
import { clearPref, pick, readPref, writePref } from '../prefs';
import type { PlayerStore } from './player';

export function restorePlayer(store: PlayerStore, cfg: Cfg | null) {
  store.setState({ shuffle: readPref('shuffle'), repeat: readPref('repeat') });

  const { source, order, current = -1, fromLen = 0, origin: o } = readPref('queue') ?? {};
  const origin = o && typeof o.ratingKey === 'string' && typeof o.title === 'string' ? pick(o, ['ratingKey', 'title', 'smart', 'composite']) : null;
  const inSource = (i: number) => Number.isInteger(i) && i >= 0 && i < (source?.length ?? 0);
  const valid = Array.isArray(source) && Array.isArray(order) && current < order.length && inSource(current) && order.every(inSource);

  if (cfg && valid) store.getState().resume({ source, order, current, fromLen, origin }, readPref('at'));
  else clearPref('queue');
}

type State = ReturnType<PlayerStore['getState']>;

export function persistPlayer(store: PlayerStore) {
  const write = (state: State, prev?: State) => {
    const changed = (...keys: (keyof State)[]) => !prev || keys.some((k) => state[k] !== prev[k]);

    if (changed('shuffle')) writePref('shuffle', state.shuffle);

    if (changed('repeat')) {
      writePref('repeat', state.repeat);
      invoke('repeat', { mode: state.repeat }).catch(() => {});
    }

    if (changed('source', 'from', 'order', 'current', 'origin')) writePref('queue', state.saved());
    if (state.status.position !== prev?.status.position) writePref('at', state.status.position);
  };

  write(store.getState());

  return store.subscribe(write);
}
