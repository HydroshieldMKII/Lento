import { observer } from 'mobx-react-lite';
import { useMemo } from 'react';
import { COPY, albumCard, albumRoute, artistCard, artistRoute, playlistCard, sortCards, type CardSort, type Loaded, type Track } from '../../api';
import type { Actions } from '../../app/actions';
import type { Nav } from '../../app/nav';
import type { Grid } from '../../app/prefs';
import { player } from '../../player/player';
import Skeleton from '../layout/Skeleton';
import StateView from '../layout/StateView';
import Settings from '../settings/Settings';
import ArtistView from './ArtistView';
import CardGrid from './CardGrid';
import SearchView from './SearchView';
import TrackList from './TrackList';

type Props = {
  nav: Nav;
  actions: Actions;
  cardSort: Record<Grid, CardSort>;
  shown: Track[];
  showFormat: boolean;
  onformat: (on: boolean) => void;
  openSettings: () => void;
};

function playingIndexIn(list: Track[]) {
  const k = player.current == null ? undefined : player.order[player.current];
  return list === player.from && k !== undefined && k < list.length ? k : null;
}

function Content({ nav, actions, cardSort, shown, showFormat, onformat, openSettings }: Props) {
  const loaded = nav.result;
  const currentKey = player.track?.ratingKey ?? null;
  const playIn = (list: Track[], i: number) => void actions.play(list, i, player.shuffle);
  const result = useMemo((): Loaded | null => {
    if (loaded?.kind === 'grid') return { ...loaded, items: sortCards(loaded.items, cardSort.grid, actions.played) };
    if (loaded?.kind === 'artists') return { ...loaded, items: sortCards(loaded.items, cardSort.artists) };
    if (loaded?.kind === 'albums') return { ...loaded, items: sortCards(loaded.items, cardSort.albums) };
    return loaded;
  }, [loaded, cardSort.grid, cardSort.artists, cardSort.albums, actions.played]);

  if (nav.page === 'settings') return <Settings cfg={nav.cfg} showFormat={showFormat} onformat={onformat} onsave={actions.save} />;
  if (!nav.cfg) return <StateView line={COPY.connect[0]} detail={COPY.connect[1]} actions={[{ label: 'Open settings', kind: 'filled', run: openSettings }]} />;

  const route = nav.route;
  if ('search' in route) {
    return (
      <SearchView
        query={route.search}
        onopen={(r) => void nav.go(r)}
        onplay={playIn}
        onplaycard={(r) => void actions.playRoute(r)}
        onmenu={actions.trackMenu}
        onartist={actions.toArtist}
        onalbum={actions.toAlbum}
        currentKey={currentKey}
      />
    );
  }
  if (nav.loading) return <Skeleton cards={'view' in route && route.view !== 'recent' && route.view !== 'history'} />;
  if (nav.error) {
    return (
      <StateView
        line={COPY.error[0]}
        detail={nav.error}
        actions={[
          { label: 'Retry', kind: 'filled', run: () => void nav.open(route) },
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
          items={result.items}
          card={playlistCard}
          noun="playlists"
          query={nav.gridQuery}
          onopen={(p) => void nav.go({ playlist: p })}
          onplay={(p) => void actions.playRoute({ playlist: p })}
          onmenu={actions.playlistMenu}
        />
      );
    case 'artists':
      return (
        <CardGrid
          items={result.items}
          card={artistCard}
          noun="artists"
          query={nav.gridQuery}
          onopen={(a) => void nav.go(artistRoute(a))}
          onplay={(a) => void actions.playRoute(artistRoute(a))}
        />
      );
    case 'albums':
      return (
        <CardGrid
          items={result.items}
          card={albumCard}
          noun="albums"
          query={nav.gridQuery}
          onopen={(a) => void nav.go(albumRoute(a))}
          onplay={(a) => void actions.playRoute(albumRoute(a))}
        />
      );
    case 'artist':
      return (
        <ArtistView
          result={result}
          onplay={playIn}
          onopen={(r) => void nav.go(r)}
          onplaycard={(r) => void actions.playRoute(r)}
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
          tracks={shown}
          sort={nav.sort}
          onsort={nav.sortBy}
          currentKey={currentKey}
          currentIndex={playingIndexIn(shown)}
          onmenu={(i, x, y) => {
            const t = shown[i];
            if (t) actions.trackMenu(t, x, y, nav.pl);
          }}
          onplay={(i) => playIn(shown, i)}
          onartist={actions.toArtist}
          onalbum={actions.toAlbum}
          here={'album' in route ? { album: route.album } : undefined}
        />
      );
  }
}

export default observer(Content);
