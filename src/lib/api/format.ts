import type { Album, Artist, Card, Playlist, Track } from './types';

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const counted = (n: number, word: string) => (n ? plural(n, word) : '');
export const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
export const trackArt = (t: Track) => t.parentThumb ?? t.thumb ?? t.grandparentThumb;
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export const added = (t: Track) => (t.addedAt ? dateFmt.format(t.addedAt * 1000) : '');

export const byline = (t: Track) => [t.grandparentTitle, t.parentTitle].filter(Boolean).join(' · ');

export function minutes(ms: number) {
  const min = Math.round(ms / 60000);

  return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`;
}

export const total = (tracks: Track[]) => minutes(tracks.reduce((s, t) => s + (t.duration ?? 0), 0));

export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export const albumLine = (a: Album, withArtist: boolean) => [withArtist ? a.parentTitle : '', a.year].filter(Boolean).join(' · ');

export const playlistCard = (p: Playlist): Card => ({
  key: p.ratingKey,
  title: p.title,
  thumb: p.composite,
  sub: `${p.smart ? 'Smart playlist · ' : ''}${plural(p.leafCount ?? 0, 'track')}${p.duration && p.duration >= 60000 ? ` · ${minutes(p.duration)}` : ''}`,
});
export const artistCard = (a: Artist): Card => ({ key: a.ratingKey, title: a.title, sub: '', thumb: a.thumb, round: true });
export const albumCard = (a: Album, withArtist = true): Card => ({ key: a.ratingKey, title: a.title, sub: albumLine(a, withArtist), thumb: a.thumb });
export const khz = (hz: number) => `${hz / 1000} kHz`;

export const quality = (t: Track) => {
  const m = t.Media?.[0];

  return [m?.audioCodec?.toUpperCase(), m?.bitrate && `${m.bitrate} kbps`].filter(Boolean).join(' · ');
};
