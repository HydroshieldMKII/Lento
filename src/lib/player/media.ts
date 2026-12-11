import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { artUrlFor, trackArt } from '../api';
import type { AppStore } from '../app/store';
import { trackOf, type PlayerState, type PlayerStore } from './player';

export function mediaControls(store: PlayerStore, app: AppStore) {
  const sendTrack = (state: PlayerState) => {
    const t = trackOf(state);
    const c = app.getState().cfg;

    if (!c || !state.source.length) {
      invoke('media_track', { title: '', artist: '', album: '', duration: null, art: null }).catch(() => {});

      return;
    }

    if (!t) return;

    const path = trackArt(t);

    invoke('media_track', {
      title: t.title ?? '',
      artist: t.grandparentTitle ?? '',
      album: t.parentTitle ?? '',
      duration: t.duration ? t.duration / 1000 : null,
      art: path ? artUrlFor(c, path, 328) : null,
    }).catch(() => {});
  };

  let told = { state: '', key: '', t: 0, position: 0 };

  const sendState = (s: PlayerState) => {
    const track = trackOf(s);
    const state = !track ? 'stopped' : s.status.paused ? 'paused' : 'playing';
    const key = track?.ratingKey ?? '';
    const position = s.status.position;
    const moved = state !== 'playing' && Math.abs(position - told.position) > 1;

    if (state === told.state && key === told.key && !moved && (state !== 'playing' || Date.now() - told.t < 1000)) return;
    told = { state, key, t: Date.now(), position };
    invoke('media_state', { state, position }).catch(() => {});
  };

  const sync = (s: PlayerState, prev?: PlayerState) => {
    if (prev?.current !== s.current || prev.source !== s.source || prev.order !== s.order) sendTrack(s);
    sendState(s);
  };

  sync(store.getState());
  const unsubscribe = store.subscribe(sync);

  const unsubscribeCfg = app.subscribe((s, prev) => {
    if (s.cfg !== prev.cfg) sendTrack(store.getState());
  });

  const unlisten = listen<[string, number]>('media', ({ payload: [action, secs] }) => {
    const player = store.getState();

    if (action === 'play' || action === 'pause') player.setPaused(action === 'pause');
    else if (action === 'toggle') {
      if (trackOf(player)) player.setPaused(!player.status.paused);
    } else if (action === 'next') void player.next();
    else if (action === 'previous') void player.prev();
    else if (action === 'seek') void player.seek(secs);
    else if (action === 'skip') player.skip(secs);
  });

  return () => {
    unsubscribe();
    unsubscribeCfg();
    void unlisten.then((stop) => stop());
  };
}
