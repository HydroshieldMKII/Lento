import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { albumCard, albumCardActions, artistCard, artistRoute, search, type Track } from '../../api';
import { useShared } from '../../app/context';
import Skeleton from '../layout/Skeleton';
import StateView from '../layout/StateView';
import CardGrid from './CardGrid';
import TrackList from './TrackList';

type Page = { artist: string; title?: string } | { album: string; title?: string };
type Props = {
  query: string;
  onopen: (r: Page) => void;
  onplay: (tracks: Track[], i: number) => void;
  onplaycard: (r: Page) => unknown;
  onalbummenu?: (r: { album: string; title?: string }, x: number, y: number, owner: string) => void;
  onmenu: (t: Track, x: number, y: number, owner: string) => void;
  onartist: (t: Track) => void;
  onalbum: (t: Track) => void;
  currentKey: string | null;
};

const useDebounced = (value: string, ms: number) => {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const id = setTimeout(() => setSettled(value), ms);

    return () => clearTimeout(id);
  }, [value, ms]);

  return settled;
};

export default function SearchView({ query, onopen, onplay, onplaycard, onalbummenu, onmenu, onartist, onalbum, currentKey }: Props) {
  const { cfg } = useShared();
  const q = useDebounced(query.trim(), 250);

  const found = useQuery({
    queryKey: ['search', q],
    queryFn: q && cfg ? async () => ({ ...(await search(cfg, q)), q }) : skipToken,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  const typed = query.trim();
  const active = Boolean(typed && cfg);
  const res = active ? (found.data ?? null) : null;
  const failed = active && found.isError;
  const none = res && !res.artists.length && !res.albums.length && !res.tracks.length;
  const tracks = res?.tracks ?? [];
  const stale = Boolean(res) && (found.isPlaceholderData || res?.q !== typed);

  if (!typed) return <StateView line="Search your library" detail="Artists, albums and tracks. Press / from anywhere." />;

  if (failed) {
    return (
      <StateView
        status
        line="Search failed"
        detail="Check the connection to your server."
        actions={[{ label: 'Retry', kind: 'filled', run: () => void found.refetch() }]}
      />
    );
  }

  if (!res) return <Skeleton cards={false} />;

  if (none) {
    return (
      <div className={stale ? 'results stale' : 'results'} aria-busy={stale}>
        <StateView status line={`No results for “${res.q}”`} detail="Check the spelling or try fewer words." />
      </div>
    );
  }

  return (
    <div className={stale ? 'results stale' : 'results'} aria-busy={stale}>
      {res.artists.length > 0 && (
        <>
          <h2 className="section-h">Artists</h2>
          <CardGrid items={res.artists} card={artistCard} noun="artists" onopen={(a) => onopen(artistRoute(a))} onplay={(a) => onplaycard(artistRoute(a))} />
        </>
      )}
      {res.albums.length > 0 && (
        <>
          <h2 className="section-h">Albums</h2>
          <CardGrid items={res.albums} card={albumCard} noun="albums" {...albumCardActions(onopen, onplaycard, onalbummenu)} />
        </>
      )}
      {tracks.length > 0 && (
        <>
          <h2 className="section-h">Tracks</h2>
          <TrackList
            tracks={tracks}
            currentKey={currentKey}
            currentIndex={null}
            onplay={(i) => onplay(tracks, i)}
            onmenu={(i, x, y, owner) => {
              const t = tracks[i];

              if (t) onmenu(t, x, y, owner);
            }}
            onartist={onartist}
            onalbum={onalbum}
          />
        </>
      )}
    </div>
  );
}
