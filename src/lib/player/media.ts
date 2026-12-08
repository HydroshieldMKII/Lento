import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { autorun } from 'mobx';
import { artUrlFor, trackArt, type Cfg } from '../api';
import type { Player } from './player';

export function mediaControls(player: Player, cfg: () => Cfg | null) {
  const sendTrack = autorun(() => {
    const t = player.track;
    const c = cfg();
    if (!t || !c) return;
    const path = trackArt(t);
    invoke('media_track', {
      title: t.title ?? '',
      artist: t.grandparentTitle ?? '',
      album: t.parentTitle ?? '',
      duration: t.duration ? t.duration / 1000 : null,
      art: path ? artUrlFor(c, path, 328) : null,
    }).catch(() => {});
  });

  let told = { state: '', key: '', t: 0, position: 0 };
  const sendState = autorun(() => {
    const state = !player.track ? 'stopped' : player.status.paused ? 'paused' : 'playing';
    const key = player.track?.ratingKey ?? '';
    const position = player.status.position;
    const moved = state !== 'playing' && Math.abs(position - told.position) > 1;
    if (state === told.state && key === told.key && !moved && (state !== 'playing' || Date.now() - told.t < 1000)) return;
    told = { state, key, t: Date.now(), position };
    invoke('media_state', { state, position }).catch(() => {});
  });

  const unlisten = listen<[string, number]>('media', ({ payload: [action, secs] }) => {
    if (action === 'play' || action === 'pause') player.setPaused(action === 'pause');
    else if (action === 'toggle') {
      if (player.track) player.setPaused(!player.status.paused);
    } else if (action === 'next') void player.next();
    else if (action === 'previous') void player.prev();
    else if (action === 'seek') void player.seek(secs);
    else if (action === 'skip') player.skip(secs);
  });

  return () => {
    sendTrack();
    sendState();
    void unlisten.then((stop) => stop());
  };
}
