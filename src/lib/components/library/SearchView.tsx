import { useEffect, useState } from 'react';
import { albumCard, albumRoute, artistCard, artistRoute, search, type Track } from '../../api';
import { useShared } from '../../app/context';
import CardGrid from './CardGrid';
import TrackList from './TrackList';

type Page = { artist: string; title?: string } | { album: string; title?: string };
type Props = {
  query: string;
  onopen: (r: Page) => void;
  onplay: (tracks: Track[], i: number) => void;
  onplaycard: (r: Page) => void;
  onmenu: (t: Track, x: number, y: number) => void;
  onartist: (t: Track) => void;
  onalbum: (t: Track) => void;
  currentKey: string | null;
};
type Found = Awaited<ReturnType<typeof search>> & { q: string };

export default function SearchView({ query, onopen, onplay, onplaycard, onmenu, onartist, onalbum, currentKey }: Props) {
  const { cfg } = useShared();
  const q = query.trim();
  const [found, setFound] = useState<Found | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!q || !cfg) return;
    let live = true;
    const id = setTimeout(() => {
      search(cfg, q).then(
        (r) => {
          if (!live) return;
          setFound({ ...r, q });
          setFailedFor(null);
        },
        () => {
          if (!live) return;
          setFound(null);
          setFailedFor(q);
        },
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(id);
    };
  }, [q, cfg]);

  const active = Boolean(q && cfg);
  const res = active ? found : null;
  const failed = active && failedFor === q;
  const none = res && !res.artists.length && !res.albums.length && !res.tracks.length;
  const tracks = res?.tracks ?? [];

  return (
    <>
      <p className="grid-empty" role="status">
        {failed ? 'Search failed. Try again.' : none ? `No results for “${res.q}”` : ''}
      </p>
      {res && res.artists.length > 0 && (
        <>
          <h2 className="section-h">Artists</h2>
          <CardGrid items={res.artists} card={artistCard} noun="artists" onopen={(a) => onopen(artistRoute(a))} onplay={(a) => onplaycard(artistRoute(a))} />
        </>
      )}
      {res && res.albums.length > 0 && (
        <>
          <h2 className="section-h">Albums</h2>
          <CardGrid items={res.albums} card={albumCard} noun="albums" onopen={(a) => onopen(albumRoute(a))} onplay={(a) => onplaycard(albumRoute(a))} />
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
            onmenu={(i, x, y) => {
              const t = tracks[i];
              if (t) onmenu(t, x, y);
            }}
            onartist={onartist}
            onalbum={onalbum}
          />
        </>
      )}
    </>
  );
}
