import { invoke } from '@tauri-apps/api/core';
import { autorun } from 'mobx';
import type { Cfg } from '../api';
import { keep, saved } from '../app/prefs';
import type { Player, Saved } from './player';

function restore(player: Player) {
  player.shuffle = localStorage.getItem('shuffle') === '1';
  const repeat = localStorage.getItem('repeat');
  player.repeat = repeat === 'all' || repeat === 'one' ? repeat : 'off';

  const { source, order, current = -1, fromLen = 0 } = saved<Partial<Saved> | null>('queue', null) ?? {};
  const inSource = (i: number) => Number.isInteger(i) && i >= 0 && i < (source?.length ?? 0);
  const valid = Array.isArray(source) && Array.isArray(order) && current < order.length && inSource(current) && order.every(inSource);
  if (player.cfg() && valid) player.resume({ source, order, current, fromLen }, saved('at', 0));
  else localStorage.removeItem('queue');
}

export function restorePlayer(player: Player, cfg: () => Cfg | null) {
  player.cfg = cfg;
  restore(player);
}

export function persistPlayer(player: Player) {
  const stops = [
    autorun(() => localStorage.setItem('shuffle', player.shuffle ? '1' : '0')),
    autorun(() => {
      localStorage.setItem('repeat', player.repeat);
      invoke('repeat', { mode: player.repeat }).catch(() => {});
    }),
    autorun(() => keep('queue', JSON.stringify(player.saved()), 1_000_000)),
    autorun(() => keep('at', String(player.status.position), 32)),
  ];
  return () => stops.forEach((stop) => stop());
}
