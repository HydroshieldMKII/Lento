import { invoke } from '@tauri-apps/api/core';
import type { Cfg } from '../api';
import { clearPref, pick, readPref, writePref } from '../prefs';
import type { PlayerStore } from './player';

export function restorePlayer(store: PlayerStore, cfg: Cfg | null) {
  store.setState({ shuffle: readPref('shuffle'), repeat: readPref('repeat') });

  const { source, order, current: old = -1, fromLen = 0, origin: o } = readPref('queue') ?? {};
  const current = readPref('current') ?? old;
  const origin = o && typeof o.ratingKey === 'string' && typeof o.title === 'string' ? pick(o, ['ratingKey', 'title', 'smart', 'composite']) : null;
  const inSource = (i: number) => Number.isInteger(i) && i >= 0 && i < (source?.length ?? 0);
  const valid = Array.isArray(source) && Array.isArray(order) && current < order.length && inSource(current) && order.every(inSource);

  if (!valid) clearPref('queue');
  else if (cfg) store.getState().resume({ source, order, current, fromLen, origin }, readPref('at'));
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

    if (!prev) return;

    const lost = state.current == null && state.status.error != null;
    const queue = !lost && (changed('source', 'from', 'order', 'origin') || (state.current == null) !== (prev.current == null));

    if (queue) {
      const saved = state.saved();

      writePref('queue', saved);
    }

    if (state.current != null && (queue || changed('current'))) writePref('current', state.current);
    const { position, paused } = state.status;

    if (!lost && (changed('current') || paused !== prev.status.paused || Math.abs(position - lastAt) >= 5)) {
      lastAt = position;
      writePref('at', position);
    }
  };

  let lastAt = 0;

  write(store.getState());

  return store.subscribe(write);
}
