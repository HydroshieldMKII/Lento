import type { Album, Route } from './types';

export const artistRoute = (a: { ratingKey: string; title: string; thumb?: string }) => ({ artist: a.ratingKey, title: a.title, thumb: a.thumb });
export const albumRoute = (a: Album) => ({ album: a.ratingKey, title: a.title, card: a });

type AlbumPage = ReturnType<typeof albumRoute>;

export const albumCardActions = (
  open: (r: AlbumPage) => void,
  play: (r: AlbumPage) => unknown,
  menu?: (r: AlbumPage, x: number, y: number, owner: string) => void,
) => ({
  onopen: (a: Album) => open(albumRoute(a)),
  onplay: (a: Album) => play(albumRoute(a)),
  onmenu: menu && ((a: Album, x: number, y: number, owner: string) => menu(albumRoute(a), x, y, owner)),
});

export const routeKey = (r: Route) => {
  if ('view' in r) return `view:${r.view}`;
  if ('search' in r) return 'search';
  if ('playlist' in r) return `playlist:${r.playlist.ratingKey}`;
  if ('artist' in r) return `artist:${r.artist}`;

  return `album:${r.album}`;
};
