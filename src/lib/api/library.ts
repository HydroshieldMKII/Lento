import type { COPY } from './copy';
import { LABELS } from './copy';
import { plural, counted, total } from './format';
import { api, items, page, perSection, playable, q } from './http';
import { byTitle, popular } from './sort';
import type { Album, Artist, Cfg, HistoryEntry, Loaded, Playlist, Track, TracksOf } from './types';

export function mapHistory(plays: HistoryEntry[], full: Track[]) {
  const byKey = new Map(full.map((t) => [t.ratingKey, t]));

  return plays.filter((e) => e.type === 'track').flatMap((e) => byKey.get(e.ratingKey) ?? []);
}

function trackView(title: string, list: Track[], empty: keyof typeof COPY): Extract<Loaded, { kind: 'tracks' }> {
  const items = playable(list);

  return { title, summary: items.length ? `${plural(items.length, 'track')} · ${total(items)}` : '', kind: 'tracks', items, empty };
}

const tracksPath = (r: TracksOf) =>
  'playlist' in r
    ? `/playlists/${q(r.playlist.ratingKey)}/items`
    : 'album' in r
      ? `/library/metadata/${q(r.album)}/children`
      : `/library/metadata/${q(r.artist)}/allLeaves`;

export async function loadPlaylists(cfg: Cfg): Promise<Loaded> {
  const lists = items(await api<Playlist>(cfg, '/playlists?playlistType=audio'));

  return { title: LABELS.playlists, summary: counted(lists.length, 'playlist'), kind: 'grid', items: lists, empty: 'playlists' };
}

export async function loadPlaylist(cfg: Cfg, p: Playlist): Promise<Loaded> {
  return { ...trackView(p.title, items(await api<Track>(cfg, tracksPath({ playlist: p }))), p.smart ? 'smart' : 'playlist'), cover: p.composite };
}

const sectionItems = async <T extends { title: string; titleSort?: string }>(cfg: Cfg, type: number) =>
  (await perSection<T>(cfg, (key) => `/library/sections/${key}/all?type=${type}&sort=titleSort`)).sort(byTitle);

export async function loadArtists(cfg: Cfg): Promise<Loaded> {
  const list = await sectionItems<Artist>(cfg, 8);

  return { title: LABELS.artists, summary: counted(list.length, 'artist'), kind: 'artists', items: list, empty: 'artists' };
}

export async function loadAlbums(cfg: Cfg): Promise<Loaded> {
  const list = await sectionItems<Album>(cfg, 9);

  return { title: LABELS.albums, summary: counted(list.length, 'album'), kind: 'albums', items: list, empty: 'albums' };
}

export async function loadArtist(cfg: Cfg, id: string): Promise<Loaded> {
  const [meta, kids, leaves] = await Promise.all([
    api<Artist>(cfg, `/library/metadata/${q(id)}`),
    api<Album>(cfg, `/library/metadata/${q(id)}/children`),
    api<Track>(cfg, tracksPath({ artist: id })),
  ]);

  const artist = items(meta)[0] ?? { ratingKey: id, title: '' };

  const releases = items(kids),
    list = playable(items(leaves));

  return {
    title: artist.title,
    summary: list.length ? `${plural(releases.length, 'release')} · ${plural(list.length, 'track')}` : '',
    kind: 'artist',
    artist,
    top: popular(list),
    releases,
    items: list,
    empty: 'artist',
  };
}

const albumHead = (a: Album) => ({
  cover: a.thumb,
  albumArtist: a.parentRatingKey ? { id: a.parentRatingKey, title: a.parentTitle ?? '', thumb: a.parentThumb } : undefined,
});

export const albumPlaceholder = (a: Album): Loaded => ({
  ...trackView(a.title, [], 'album'),
  summary: a.year ? String(a.year) : '',
  ...albumHead(a),
});

export async function loadAlbum(cfg: Cfg, id: string): Promise<Loaded> {
  const [meta, kids] = await Promise.all([api<Album>(cfg, `/library/metadata/${q(id)}`), api<Track>(cfg, tracksPath({ album: id }))]);
  const album = items(meta)[0] ?? { ratingKey: id, title: '' };
  const v = trackView(album.title, items(kids), 'album');
  const list = v.items;
  const summary = list.length ? [album.year, plural(list.length, 'track'), total(list)].filter(Boolean).join(' · ') : '';

  return { ...v, summary, ...albumHead(album) };
}

export const tracksOf = async (cfg: Cfg, r: TracksOf) => playable(items(await api<Track>(cfg, tracksPath(r))));

export async function loadRecent(cfg: Cfg): Promise<Loaded> {
  const all = await perSection<Track>(cfg, (key) => `/library/sections/${key}/all?type=10&sort=addedAt:desc${page}`);

  return trackView(LABELS.recent, all.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).slice(0, 200), 'recent');
}

export async function loadHistory(cfg: Cfg): Promise<Loaded> {
  const all = await perSection<HistoryEntry>(cfg, (key) => `/status/sessions/history/all?librarySectionID=${key}&sort=viewedAt:desc${page}`);

  const plays = all
    .filter((e) => e.type === 'track')
    .sort((a, b) => (b.viewedAt ?? 0) - (a.viewedAt ?? 0))
    .slice(0, 200);

  if (!plays.length) return trackView(LABELS.history, [], 'history');
  const keys = [...new Set(plays.map((e) => e.ratingKey))];

  return trackView(LABELS.history, mapHistory(plays, items(await api<Track>(cfg, `/library/metadata/${keys.map(q).join(',')}`))), 'history');
}
