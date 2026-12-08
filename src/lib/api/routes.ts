import type { Route } from './types';

export const artistRoute = (a: { ratingKey: string; title: string }) => ({ artist: a.ratingKey, title: a.title });
export const albumRoute = (a: { ratingKey: string; title: string }) => ({ album: a.ratingKey, title: a.title });

export const routeKey = (r: Route) =>
  'view' in r
    ? `view:${r.view}`
    : 'search' in r
      ? 'search'
      : 'playlist' in r
        ? `playlist:${r.playlist.ratingKey}`
        : 'artist' in r
          ? `artist:${r.artist}`
          : `album:${r.album}`;
