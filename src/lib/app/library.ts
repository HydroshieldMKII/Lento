import { QueryClient, queryOptions, type QueryObserverResult } from '@tanstack/react-query';
import {
  albumPlaceholder,
  loadAlbum,
  loadAlbums,
  loadArtist,
  loadArtists,
  loadHistory,
  loadPlaylist,
  loadPlaylists,
  loadRecent,
  routeKey,
  type Cfg,
  type Loaded,
  type Route,
} from '../api';
import { keep, pick, saved } from '../prefs';
import { titleOf } from './store';

type Stored = { x: Loaded; at: number };

const BUDGET = 1_200_000;
const PREFIX = 'cache:';
const card = ['ratingKey', 'title', 'titleSort', 'thumb', 'addedAt', 'lastViewedAt', 'parentTitle', 'parentRatingKey', 'year', 'leafCount'];
const views = { playlists: loadPlaylists, recent: loadRecent, history: loadHistory, artists: loadArtists, albums: loadAlbums };

export const createQueryClient = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, gcTime: 60 * 60_000, networkMode: 'always' } } });

export const libraryKey = (r: Route) => ['library', routeKey(r)];

function loaderOf(r: Route): ((cfg: Cfg) => Promise<Loaded>) | null {
  if ('view' in r) return views[r.view];
  if ('playlist' in r) return (c) => loadPlaylist(c, r.playlist);
  if ('artist' in r) return (c) => loadArtist(c, r.artist);
  if ('album' in r) return (c) => loadAlbum(c, r.album);

  return null;
}

const freshFor = (r: Route) => ('view' in r && (r.view === 'artists' || r.view === 'albums') ? 60_000 : 0);

export function libraryQuery(r: Route, cfg: Cfg | null) {
  const load = loaderOf(r);

  return queryOptions<Loaded>({
    queryKey: libraryKey(r),
    queryFn: () => (cfg && load ? load(cfg) : Promise.reject(new Error('nothing to load'))),
    enabled: Boolean(cfg && load),
    staleTime: freshFor(r),
    ...('view' in r && r.view === 'history' && { refetchInterval: 30_000 }),
    ...('album' in r && r.card && { placeholderData: albumPlaceholder(r.card) }),
  });
}

export const viewOf = (res: QueryObserverResult<Loaded>, r: Route) => ({
  result: res.data ?? null,
  loading: res.isPlaceholderData || (res.isPending && res.fetchStatus === 'fetching'),
  error: res.isError && !res.data ? String(res.error) : null,
  heading: res.data?.title ?? titleOf(r),
  reload: res.refetch,
});

const storedKeys = () => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));
const slim = (x: Loaded): Loaded => (x.kind === 'artists' || x.kind === 'albums' ? ({ ...x, items: x.items.map((i: object) => pick(i, card)) } as Loaded) : x);

const sizes = new Map<string, number>();

function store(key: string, value: Stored) {
  const others = [...sizes].reduce((n, [k, size]) => n + (k === key ? 0 : size), 0);

  keep(key, JSON.stringify({ ...value, x: slim(value.x) }), BUDGET - others);
  sizes.set(key, localStorage.getItem(key)?.length ?? 0);
}

export function persistLibrary(client: QueryClient) {
  sizes.clear();

  for (const k of storedKeys()) {
    const v = saved<Partial<Stored> | null>(k, null);

    sizes.set(k, localStorage.getItem(k)?.length ?? 0);

    const sane = Array.isArray(v?.x?.items) && typeof v.x.kind === 'string';

    if (v && sane && v.at && v.at <= Date.now()) client.setQueryData(['library', k.slice(PREFIX.length)], v.x, { updatedAt: v.at });
  }

  return client.getQueryCache().subscribe((e) => {
    const [scope, key] = e.query.queryKey as [string, string];

    if (scope !== 'library' || !key.startsWith('view:')) return;
    if (e.type === 'updated' && e.action.type === 'success') store(PREFIX + key, { x: e.action.data as Loaded, at: e.query.state.dataUpdatedAt });
  });
}

export function forgetLibrary(client: QueryClient) {
  client.clear();
  storedKeys().forEach((k) => localStorage.removeItem(k));
  sizes.clear();
}
