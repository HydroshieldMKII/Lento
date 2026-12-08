import type { Album, Route } from './types';

export const artistRoute = (a: { ratingKey: string; title: string }) => ({ artist: a.ratingKey, title: a.title });
export const albumRoute = (a: Album) => ({ album: a.ratingKey, title: a.title, card: a });

export const routeKey = (r: Route) => {
  if ('view' in r) return `view:${r.view}`;
  if ('search' in r) return 'search';
  if ('playlist' in r) return `playlist:${r.playlist.ratingKey}`;
  if ('artist' in r) return `artist:${r.artist}`;

  return `album:${r.album}`;
};
