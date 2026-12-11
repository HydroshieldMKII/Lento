import type { KeyboardEvent, MouseEvent } from 'react';
import type { CardSort, Track } from '../../api';
import type { Actions } from '../../app/actions';
import { useLibrary, type Navigation } from '../../app/nav';
import { useApp, useAppStore } from '../../app/provider';
import { playlistOf } from '../../app/store';
import type { Grid } from '../../prefs';
import { cardPx, ms } from '../../ui';
import Art from './Art';
import Icon from './Icon';

type Props = {
  nav: Navigation;
  actions: Actions;
  cardSort: Record<Grid, CardSort>;
  onsort: (k: Grid, v: CardSort) => void;
  shown: Track[];
};

function clearOnEscape(e: KeyboardEvent, value: string, clear: () => void) {
  if (e.key !== 'Escape' || !value) return;
  clear();
  e.stopPropagation();
  e.preventDefault();
}

export default function Header({ nav, actions, cardSort, onsort, shown }: Props) {
  const { result, loading, error, heading } = useLibrary();
  const { headingRef, searchRef } = nav;
  const app = useAppStore();
  const page = useApp((s) => s.page);
  const route = useApp((s) => s.route);
  const cfg = useApp((s) => s.cfg);
  const trail = useApp((s) => s.trail);
  const gridQuery = useApp((s) => s.gridQuery);
  const moreOpen = useApp((s) => s.menu?.owner === 'playlist-more' || s.menu?.owner === 'album-more');
  const { search, filter } = app.getState();
  const pl = playlistOf(route);
  const library = page === 'library';
  const items = result?.items ?? [];
  const gridKind = result?.kind === 'grid' || result?.kind === 'artists' || result?.kind === 'albums' ? result.kind : null;
  const filterNoun = gridKind === 'grid' ? 'playlists' : (gridKind ?? '');
  const showFilter = library && cfg && !loading && !error && items.length > 0;
  const playAll = result?.kind === 'artist' ? result.items : shown;
  const detail = library && !('view' in route || 'search' in route);
  const isTopView = 'view' in route && ['playlists', 'artists', 'albums'].includes(route.view);
  const count = library && isTopView ? items.length : 0;
  const before = trail.at(-1)?.title || 'Back';
  const albumArtist = library && result?.kind === 'tracks' ? result.albumArtist : undefined;

  let coverPath: string | undefined;

  if (library) {
    if (result?.kind === 'artist') coverPath = result.artist.thumb;
    else if (result?.kind === 'tracks') coverPath = result.cover;
    else if ('artist' in route) coverPath = route.thumb;
    else coverPath = pl?.composite;
  }

  const headerClass = [coverPath && 'hero', detail && 'has-cover', 'artist' in route && 'round'].filter(Boolean).join(' ');

  const album = library && 'album' in route ? route : null;

  const openMore = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();

    if (pl) actions.playlistOptions(pl, r.left, r.bottom + 4);
    else if (album) actions.albumMenu(album, r.left, r.bottom + 4, 'album-more');
  };

  return (
    <header className={headerClass || undefined}>
      {coverPath && (
        <div className="hero-bg" aria-hidden="true">
          <Art key={coverPath} path={coverPath} px={cardPx()} fade={ms('--slow', 300)} />
        </div>
      )}
      {library && trail.length > 0 && (
        <button type="button" id="back" aria-label={`Back to ${before}`} onClick={nav.back}>
          <Icon name="back" />
          <span>{before}</span>
        </button>
      )}
      <div className="head-main">
        {detail && <Art key={coverPath} path={coverPath} px={cardPx()} />}
        <div className="head-text">
          <div className="title-row">
            <h1 id="heading" tabIndex={-1} ref={headingRef}>
              {page === 'settings' ? 'Settings' : heading}
              {count > 0 && (
                <>
                  {' '}
                  <span className="count">({count})</span>
                </>
              )}
            </h1>
            {library && cfg && 'search' in route ? (
              <input
                type="search"
                id="search-field"
                ref={searchRef}
                className="filter"
                aria-label="Search artists, albums and tracks"
                placeholder="Artists, albums, tracks"
                value={route.search}
                onChange={(e) => search(e.target.value)}
                onKeyDown={(e) => clearOnEscape(e, e.currentTarget.value, () => search(''))}
              />
            ) : (
              showFilter &&
              gridKind && (
                <>
                  <select
                    className="filter sort-by"
                    aria-label={`Sort ${filterNoun}`}
                    value={cardSort[gridKind]}
                    onChange={(e) => onsort(gridKind, e.target.value as CardSort)}
                  >
                    <option value="recent">Recently played</option>
                    <option value="title">A–Z</option>
                    <option value="added">Recently added</option>
                  </select>
                  <input
                    type="search"
                    className="filter"
                    aria-label={`Filter ${filterNoun}`}
                    placeholder={`Filter ${filterNoun}`}
                    value={gridQuery}
                    onChange={(e) => filter(e.target.value)}
                    onKeyDown={(e) => clearOnEscape(e, gridQuery, () => filter(''))}
                  />
                </>
              )
            )}
            {library && ((pl && !loading && !error) || playAll.length > 0) && (
              <div className="header-actions">
                {playAll.length > 0 && (
                  <>
                    <button type="button" className="btn filled" id="play-all" onClick={() => void actions.play(playAll, 0, false)}>
                      <Icon name="play" />
                      Play
                    </button>
                    <button
                      type="button"
                      className="btn outline"
                      id="shuffle-all"
                      onClick={() => void actions.play(playAll, Math.floor(Math.random() * playAll.length), true)}
                    >
                      <Icon name="shuffle" />
                      Shuffle
                    </button>
                  </>
                )}
                {(pl || album) && !error && (
                  <button
                    type="button"
                    className="icon-btn"
                    id="pl-more"
                    aria-label={pl ? 'Playlist options' : 'Album options'}
                    title={pl ? 'Playlist options' : 'Album options'}
                    aria-haspopup="menu"
                    aria-expanded={moreOpen}
                    onClick={moreOpen ? actions.closeMenu : openMore}
                  >
                    <Icon name="more" />
                  </button>
                )}
              </div>
            )}
          </div>
          {albumArtist && (
            <p className="byline">
              <button type="button" className="link" onClick={() => nav.go({ artist: albumArtist.id, title: albumArtist.title, thumb: albumArtist.thumb })}>
                {albumArtist.title}
              </button>
            </p>
          )}
          {!isTopView && !('search' in route) && (
            <p id="summary" hidden={page === 'settings'}>
              {result?.summary ?? ''}
            </p>
          )}
        </div>
      </div>
    </header>
  );
}
