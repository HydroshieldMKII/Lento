import { albumCard, albumRoute, type Album, type Loaded, type Track } from '../../api';
import CardGrid from './CardGrid';
import TrackList from './TrackList';

type AlbumRoute = { album: string; title?: string };
type Props = {
  result: Extract<Loaded, { kind: 'artist' }>;
  onplay: (tracks: Track[], i: number) => void;
  onopen: (r: AlbumRoute) => void;
  onplaycard: (r: AlbumRoute) => void;
  onmenu: (t: Track, x: number, y: number, owner: string) => void;
  onartist: (t: Track) => void;
  onalbum: (t: Track) => void;
  currentKey: string | null;
  currentIndex: number | null;
};

const releaseCard = (a: Album) => albumCard(a, false);

export default function ArtistView({ result, onplay, onopen, onplaycard, onmenu, onartist, onalbum, currentKey, currentIndex }: Props) {
  const top = result.top;

  return (
    <>
      <h2 className="section-h">Popular</h2>
      <TrackList
        tracks={top}
        currentKey={currentKey}
        currentIndex={currentIndex}
        onplay={(i) => onplay(top, i)}
        onmenu={(i, x, y, owner) => {
          const t = top[i];

          if (t) onmenu(t, x, y, owner);
        }}
        onartist={onartist}
        onalbum={onalbum}
        here={{ artist: result.artist.ratingKey }}
      />
      {result.releases.length > 0 && (
        <>
          <h2 className="section-h">Releases</h2>
          <CardGrid
            anchored
            items={result.releases}
            card={releaseCard}
            noun="releases"
            onopen={(a) => onopen(albumRoute(a))}
            onplay={(a) => onplaycard(albumRoute(a))}
          />
        </>
      )}
    </>
  );
}
