import type { COPY } from './copy';

export type Cfg = { url: string; token: string };
export type Status = { index: number | null; position: number; rate: number; paused: boolean; error: string | null; busy: boolean; ended: boolean };
export type Track = {
  ratingKey: string;
  title?: string;
  grandparentTitle?: string;
  parentTitle?: string;
  duration?: number;
  addedAt?: number;
  thumb?: string;
  playlistItemID?: number;
  parentThumb?: string;
  grandparentRatingKey?: string;
  parentRatingKey?: string;
  ratingCount?: number;
  viewCount?: number;
  grandparentThumb?: string;
  Media?: {
    audioCodec?: string;
    audioChannels?: number;
    bitrate?: number;
    Part?: {
      key: string;
      Stream?: { streamType: number; key?: string; timed?: boolean | number | string; codec?: string; format?: string; bitDepth?: number }[];
    }[];
  }[];
};
export type Playlist = {
  ratingKey: string;
  title: string;
  leafCount?: number;
  duration?: number;
  composite?: string;
  smart?: boolean;
  addedAt?: number;
  lastViewedAt?: number;
};
export type Artist = { ratingKey: string; title: string; titleSort?: string; thumb?: string; addedAt?: number; lastViewedAt?: number };
export type Album = {
  ratingKey: string;
  title: string;
  titleSort?: string;
  parentTitle?: string;
  parentRatingKey?: string;
  parentThumb?: string;
  year?: number;
  thumb?: string;
  leafCount?: number;
  addedAt?: number;
  lastViewedAt?: number;
};
export type Route =
  | { view: 'playlists' | 'recent' | 'history' | 'artists' | 'albums' }
  | { search: string }
  | { playlist: Playlist }
  | { artist: string; title?: string; thumb?: string }
  | { album: string; title?: string; card?: Album };
export type Card = { key: string; title: string; sub: string; thumb?: string; round?: boolean };
export type HistoryEntry = { ratingKey: string; type?: string; viewedAt?: number };
export type Repeat = 'off' | 'all' | 'one';
export type Loaded =
  | { title: string; summary: string; kind: 'grid'; items: Playlist[]; empty: keyof typeof COPY }
  | { title: string; summary: string; kind: 'artists'; items: Artist[]; empty: keyof typeof COPY }
  | { title: string; summary: string; kind: 'albums'; items: Album[]; empty: keyof typeof COPY }
  | { title: string; summary: string; kind: 'artist'; artist: Artist; top: Track[]; releases: Album[]; items: Track[]; empty: keyof typeof COPY }
  | {
      title: string;
      summary: string;
      kind: 'tracks';
      items: Track[];
      empty: keyof typeof COPY;
      cover?: string;
      albumArtist?: { id: string; title: string; thumb?: string };
    };

type Section = { key: string; type: string };
type Found = Artist & Album & Track;

export type Container<T> = {
  MediaContainer?: { Metadata?: T[]; Directory?: Section[]; Hub?: { type: string; Metadata?: Found[]; Directory?: Found[] }[]; machineIdentifier?: string };
} | null;

export type SortKey = 'title' | 'album' | 'added' | 'duration';
export type Sort = { key: SortKey; desc: boolean } | null;

export type CardSort = 'recent' | 'title' | 'added';

export type TracksOf = { playlist: Playlist } | { album: string } | { artist: string };

export type Lyrics = { timed: boolean; lines: { at: number | null; text: string }[] };
