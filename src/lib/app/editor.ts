import type { QueryClient } from '@tanstack/react-query';
import {
  addToPlaylist,
  createPlaylist,
  deletePlaylist,
  loadPlaylists,
  movePlaylistItem,
  removeFromPlaylist,
  tracksOf,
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

  const edit = async (what: string, run: (cfg: Cfg) => Promise<unknown>, done: string, undo?: () => void) => {
    const { cfg, show } = app.getState();

    if (!cfg) return false;

    try {
      await run(cfg);
      void invalidate({ view: 'playlists' });
      show(done, 3500, undo);

      return true;
    } catch (error) {
      show(`Could not ${what}: ${String(error)}`, 8000);

      return false;
    }
  };

  return {
    cancel: () => app.setState({ ask: null }),

    askAdd: async (source: Track[] | Promise<Track[]>, failure = '') => {
      const asked = { kind: 'add' as const, tracks: Array.isArray(source) ? source : [], lists: null };

      app.setState({ ask: asked });
      const cfg = app.getState().cfg;

      const lists = cfg
        ? loadPlaylists(cfg).then(
            (result) => (result.items as Playlist[]).filter((playlist) => !playlist.smart),
            () => null,
          )
        : Promise.resolve([]);

      let tracks: Track[];

      try {
        tracks = await source;
      } catch {
        if (app.getState().ask === asked) app.setState({ ask: null });
        app.getState().show(failure, 8000);

        return;
      }

      const found = await lists;

      if (app.getState().ask === asked) app.setState({ ask: { ...asked, tracks, lists: found ?? [], failed: found == null } });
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
      const loaded = client.getQueryData<Loaded>(libraryKey({ playlist }));
      const items = loaded?.kind === 'tracks' ? loaded.items : [];
      const at = items.findIndex((t) => t.playlistItemID === track.playlistItemID);
      const after = at > 0 ? items[at - 1]?.playlistItemID : undefined;

      const putBack = async (cfg: Cfg) => {
        await addToPlaylist(cfg, playlist, [track]);
        const added = (await tracksOf(cfg, { playlist })).reverse().find((t) => t.ratingKey === track.ratingKey);

        if (added?.playlistItemID != null && at >= 0) await movePlaylistItem(cfg, playlist, added.playlistItemID, after);
      };

      const server = app.getState().cfg;

      const undo = () => {
        const now = app.getState().cfg;

        if (now?.url !== server?.url || now?.token !== server?.token) return;

        void edit('put the track back', putBack, `Put back in ${playlist.title}`).then((ok) => {
          if (ok) void invalidate({ playlist });
        });
      };

      const removed = await edit('remove the track', (cfg) => removeFromPlaylist(cfg, playlist, track), `Removed from ${playlist.title}`, undo);

      if (!removed) return;

      client.setQueryData<Loaded>(libraryKey({ playlist }), (d) =>
        d?.kind === 'tracks' ? { ...d, items: d.items.filter((t) => t.playlistItemID !== track.playlistItemID) } : d,
      );

      void invalidate({ playlist });
    },

    rename: async (playlist: Playlist, typed: string) => {
      const title = typed.trim();

      app.setState({ ask: null });
      if (!title || title === playlist.title) return;
      if (!(await edit('rename the playlist', (cfg) => renamePlaylist(cfg, playlist, title), `Renamed to ${title}`))) return;
      const renamed = { ...playlist, title };

      client.setQueryData<Loaded>(libraryKey({ view: 'playlists' }), (d) =>
        d?.kind === 'grid' ? { ...d, items: d.items.map((p) => (p.ratingKey === playlist.ratingKey ? { ...p, title } : p)) } : d,
      );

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

      client.setQueryData<Loaded>(libraryKey({ view: 'playlists' }), (d) =>
        d?.kind === 'grid' ? { ...d, items: d.items.filter((p) => p.ratingKey !== playlist.ratingKey) } : d,
      );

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
