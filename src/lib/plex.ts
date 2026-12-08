import { convertFileSrc, invoke } from '@tauri-apps/api/core';

export type Cfg = { url: string; token: string };
export type Status = { index: number | null; position: number; rate: number; paused: boolean; error: string | null; busy: boolean; ended: boolean };
export type Track = {
  ratingKey: string;
  title?: string;
  grandparentTitle?: string;
  parentTitle?: string;
  duration?: number;
  addedAt?: number;
  thumb?: string;
  playlistItemID?: number;
  parentThumb?: string;
  grandparentRatingKey?: string;
  parentRatingKey?: string;
  ratingCount?: number;
  viewCount?: number;
  grandparentThumb?: string;
  Media?: { audioCodec?: string; Part?: { key: string; Stream?: { streamType: number; key?: string; timed?: boolean | number | string; codec?: string; format?: string }[] }[] }[];
};
export type Playlist = { ratingKey: string; title: string; leafCount?: number; duration?: number; composite?: string; smart?: boolean; addedAt?: number; lastViewedAt?: number };
type Artist = { ratingKey: string; title: string; titleSort?: string; thumb?: string; addedAt?: number; lastViewedAt?: number };
export type Album = { ratingKey: string; title: string; titleSort?: string; parentTitle?: string; parentRatingKey?: string; year?: number; thumb?: string; leafCount?: number; addedAt?: number; lastViewedAt?: number };
export type Route =
  | { view: 'playlists' | 'recent' | 'history' | 'artists' | 'albums' }
  | { search: string }
  | { playlist: Playlist }
  | { artist: string; title?: string }
  | { album: string; title?: string };
export type Card = { key: string; title: string; sub: string; thumb?: string; round?: boolean };
type HistoryEntry = { ratingKey: string; type?: string; viewedAt?: number };
export type Repeat = 'off' | 'all' | 'one';
export type Loaded =
  | { title: string; summary: string; kind: 'grid'; items: Playlist[]; empty: keyof typeof COPY }
  | { title: string; summary: string; kind: 'artists'; items: Artist[]; empty: keyof typeof COPY }
  | { title: string; summary: string; kind: 'albums'; items: Album[]; empty: keyof typeof COPY }
  | { title: string; summary: string; kind: 'artist'; artist: Artist; top: Track[]; releases: Album[]; items: Track[]; empty: keyof typeof COPY }
  | { title: string; summary: string; kind: 'tracks'; items: Track[]; empty: keyof typeof COPY; cover?: string; albumArtist?: { id: string; title: string } };

export const LABELS = { playlists: 'Playlists', recent: 'Recently added', history: 'History', search: 'Search', artists: 'Artists', albums: 'Albums' };
export const COPY = {
  playlists: ['No playlists yet', 'Start one from any track: right-click it and choose Add to playlist.'],
  smart: ['This smart playlist is empty', 'Its rules match no tracks yet: edit them in Plex.'],
  playlist: ['This playlist is empty', 'Add tracks from Recently added or History: right-click a track, then Add to playlist.'],
  recent: ['Nothing added recently'],
  history: ['Nothing played yet', 'Tracks you play past 90% show up here.'],
  connect: ['Connect to your Plex server', 'Enter its address and your token to start.'],
  artists: ['No artists'],
  albums: ['No albums'],
  artist: ['No tracks by this artist'],
  album: ['No tracks on this album'],
  error: ['Could not load this view'],
} satisfies Record<string, [string, string?]>;

type Container<T> = { MediaContainer?: { Metadata?: T[]; Directory?: any[]; Hub?: { type: string; Metadata?: any[]; Directory?: any[] }[]; machineIdentifier?: string } } | null;

const base = (cfg: Cfg) => cfg.url.replace(/\/+$/, '');
type Method = 'GET' | 'PUT' | 'POST' | 'DELETE';
const onServer = (path: unknown) => typeof path === 'string' && /^\/(?![/\\])/.test(path);
export const api = <T>(cfg: Cfg, path: string, method: Method = 'GET') =>
  onServer(path)
    ? invoke<Container<T>>('plex', { url: base(cfg) + path, token: cfg.token, method })
    : Promise.reject(new Error(`not a server path: ${path}`));
const items = <T>(r: Container<T>): T[] => r?.MediaContainer?.Metadata ?? [];
const q = encodeURIComponent;
const page = '&X-Plex-Container-Start=0&X-Plex-Container-Size=200';

export const urlOf = (cfg: Cfg, t: Track) => `${base(cfg)}${t.Media![0].Part![0].key}?X-Plex-Token=${q(cfg.token)}`;
export const artUrlFor = (cfg: Cfg, path: string, px: number) =>
  `${base(cfg)}/photo/:/transcode?width=${px}&height=${px}&minSize=1&upscale=1&url=${q(path)}`;

export function playOrder(n: number, start: number, shuffle: boolean): number[] {
  const all = [...Array(n).keys()];
  if (!shuffle || !n) return all;
  const rest = all.filter((i) => i !== start);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [start, ...rest];
}

export function reorder(order: number[], current: number, listLen: number, on: boolean): { order: number[]; current: number } {
  const playing = order[current];
  const list = order.filter((i) => i < listLen).sort((a, b) => a - b);
  const before = order.slice(0, current).filter((i) => i >= listLen);
  const after = order.slice(current + 1).filter((i) => i >= listLen);
  if (on) {
    const pool = playing < listLen ? list : [...list, playing];
    const s = playOrder(pool.length, pool.indexOf(playing), true).map((k) => pool[k]);
    return { order: [...before, s[0], ...after, ...s.slice(1)], current: before.length };
  }
  const anchor = playing < listLen ? playing : (order.slice(0, current).filter((i) => i < listLen).at(-1) ?? -1);
  const head = list.filter((i) => i <= anchor && i !== playing);
  return { order: [...head, ...before, playing, ...after, ...list.filter((i) => i > anchor)], current: head.length + before.length };
}

export const coverSrc = (cfg: Cfg, path: string, px: number) => `${convertFileSrc('cover', 'art')}?u=${q(artUrlFor(cfg, path, px))}`;

export const playable = (list: Track[]) => list.filter((t) => onServer(t.Media?.[0]?.Part?.[0]?.key));
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const counted = (n: number, word: string) => (n ? plural(n, word) : '');
export const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const trackArt = (t: Track) => t.parentThumb ?? t.thumb ?? t.grandparentThumb;
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const added = (t: Track) => (t.addedAt ? dateFmt.format(t.addedAt * 1000) : '');

export type SortKey = 'title' | 'album' | 'added' | 'duration';
export type Sort = { key: SortKey; desc: boolean } | null;
const sortValue: Record<SortKey, (t: Track) => string | number> = {
  title: (t) => t.title ?? '',
  album: (t) => t.parentTitle ?? '',
  added: (t) => t.addedAt ?? 0,
  duration: (t) => t.duration ?? 0,
};
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byTitle = (a: { title: string; titleSort?: string }, b: { title: string; titleSort?: string }) => collator.compare(a.titleSort ?? a.title, b.titleSort ?? b.title);
export function sortTracks(list: Track[], sort: Sort): Track[] {
  if (!sort) return list;
  const v = sortValue[sort.key];
  return [...list].sort((a, b) => {
    const x = v(a), y = v(b);
    const c = typeof x === 'string' ? collator.compare(x, y as string) : x - (y as number);
    return sort.desc ? -c : c;
  });
}

export type CardSort = 'recent' | 'title' | 'added';
type Sortable = { ratingKey: string; title: string; titleSort?: string; addedAt?: number; lastViewedAt?: number };
export function sortCards<T extends Sortable>(items: T[], order: CardSort, played: Record<string, number> = {}): T[] {
  const last = (x: T) => Math.max(played[x.ratingKey] ?? 0, (x.lastViewedAt ?? 0) * 1000);
  return [...items].sort(
    order === 'title' ? byTitle
    : order === 'added' ? (a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)
    : (a, b) => last(b) - last(a),
  );
}

export const byline = (t: Track) => [t.grandparentTitle, t.parentTitle].filter(Boolean).join(' · ');

export function minutes(ms: number) {
  const min = Math.round(ms / 60000);
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}
export const total = (tracks: Track[]) => minutes(tracks.reduce((s, t) => s + (t.duration ?? 0), 0));

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function mapHistory(plays: HistoryEntry[], full: Track[]) {
  const byKey = new Map(full.map((t) => [t.ratingKey, t]));
  return plays.filter((e) => e.type === 'track').flatMap((e) => byKey.get(e.ratingKey) ?? []);
}

function trackView(title: string, list: Track[], empty: keyof typeof COPY): Extract<Loaded, { kind: 'tracks' }> {
  const items = playable(list);
  return { title, summary: items.length ? `${plural(items.length, 'track')} · ${total(items)}` : '', kind: 'tracks', items, empty };
}

type TracksOf = { playlist: Playlist } | { album: string } | { artist: string };
const tracksPath = (r: TracksOf) =>
  'playlist' in r ? `/playlists/${q(r.playlist.ratingKey)}/items` : 'album' in r ? `/library/metadata/${q(r.album)}/children` : `/library/metadata/${q(r.artist)}/allLeaves`;

export async function loadPlaylists(cfg: Cfg): Promise<Loaded> {
  const lists = items(await api<Playlist>(cfg, '/playlists?playlistType=audio'));
  return { title: LABELS.playlists, summary: counted(lists.length, 'playlist'), kind: 'grid', items: lists, empty: 'playlists' };
}

export async function loadPlaylist(cfg: Cfg, p: Playlist): Promise<Loaded> {
  return { ...trackView(p.title, items(await api<Track>(cfg, tracksPath({ playlist: p }))), p.smart ? 'smart' : 'playlist'), cover: p.composite };
}

const perServer = <T>(load: (cfg: Cfg) => Promise<T>) => {
  let memo: { url: string; p: Promise<T> } | null = null;
  const get = (cfg: Cfg) => {
    if (memo?.url !== cfg.url) {
      const p = load(cfg);
      memo = { url: cfg.url, p };
      p.catch(() => memo?.p === p && (memo = null));
    }
    return memo.p;
  };
  return Object.assign(get, { forget: () => (memo = null) });
};

export const musicSections = perServer((cfg) =>
  api<never>(cfg, '/library/sections').then((r) => (r?.MediaContainer?.Directory ?? []).filter((d: { type: string }) => d.type === 'artist') as { key: string }[]),
);

const perSection = async <T>(cfg: Cfg, path: (key: string) => string) =>
  (await Promise.all((await musicSections(cfg)).map((s) => api<T>(cfg, path(q(s.key)))))).flatMap(items);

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

export const popular = (tracks: Track[]) =>
  [...tracks].sort((a, b) => (b.ratingCount ?? 0) - (a.ratingCount ?? 0) || (b.viewCount ?? 0) - (a.viewCount ?? 0)).slice(0, 10);

export async function loadArtist(cfg: Cfg, id: string): Promise<Loaded> {
  const [meta, kids, leaves] = await Promise.all([
    api<Artist>(cfg, `/library/metadata/${q(id)}`),
    api<Album>(cfg, `/library/metadata/${q(id)}/children`),
    api<Track>(cfg, tracksPath({ artist: id })),
  ]);
  const artist = items(meta)[0] ?? { ratingKey: id, title: '' };
  const releases = items(kids), list = playable(items(leaves));
  return {
    title: artist.title, summary: list.length ? `${plural(releases.length, 'release')} · ${plural(list.length, 'track')}` : '',
    kind: 'artist', artist, top: popular(list), releases, items: list, empty: 'artist',
  };
}

export async function loadAlbum(cfg: Cfg, id: string): Promise<Loaded> {
  const [meta, kids] = await Promise.all([api<Album>(cfg, `/library/metadata/${q(id)}`), api<Track>(cfg, tracksPath({ album: id }))]);
  const album = items(meta)[0] ?? { ratingKey: id, title: '' };
  const v = trackView(album.title, items(kids), 'album');
  const list = v.items;
  const summary = list.length ? [album.year, plural(list.length, 'track'), total(list)].filter(Boolean).join(' · ') : '';
  return { ...v, summary, cover: album.thumb, albumArtist: album.parentRatingKey ? { id: album.parentRatingKey, title: album.parentTitle ?? '' } : undefined };
}

export function hubsOf(c: Container<never>): { artists: Artist[]; albums: Album[]; tracks: Track[] } {
  const of = (type: string) => (c?.MediaContainer?.Hub ?? []).filter((h) => h.type === type).flatMap((h) => h.Metadata ?? h.Directory ?? []).filter((x, i, l) => l.findIndex((y) => y.ratingKey === x.ratingKey) === i);
  return { artists: of('artist').slice(0, 8), albums: of('album').slice(0, 8), tracks: playable(of('track')).slice(0, 20) };
}

export async function search(cfg: Cfg, query: string) {
  if (!query.trim()) return { artists: [], albums: [], tracks: [] } as ReturnType<typeof hubsOf>;
  return hubsOf(await api<never>(cfg, `/hubs/search?query=${q(query.trim())}&limit=20`));
}

export const tracksOf = async (cfg: Cfg, r: TracksOf) => playable(items(await api<Track>(cfg, tracksPath(r))));

export const albumLine = (a: Album, withArtist: boolean) => [withArtist ? a.parentTitle : '', a.year].filter(Boolean).join(' · ');

export const artistRoute = (a: { ratingKey: string; title: string }) => ({ artist: a.ratingKey, title: a.title });
export const albumRoute = (a: { ratingKey: string; title: string }) => ({ album: a.ratingKey, title: a.title });

export const routeKey = (r: Route) =>
  'view' in r ? `view:${r.view}` : 'search' in r ? 'search' : 'playlist' in r ? `playlist:${r.playlist.ratingKey}` : 'artist' in r ? `artist:${r.artist}` : `album:${r.album}`;

export const playlistCard = (p: Playlist): Card => ({
  key: p.ratingKey, title: p.title, thumb: p.composite,
  sub: `${p.smart ? 'Smart playlist · ' : ''}${plural(p.leafCount ?? 0, 'track')}${p.duration && p.duration >= 60000 ? ` · ${minutes(p.duration)}` : ''}`,
});
export const artistCard = (a: Artist): Card => ({ key: a.ratingKey, title: a.title, sub: '', thumb: a.thumb, round: true });
export const albumCard = (a: Album, withArtist = true): Card => ({ key: a.ratingKey, title: a.title, sub: albumLine(a, withArtist), thumb: a.thumb });

export async function loadRecent(cfg: Cfg): Promise<Loaded> {
  const all = await perSection<Track>(cfg, (key) => `/library/sections/${key}/all?type=10&sort=addedAt:desc${page}`);
  return trackView(LABELS.recent, all.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).slice(0, 200), 'recent');
}

export async function loadHistory(cfg: Cfg): Promise<Loaded> {
  const all = await perSection<HistoryEntry>(cfg, (key) => `/status/sessions/history/all?librarySectionID=${key}&sort=viewedAt:desc${page}`);
  const plays = all.filter((e) => e.type === 'track').sort((a, b) => (b.viewedAt ?? 0) - (a.viewedAt ?? 0)).slice(0, 200);
  if (!plays.length) return trackView(LABELS.history, [], 'history');
  const keys = [...new Set(plays.map((e) => e.ratingKey))];
  return trackView(LABELS.history, mapHistory(plays, items(await api<Track>(cfg, `/library/metadata/${keys.map(q).join(',')}`))), 'history');
}

const machineId = perServer((cfg) => api(cfg, '/').then((r) => r?.MediaContainer?.machineIdentifier ?? Promise.reject('the server did not say who it is')));
export const forgetServer = () => (musicSections.forget(), machineId.forget());
const itemsUri = async (cfg: Cfg, tracks: Track[]) =>
  q(`server://${await machineId(cfg)}/com.plexapp.plugins.library/library/metadata/${tracks.map((t) => t.ratingKey).join(',')}`);
export const addToPlaylist = async (cfg: Cfg, p: Playlist, tracks: Track[]) => api(cfg, `/playlists/${q(p.ratingKey)}/items?uri=${await itemsUri(cfg, tracks)}`, 'PUT');
export const createPlaylist = async (cfg: Cfg, title: string, tracks: Track[]) =>
  api(cfg, `/playlists?type=audio&smart=0&title=${q(title)}&uri=${await itemsUri(cfg, tracks)}`, 'POST');
export const removeFromPlaylist = (cfg: Cfg, p: Playlist, t: Track) => api(cfg, `/playlists/${q(p.ratingKey)}/items/${t.playlistItemID}`, 'DELETE');
export const renamePlaylist = (cfg: Cfg, p: Playlist, title: string) => api(cfg, `/playlists/${q(p.ratingKey)}?title=${q(title)}`, 'PUT');
export const deletePlaylist = (cfg: Cfg, p: Playlist) => api(cfg, `/playlists/${q(p.ratingKey)}`, 'DELETE');

export const scrobble = (cfg: Cfg, t: Track) => api(cfg, `/:/scrobble?key=${q(t.ratingKey)}&identifier=com.plexapp.plugins.library`);

export type Lyrics = { timed: boolean; lines: { at: number | null; text: string }[] };

export function lyricStream(meta: Container<Track>): { key: string; timed: boolean } | null {
  const all = (items(meta)[0]?.Media ?? []).flatMap((m) => m.Part ?? []).flatMap((p) => p.Stream ?? []);
  const found = all.filter((s) => s.streamType === 4 && s.key).map((s) => ({
    key: s.key!,
    timed: (!!s.timed && String(s.timed) !== '0' && s.timed !== 'false') || s.codec === 'lrc' || s.format === 'lrc',
  }));
  return found.find((s) => s.timed) ?? found[0] ?? null;
}

const tags = /^(?:\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\])+/;

export function parseLyrics(body: unknown): Lyrics | null {
  if (typeof body === 'string') {
    if (body.trimStart().startsWith('<')) return null;
    const rows = body.replace(/^\uFEFF/, '').split(/\r?\n/);
    let offset = 0;
    const timed: { at: number; text: string }[] = [];
    for (const row of rows) {
      const head = row.trim().match(tags);
      if (!head) {
        const o = row.trim().match(/^\[offset:\s*([+-]?\d+)\s*\]$/i);
        if (o) offset = Number(o[1]) / 1000;
        continue;
      }
      const text = row.trim().slice(head[0].length).replace(/<\d+:\d{2}(?:[.:]\d{1,3})?>/g, '').trim();
      for (const [, m, s, f] of head[0].matchAll(/\[(\d+):(\d{2})(?:[.:](\d{1,3}))?\]/g))
        timed.push({ at: Number(m) * 60 + Number(s) + (f ? Number(f) / 10 ** f.length : 0), text });
    }
    if (timed.length)
      return { timed: true, lines: timed.map((l) => ({ at: Math.max(0, l.at - offset), text: l.text })).sort((a, b) => a.at - b.at) };
    const lines = rows.filter((r) => !/^\[(?:ar|al|ti|au|by|re|ve|la|lang|length|offset|#):[^\]]*\]$/i.test(r.trim())).map((r) => ({ at: null, text: r.trim() }));
    while (lines.length && !lines[lines.length - 1].text) lines.pop();
    return lines.length ? { timed: false, lines } : null;
  }
  const raw = (body as any)?.MediaContainer?.Lyrics?.[0]?.Line;
  if (!Array.isArray(raw)) return null;
  const lines = raw.map((l: any) => {
    const spans: any[] = Array.isArray(l?.Span) ? l.Span : [];
    const ms = spans[0]?.startOffset;
    return { at: typeof ms === 'number' ? ms / 1000 : null, text: spans.map((s) => s?.text ?? '').join('') };
  });
  return lines.length ? { timed: lines.some((l) => l.at != null), lines } : null;
}

export async function loadLyrics(cfg: Cfg, t: Track): Promise<Lyrics | null> {
  const stream = lyricStream(await api<Track>(cfg, `/library/metadata/${q(t.ratingKey)}`));
  if (!stream) return null;
  try {
    return parseLyrics(await api(cfg, stream.key));
  } catch (e) {
    if (/answered 404/.test(String(e))) return null;
    throw e;
  }
}
