import { invoke } from '@tauri-apps/api/core';
import type { QueryClient } from '@tanstack/react-query';
import { api, forgetServer, routeKey, tracksOf, type Cfg, type Playlist, type Route, type Track } from '../api';
import { queueOf, type PlayerStore } from '../player/player';
import { writePref } from '../prefs';
import { createEditor } from './editor';
import { forgetLibrary } from './library';
import { playlistOf, titleOf, type AppStore } from './store';

type TrackRoute = Exclude<Route, { view: unknown } | { search: string }>;
export type Actions = ReturnType<typeof createActions>;

export function createActions(app: AppStore, player: PlayerStore, client: QueryClient, go: (route: Route) => void) {
  const editor = createEditor(app, player, client);
  const show = (text: string, ms?: number) => app.getState().show(text, ms);

  const showing = (route: Route) => {
    const state = app.getState();

    return state.page === 'library' && !state.nowOpen && routeKey(route) === routeKey(state.route);
  };

  const toArtist = (track: Track) => {
    if (track.grandparentRatingKey) go({ artist: track.grandparentRatingKey, title: track.grandparentTitle, thumb: track.grandparentThumb });
  };

  const toAlbum = (track: Track) => {
    if (!track.parentRatingKey) return;
    const title = track.parentTitle ?? '';

    go({
      album: track.parentRatingKey,
      title,
      card: {
        ratingKey: track.parentRatingKey,
        title,
        thumb: track.parentThumb,
        parentRatingKey: track.grandparentRatingKey,
        parentTitle: track.grandparentTitle,
        parentThumb: track.grandparentThumb,
      },
    });
  };

  const playRoute = async (route: TrackRoute) => {
    const cfg = app.getState().cfg;

    if (!cfg) return;

    try {
      const outcome = await player.getState().playRoute(() => tracksOf(cfg, route), 'playlist' in route ? route.playlist : null);

      if (outcome === 'played' && 'playlist' in route) app.getState().markPlayed(route.playlist.ratingKey);
      if (outcome !== 'empty') return;
    } catch {
      show(`Could not play ${titleOf(route)}`, 8000);
    }

    go(route);
  };

  const enqueue = (tracks: Track[], asNext: boolean) => {
    const outcome = player.getState().enqueue(tracks, asNext);

    if (outcome) show(outcome);
  };

  const dequeue = (pos: number) => player.getState().dequeue(pos) && show('Removed from queue');

  const move = (from: number, to: number) => player.getState().move(from, to);

  const trackMenu = (track: Track, x: number, y: number, owner: string, list: Playlist | null = null, pos: number | null = null) => {
    const inList = list && !list.smart && track.playlistItemID != null ? list : null;

    app.setState({
      menu: {
        owner,
        x,
        y,
        items: [
          { label: 'Play next', run: () => enqueue([track], true) },
          { label: 'Add to queue', run: () => enqueue([track], false) },
          { label: 'Add to playlist…', run: () => void editor.askAdd([track]) },
          ...(track.grandparentRatingKey && !showing({ artist: track.grandparentRatingKey })
            ? [{ label: 'Go to artist', group: 1, run: () => toArtist(track) }]
            : []),
          ...(track.parentRatingKey && !showing({ album: track.parentRatingKey }) ? [{ label: 'Go to album', group: 1, run: () => toAlbum(track) }] : []),
          ...(pos != null && pos > 0 ? [{ label: 'Move up', group: 2, run: () => move(pos, pos - 1) }] : []),
          ...(pos != null && pos < queueOf(player.getState()).length - 1 ? [{ label: 'Move down', group: 2, run: () => move(pos, pos + 1) }] : []),
          ...(inList ? [{ label: 'Remove from this playlist', danger: true, group: 3, run: () => void editor.removeTrack(inList, track) }] : []),
          ...(pos != null && pos !== player.getState().current ? [{ label: 'Remove from queue', danger: true, group: 3, run: () => dequeue(pos) }] : []),
        ],
      },
    });
  };

  const playlistMenu = (playlist: Playlist, x: number, y: number, owner: string) =>
    app.setState({
      menu: {
        owner,
        x,
        y,
        items: [
          { label: 'Rename…', run: () => app.setState({ ask: { kind: 'rename', p: playlist } }) },
          { label: 'Delete…', danger: true, group: 1, run: () => app.setState({ ask: { kind: 'delete', p: playlist } }) },
        ],
      },
    });

  const addAll = (route: TrackRoute) => {
    const cfg = app.getState().cfg;

    if (!cfg) return;

    void editor.askAdd(tracksOf(cfg, route), `Could not load ${titleOf(route)}`);
  };

  const albumMenu = (route: TrackRoute, x: number, y: number, owner: string) =>
    app.setState({ menu: { owner, x, y, items: [{ label: 'Add to playlist…', run: () => addAll(route) }] } });

  return {
    editor,
    toArtist,
    toAlbum,
    playRoute,
    enqueue,
    trackMenu,
    move,
    playlistMenu,
    albumMenu,

    play: (list: Track[], index: number, shuffled: boolean) => {
      const playlist = playlistOf(app.getState().route);

      if (playlist) app.getState().markPlayed(playlist.ratingKey);

      return player.getState().play(list, index, shuffled, playlist);
    },

    jump: (index: number) => {
      const state = player.getState();

      state.start(index).then(
        () => state.setPaused(false),
        () => {},
      );
    },

    queueMenu: (index: number, x: number, y: number) => {
      const track = queueOf(player.getState())[index];

      if (track) trackMenu(track, x, y, `queue:${index}`, null, index);
    },

    closeMenu: () => app.getState().closeMenu(),

    playlistOptions: (playlist: Playlist, x: number, y: number) => playlistMenu(playlist, x, y, 'playlist-more'),

    save: async (next: Cfg, signal?: AbortSignal): Promise<string | null> => {
      try {
        if (!(await api(next, '/'))?.MediaContainer) return 'that address is not a Plex server';
      } catch (error) {
        return String(error);
      }

      if (signal?.aborted) return 'cancelled';

      const { page, cfg: old, route } = app.getState();

      const changed = old?.url !== next.url || old.token !== next.token;

      if (changed) player.getState().clear();
      app.setState({ cfg: next });
      forgetServer();
      forgetLibrary(client);
      writePref('cfg', next);
      invoke('token_save', { token: next.token }).catch(() => {});
      if (page !== 'settings') {
        if (changed) app.getState().nav('playlists');
        else app.getState().open(route);
      } else if (changed) app.setState({ trail: [], ahead: [], root: 'playlists', route: { view: 'playlists' }, sort: null, gridQuery: '' });

      return null;
    },
  };
}
