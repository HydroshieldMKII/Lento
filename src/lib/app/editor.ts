import type { QueryClient } from '@tanstack/react-query';
import {
  addToPlaylist,
  createPlaylist,
  deletePlaylist,
  loadPlaylists,
  removeFromPlaylist,
  renamePlaylist,
  type Cfg,
  type Loaded,
  type Playlist,
  type Route,
  type Track,
} from '../api';
import type { PlayerStore } from '../player/player';
import { libraryKey } from './library';
import { playlistOf, type AppStore, type Snap } from './store';

export function createEditor(app: AppStore, player: PlayerStore, client: QueryClient) {
  const invalidate = (r: Route) => client.invalidateQueries({ queryKey: libraryKey(r) });

  const edit = async (what: string, run: (cfg: Cfg) => Promise<unknown>, done: string) => {
    const { cfg, show } = app.getState();

    if (!cfg) return false;

    try {
      await run(cfg);
      void invalidate({ view: 'playlists' });
      show(done);

      return true;
    } catch (error) {
      show(`Could not ${what}: ${String(error)}`, 8000);

      return false;
    }
  };

  return {
    cancel: () => app.setState({ ask: null }),

    askAdd: async (tracks: Track[]) => {
      const asked = { kind: 'add' as const, tracks, lists: null };

      app.setState({ ask: asked });
      const cfg = app.getState().cfg;

      const lists = cfg
        ? await loadPlaylists(cfg)
            .then((result) => (result.items as Playlist[]).filter((playlist) => !playlist.smart))
            .catch((): Playlist[] => [])
        : [];

      if (app.getState().ask === asked) app.setState({ ask: { ...asked, lists } });
    },

    addTo: async (playlist: Playlist | null, tracks: Track[], typed: string) => {
      const name = typed.trim();

      if (!playlist && !name) return;
      app.setState({ ask: null });

      const ok = playlist
        ? await edit('add to the playlist', (cfg) => addToPlaylist(cfg, playlist, tracks), `Added to ${playlist.title}`)
        : await edit('create the playlist', (cfg) => createPlaylist(cfg, name, tracks), `Created ${name}`);

      if (ok && playlist) void invalidate({ playlist });
    },

    removeTrack: async (playlist: Playlist, track: Track) => {
      if (await edit('remove the track', (cfg) => removeFromPlaylist(cfg, playlist, track), `Removed from ${playlist.title}`)) void invalidate({ playlist });
    },

    rename: async (playlist: Playlist, typed: string) => {
      const title = typed.trim();

      app.setState({ ask: null });
      if (!title || title === playlist.title) return;
      if (!(await edit('rename the playlist', (cfg) => renamePlaylist(cfg, playlist, title), `Renamed to ${title}`))) return;
      const renamed = { ...playlist, title };
      const { origin } = player.getState();

      if (origin?.ratingKey === playlist.ratingKey) player.setState({ origin: { ...origin, title } });

      const renameIn = (list: Snap[]) =>
        list.map((snap) =>
          'playlist' in snap.route && snap.route.playlist.ratingKey === playlist.ratingKey ? { ...snap, route: { playlist: renamed }, title } : snap,
        );

      const { trail, ahead, route } = app.getState();

      app.setState({ trail: renameIn(trail), ahead: renameIn(ahead) });
      if (playlistOf(route)?.ratingKey !== playlist.ratingKey) return;
      client.setQueryData<Loaded>(libraryKey({ playlist: renamed }), (data) => data && { ...data, title });
      app.setState({ route: { playlist: renamed } });
    },

    remove: async (playlist: Playlist) => {
      app.setState({ ask: null });
      if (!(await edit('delete the playlist', (cfg) => deletePlaylist(cfg, playlist), `Deleted ${playlist.title}`))) return;
      if (player.getState().origin?.ratingKey === playlist.ratingKey) player.setState({ origin: null });
      const { trail, ahead, route, nav } = app.getState();

      if (playlistOf(route)?.ratingKey === playlist.ratingKey) {
        nav('playlists');

        return;
      }

      const other = (snap: Snap) => !('playlist' in snap.route && snap.route.playlist.ratingKey === playlist.ratingKey);

      app.setState({ trail: trail.filter(other), ahead: ahead.filter(other) });
    },
  };
}
