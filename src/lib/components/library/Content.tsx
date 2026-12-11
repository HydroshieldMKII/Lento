import { useMemo, useState } from 'react';
import { COPY, routeKey, albumCard, albumRoute, artistCard, artistRoute, playlistCard, sortCards, type CardSort, type Loaded, type Track } from '../../api';
import type { Actions } from '../../app/actions';
import { useLibrary, type Navigation } from '../../app/nav';
import { playlistOf } from '../../app/store';
import type { Grid } from '../../prefs';
import { trackOf } from '../../player/player';
import { useApp, useAppStore, usePlayer, usePlayerStore } from '../../app/provider';
import Skeleton from '../layout/Skeleton';
import StateView from '../layout/StateView';
import Settings from '../settings/Settings';
import ArtistView from './ArtistView';
import CardGrid from './CardGrid';
import SearchView from './SearchView';
import TrackList from './TrackList';

type Props = {
  nav: Navigation;
  actions: Actions;
  cardSort: Record<Grid, CardSort>;
  shown: Track[];
  openSettings: () => void;
};

export default function Content({ nav, actions, cardSort, shown, openSettings }: Props) {
  const { result: loaded, loading, error, reload } = useLibrary();
  const app = useAppStore();
  const page = useApp((s) => s.page);
  const cfg = useApp((s) => s.cfg);
  const route = useApp((s) => s.route);
  const sort = useApp((s) => s.sort);
  const gridQuery = useApp((s) => s.gridQuery);
  const store = usePlayerStore();
  const currentKey = usePlayer((s) => trackOf(s)?.ratingKey ?? null);
  const current = usePlayer((s) => s.current);
  const order = usePlayer((s) => s.order);
  const from = usePlayer((s) => s.from);
  const playIn = (list: Track[], i: number) => void actions.play(list, i, store.getState().shuffle);

  const playingIndexIn = (list: Track[]) => {
    const k = current == null ? undefined : order[current];

    return list === from && k !== undefined && k < list.length ? k : null;
  };

  const navId = useApp((s) => s.navId);
  const [kept, setKept] = useState<{ at: string; keys: string[] }>({ at: '', keys: [] });
  const at = `${navId}:${cardSort.grid}`;

  const grid = useMemo(() => {
    if (loaded?.kind !== 'grid') return null;
    const sorted = sortCards(loaded.items, cardSort.grid, app.getState().played);

    if (kept.at !== at) return sorted;
    const place = new Map(kept.keys.map((k, i) => [k, i]));

    return [...sorted].sort((a, b) => (place.get(a.ratingKey) ?? -1) - (place.get(b.ratingKey) ?? -1));
  }, [loaded, cardSort.grid, app, kept, at]);

  if (grid && kept.at !== at) setKept({ at, keys: grid.map((p) => p.ratingKey) });

  const result = useMemo((): Loaded | null => {
    if (loaded?.kind === 'grid' && grid) return { ...loaded, items: grid };
    if (loaded?.kind === 'artists') return { ...loaded, items: sortCards(loaded.items, cardSort.artists) };
    if (loaded?.kind === 'albums') return { ...loaded, items: sortCards(loaded.items, cardSort.albums) };

    return loaded;
  }, [loaded, grid, cardSort.artists, cardSort.albums]);

  if (page === 'settings') return <Settings cfg={cfg} onsave={actions.save} />;
  if (!cfg) return <StateView line={COPY.connect[0]} detail={COPY.connect[1]} actions={[{ label: 'Open settings', kind: 'filled', run: openSettings }]} />;

  if ('search' in route) {
    return (
      <SearchView
        query={route.search}
        onopen={nav.go}
        onplay={playIn}
        onplaycard={(r) => actions.playRoute(r)}
        onalbummenu={actions.albumMenu}
        onmenu={actions.trackMenu}
        onartist={actions.toArtist}
        onalbum={actions.toAlbum}
        currentKey={currentKey}
      />
    );
  }

  if (loading) {
    const view = 'view' in route ? route.view : null;

    return <Skeleton cards={view != null && view !== 'recent' && view !== 'history'} round={view === 'artists'} />;
  }

  if (error) {
    return (
      <StateView
        line={COPY.error[0]}
        detail={error}
        actions={[
          { label: 'Retry', kind: 'filled', run: () => void reload() },
          { label: 'Open settings', kind: 'outline', run: openSettings },
        ]}
      />
    );
  }

  if (!result) return null;
  if (!result.items.length) return <StateView line={COPY[result.empty][0]} detail={COPY[result.empty][1]} />;

  switch (result.kind) {
    case 'grid':
      return (
        <CardGrid
          key={routeKey(route)}
          anchored
          items={result.items}
          card={playlistCard}
          noun="playlists"
          query={gridQuery}
          onopen={(p) => nav.go({ playlist: p })}
          onplay={(p) => actions.playRoute({ playlist: p })}
          onmenu={actions.playlistMenu}
        />
      );
    case 'artists':
      return (
        <CardGrid
          key={routeKey(route)}
          anchored
          items={result.items}
          card={artistCard}
          noun="artists"
          query={gridQuery}
          onopen={(a) => nav.go(artistRoute(a))}
          onplay={(a) => actions.playRoute(artistRoute(a))}
        />
      );
    case 'albums':
      return (
        <CardGrid
          key={routeKey(route)}
          anchored
          items={result.items}
          card={albumCard}
          noun="albums"
          query={gridQuery}
          onopen={(a) => nav.go(albumRoute(a))}
          onplay={(a) => actions.playRoute(albumRoute(a))}
          onmenu={(a, x, y, owner) => actions.albumMenu(albumRoute(a), x, y, owner)}
        />
      );
    case 'artist':
      return (
        <ArtistView
          key={routeKey(route)}
          result={result}
          onplay={playIn}
          onopen={nav.go}
          onplaycard={(r) => actions.playRoute(r)}
          onalbummenu={actions.albumMenu}
          onmenu={actions.trackMenu}
          onartist={actions.toArtist}
          onalbum={actions.toAlbum}
          currentKey={currentKey}
          currentIndex={playingIndexIn(result.top)}
        />
      );
    case 'tracks':
      return (
        <TrackList
          key={routeKey(route)}
          anchored
          tracks={shown}
          sort={sort}
          onsort={app.getState().sortBy}
          currentKey={currentKey}
          currentIndex={playingIndexIn(shown)}
          onmenu={(i, x, y, owner) => {
            const t = shown[i];

            if (t) actions.trackMenu(t, x, y, owner, playlistOf(route));
          }}
          onplay={(i) => playIn(shown, i)}
          onartist={actions.toArtist}
          onalbum={actions.toAlbum}
          here={'album' in route ? { album: route.album } : undefined}
        />
      );
  }
}
