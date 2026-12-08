<script lang="ts">
  import {
    COPY,
    albumCard,
    albumRoute,
    artistCard,
    artistRoute,
    playlistCard,
    sortCards,
    type Album,
    type Artist,
    type CardSort,
    type Playlist,
    type Sort,
    type Track,
  } from '../../api';
  import type { Actions } from '../../app/actions.svelte';
  import type { Nav } from '../../app/nav.svelte';
  import type { Grid } from '../../app/prefs';
  import { player } from '../../player/player.svelte';
  import Skeleton from '../layout/Skeleton.svelte';
  import StateView from '../layout/StateView.svelte';
  import Settings from '../settings/Settings.svelte';
  import ArtistView from './ArtistView.svelte';
  import CardGrid from './CardGrid.svelte';
  import SearchView from './SearchView.svelte';
  import TrackList from './TrackList.svelte';

  type Props = {
    nav: Nav;
    actions: Actions;
    cardSort: Record<Grid, CardSort>;
    shown: Track[];
    showFormat: boolean;
    onformat: (on: boolean) => void;
    openSettings: () => void;
  };
  let { nav, actions, cardSort, shown, showFormat, onformat, openSettings }: Props = $props();
  const items = $derived(nav.result?.items ?? []);
  const mark = (list: Track[]) => {
    const k = player.current == null ? undefined : player.order[player.current];
    return list === player.from && k !== undefined && k < list.length ? k : null;
  };
</script>

{#if nav.page === 'settings'}
  <Settings cfg={nav.cfg} {showFormat} {onformat} onsave={actions.save} oncancel={nav.cfg ? () => nav.showPage('library') : null} />
{:else if !nav.cfg}
  <StateView line={COPY.connect[0]} detail={COPY.connect[1]} actions={[{ label: 'Open settings', kind: 'filled', run: openSettings }]} />
{:else if 'search' in nav.route}
  <SearchView
    query={nav.route.search}
    onopen={nav.go}
    onplay={(list: Track[], i: number) => actions.play(list, i, player.shuffle)}
    onplaycard={actions.playRoute}
    onmenu={actions.trackMenu}
    onartist={actions.toArtist}
    onalbum={actions.toAlbum}
    currentKey={player.track?.ratingKey ?? null}
  />
{:else if nav.loading}
  <Skeleton cards={'view' in nav.route && nav.route.view !== 'recent' && nav.route.view !== 'history'} />
{:else if nav.error}
  <StateView
    line={COPY.error[0]}
    detail={nav.error}
    actions={[
      { label: 'Retry', kind: 'filled', run: () => nav.open(nav.route) },
      { label: 'Open settings', kind: 'outline', run: openSettings },
    ]}
  />
{:else if nav.result && !items.length}
  <StateView line={COPY[nav.result.empty][0]} detail={COPY[nav.result.empty][1]} />
{:else if nav.result?.kind === 'grid'}
  <CardGrid
    items={sortCards(nav.result.items, cardSort.grid, actions.played)}
    card={playlistCard}
    noun="playlists"
    query={nav.gridQuery}
    onopen={(p: Playlist) => nav.go({ playlist: p })}
    onplay={(p: Playlist) => actions.playRoute({ playlist: p })}
    onmenu={actions.playlistMenu}
  />
{:else if nav.result?.kind === 'artists'}
  <CardGrid
    items={sortCards(nav.result.items, cardSort.artists)}
    card={artistCard}
    noun="artists"
    query={nav.gridQuery}
    onopen={(a: Artist) => nav.go(artistRoute(a))}
    onplay={(a: Artist) => actions.playRoute(artistRoute(a))}
  />
{:else if nav.result?.kind === 'albums'}
  <CardGrid
    items={sortCards(nav.result.items, cardSort.albums)}
    card={albumCard}
    noun="albums"
    query={nav.gridQuery}
    onopen={(a: Album) => nav.go(albumRoute(a))}
    onplay={(a: Album) => actions.playRoute(albumRoute(a))}
  />
{:else if nav.result?.kind === 'artist'}
  <ArtistView
    result={nav.result}
    onplay={(list: Track[], i: number) => actions.play(list, i, player.shuffle)}
    onopen={nav.go}
    onplaycard={actions.playRoute}
    onmenu={actions.trackMenu}
    onartist={actions.toArtist}
    onalbum={actions.toAlbum}
    currentKey={player.track?.ratingKey ?? null}
    currentIndex={mark(nav.result.top)}
  />
{:else if nav.result?.kind === 'tracks'}
  <TrackList
    tracks={shown}
    sort={nav.sort}
    onsort={(s: Sort) => (nav.sort = s)}
    currentKey={player.track?.ratingKey ?? null}
    currentIndex={mark(shown)}
    onmenu={(i: number, x: number, y: number) => {
      const t = shown[i];
      if (t) actions.trackMenu(t, x, y, nav.pl);
    }}
    onplay={(i: number) => actions.play(shown, i, player.shuffle)}
    onartist={actions.toArtist}
    onalbum={actions.toAlbum}
    here={'album' in nav.route ? { album: nav.route.album } : undefined}
  />
{/if}
