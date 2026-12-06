import { convertFileSrc, invoke } from '@tauri-apps/api/core';

export type Cfg = { url: string; token: string };
export type Status = { index: number | null; position: number; rate: number; paused: boolean; error: string | null };
export type Track = {
  ratingKey: string;
  title?: string;
  grandparentTitle?: string;
  parentTitle?: string;
  duration?: number;
  addedAt?: number;
  thumb?: string;
  parentThumb?: string;
  grandparentThumb?: string;
  Media?: { audioCodec?: string; Part?: { key: string }[] }[];
};
export type Playlist = { ratingKey: string; title: string; leafCount?: number; composite?: string };
export type HistoryEntry = { ratingKey: string; type?: string };
export type View = 'playlists' | 'recent' | 'history';
export type Repeat = 'off' | 'all' | 'one';
export type Loaded =
  | { title: string; summary: string; kind: 'grid'; items: Playlist[]; empty: keyof typeof COPY }
  | { title: string; summary: string; kind: 'tracks'; items: Track[]; empty: keyof typeof COPY };

export const LABELS: Record<View, string> = { playlists: 'Playlists', recent: 'Recently added', history: 'History' };
export const COPY = {
  playlists: ['No playlists yet', 'Create one in Plex and it shows up here.'],
  playlist: ['This playlist is empty'],
  recent: ['Nothing added recently'],
  history: ['Nothing played yet', 'Tracks you play past 90% show up here.'],
  connect: ['Connect to your Plex server', 'Enter its address and your token to start.'],
  error: ['Could not load this view'],
} satisfies Record<string, [string, string?]>;

type Container<T> = { MediaContainer?: { Metadata?: T[]; Directory?: { type: string; key: string }[] } } | null;

const base = (cfg: Cfg) => cfg.url.replace(/\/+$/, '');
export const api = <T>(cfg: Cfg, path: string) => invoke<Container<T>>('plex', { url: base(cfg) + path, token: cfg.token });
const items = <T>(r: Container<T>): T[] => r?.MediaContainer?.Metadata ?? [];
const page = '&X-Plex-Container-Start=0&X-Plex-Container-Size=200';

/** The original file, untranscoded: the engine plays exactly what the server stores. */
export const urlOf = (cfg: Cfg, t: Track) => `${base(cfg)}${t.Media![0].Part![0].key}?X-Plex-Token=${encodeURIComponent(cfg.token)}`;
export const artUrlFor = (cfg: Cfg, path: string, px: number) =>
  `${base(cfg)}/photo/:/transcode?width=${px}&height=${px}&minSize=1&upscale=1&url=${encodeURIComponent(path)}`;

/** Play order over n tracks: from `start` in list order, or `start` first and the rest shuffled. */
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

/** A cover through the app's `art:` scheme, which adds the token and caches on disk. */
export const coverSrc = (cfg: Cfg, path: string, px: number) => `${convertFileSrc('cover', 'art')}?u=${encodeURIComponent(artUrlFor(cfg, path, px))}`;

export const playable = (list: Track[]) => list.filter((t) => t.Media?.[0]?.Part?.[0]?.key);
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const trackArt = (t: Track) => t.parentThumb ?? t.thumb ?? t.grandparentThumb;
export const byline = (t: Track) => [t.grandparentTitle, t.parentTitle].filter(Boolean).join(' · ');

export function total(tracks: Track[]) {
  const min = Math.round(tracks.reduce((s, t) => s + (t.duration ?? 0), 0) / 60000);
  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

/** History entries carry no media; map them onto full tracks, keeping order and repeat plays. */
export function mapHistory(plays: HistoryEntry[], full: Track[]) {
  const byKey = new Map(full.map((t) => [t.ratingKey, t]));
  return plays.filter((e) => e.type === 'track').flatMap((e) => byKey.get(e.ratingKey) ?? []);
}

function trackView(title: string, list: Track[], empty: keyof typeof COPY): Loaded {
  const items = playable(list);
  return { title, summary: items.length ? `${plural(items.length, 'track')} · ${total(items)}` : '', kind: 'tracks', items, empty };
}

export async function loadPlaylists(cfg: Cfg): Promise<Loaded> {
  const lists = items(await api<Playlist>(cfg, '/playlists?playlistType=audio'));
  return { title: LABELS.playlists, summary: lists.length ? plural(lists.length, 'playlist') : '', kind: 'grid', items: lists, empty: 'playlists' };
}

export async function loadPlaylist(cfg: Cfg, p: Playlist): Promise<Loaded> {
  return trackView(p.title, items(await api<Track>(cfg, `/playlists/${p.ratingKey}/items`)), 'playlist');
}

export async function loadRecent(cfg: Cfg): Promise<Loaded> {
  const sections = ((await api(cfg, '/library/sections'))?.MediaContainer?.Directory ?? []).filter((d) => d.type === 'artist');
  const all = (await Promise.all(sections.map((s) => api<Track>(cfg, `/library/sections/${s.key}/all?type=10&sort=addedAt:desc${page}`)))).flatMap(items);
  return trackView(LABELS.recent, all.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0)).slice(0, 200), 'recent');
}

export async function loadHistory(cfg: Cfg): Promise<Loaded> {
  const plays = items(await api<HistoryEntry>(cfg, `/status/sessions/history/all?sort=viewedAt:desc${page}`)).filter((e) => e.type === 'track');
  if (!plays.length) return trackView(LABELS.history, [], 'history');
  const keys = [...new Set(plays.map((e) => e.ratingKey))];
  return trackView(LABELS.history, mapHistory(plays, items(await api<Track>(cfg, `/library/metadata/${keys.join(',')}`))), 'history');
}

export const loaders: Record<View, (cfg: Cfg) => Promise<Loaded>> = { playlists: loadPlaylists, recent: loadRecent, history: loadHistory };

/** Plex counts a play at 90%, which also puts it in History. */
export const scrobble = (cfg: Cfg, t: Track) => api(cfg, `/:/scrobble?key=${t.ratingKey}&identifier=com.plexapp.plugins.library`);
