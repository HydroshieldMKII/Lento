import { observer } from 'mobx-react-lite';
import type { KeyboardEvent, MouseEvent } from 'react';
import type { CardSort, Track } from '../../api';
import type { Actions } from '../../app/actions';
import type { Nav } from '../../app/nav';
import type { Grid } from '../../app/prefs';
import Art from './Art';
import Icon from './Icon';

type Props = {
  nav: Nav;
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

function Header({ nav, actions, cardSort, onsort, shown }: Props) {
  const library = nav.page === 'library';
  const result = nav.result;
  const route = nav.route;
  const items = result?.items ?? [];
  const count = library && 'view' in route ? items.length : 0;
  const gridKind = result?.kind === 'grid' || result?.kind === 'artists' || result?.kind === 'albums' ? result.kind : null;
  const filterNoun = gridKind === 'grid' ? 'playlists' : (gridKind ?? '');
  const showFilter = library && nav.cfg && !nav.loading && !nav.error && items.length > 0;
  const playAll = result?.kind === 'artist' ? result.items : shown;
  const detail = library && !('view' in route || 'search' in route);
  const isTopView = 'view' in route && ['playlists', 'artists', 'albums'].includes(route.view);
  const before = nav.trail.at(-1)?.title || 'Back';
  const albumArtist = library && result?.kind === 'tracks' ? result.albumArtist : undefined;

  let coverPath: string | undefined;
  if (library) {
    if (result?.kind === 'artist') coverPath = result.artist.thumb;
    else if (result?.kind === 'tracks') coverPath = result.cover;
    else coverPath = nav.pl?.composite;
  }

  const headerClass = [coverPath && 'hero', detail && 'has-cover', 'artist' in route && 'round'].filter(Boolean).join(' ');

  const openPlaylistMenu = (e: MouseEvent<HTMLButtonElement>) => {
    if (!nav.pl) return;
    const r = e.currentTarget.getBoundingClientRect();
    actions.playlistOptions(nav.pl, r.left, r.bottom + 4);
  };

  return (
    <header className={headerClass || undefined}>
      {coverPath && (
        <div className="hero-bg" aria-hidden="true">
          <Art path={coverPath} px={640} fade={400} />
        </div>
      )}
      {library && nav.trail.length > 0 && (
        <button type="button" id="back" aria-label={`Back to ${before}`} onClick={() => void nav.back()}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" />
          </svg>
          <span>{before}</span>
        </button>
      )}
      <div className="head-main">
        {detail && <Art path={coverPath} px={640} />}
        <div className="head-text">
          <div className="title-row">
            <h1
              id="heading"
              tabIndex={-1}
              ref={(el) => {
                if (el) nav.attach({ heading: el });
              }}
            >
              {nav.page === 'settings' ? 'Settings' : nav.heading}
              {count > 0 && (
                <>
                  {' '}
                  <span className="count">({count})</span>
                </>
              )}
            </h1>
            {library && nav.cfg && 'search' in route ? (
              <input
                type="search"
                id="search-field"
                className="filter"
                aria-label="Search artists, albums and tracks"
                placeholder="Artists, albums, tracks"
                value={route.search}
                onChange={(e) => nav.search(e.target.value)}
                onKeyDown={(e) => clearOnEscape(e, e.currentTarget.value, () => nav.search(''))}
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
                    value={nav.gridQuery}
                    onChange={(e) => nav.filter(e.target.value)}
                    onKeyDown={(e) => clearOnEscape(e, nav.gridQuery, () => nav.filter(''))}
                  />
                </>
              )
            )}
            {library && ((nav.pl && !nav.loading) || playAll.length > 0) && (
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
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
                      </svg>
                      Shuffle
                    </button>
                  </>
                )}
                {nav.pl && (
                  <button
                    type="button"
                    className="icon-btn"
                    id="pl-more"
                    aria-label="Playlist options"
                    title="Playlist options"
                    aria-haspopup="menu"
                    aria-expanded={actions.plMore && Boolean(actions.menu)}
                    onClick={openPlaylistMenu}
                  >
                    <Icon name="more" />
                  </button>
                )}
              </div>
            )}
          </div>
          {albumArtist && (
            <p className="byline">
              <button type="button" className="link" onClick={() => void nav.go({ artist: albumArtist.id, title: albumArtist.title })}>
                {albumArtist.title}
              </button>
            </p>
          )}
          {!isTopView && (
            <p id="summary" hidden={nav.page === 'settings'}>
              {result?.summary ?? ''}
            </p>
          )}
        </div>
      </div>
    </header>
  );
}

export default observer(Header);
