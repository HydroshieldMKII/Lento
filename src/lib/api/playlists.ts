import { api, machineId, q } from './http';
import type { Cfg, Playlist, Track } from './types';

const itemsUri = async (cfg: Cfg, tracks: Track[]) =>
  q(`server://${await machineId(cfg)}/com.plexapp.plugins.library/library/metadata/${tracks.map((t) => t.ratingKey).join(',')}`);

export const addToPlaylist = async (cfg: Cfg, p: Playlist, tracks: Track[]) =>
  api(cfg, `/playlists/${q(p.ratingKey)}/items?uri=${await itemsUri(cfg, tracks)}`, 'PUT');
export const createPlaylist = async (cfg: Cfg, title: string, tracks: Track[]) =>
  api(cfg, `/playlists?type=audio&smart=0&title=${q(title)}&uri=${await itemsUri(cfg, tracks)}`, 'POST');
export const removeFromPlaylist = (cfg: Cfg, p: Playlist, t: Track) => api(cfg, `/playlists/${q(p.ratingKey)}/items/${t.playlistItemID}`, 'DELETE');
export const renamePlaylist = (cfg: Cfg, p: Playlist, title: string) => api(cfg, `/playlists/${q(p.ratingKey)}?title=${q(title)}`, 'PUT');
export const deletePlaylist = (cfg: Cfg, p: Playlist) => api(cfg, `/playlists/${q(p.ratingKey)}`, 'DELETE');

export const scrobble = (cfg: Cfg, t: Track) => api(cfg, `/:/scrobble?key=${q(t.ratingKey)}&identifier=com.plexapp.plugins.library`);
