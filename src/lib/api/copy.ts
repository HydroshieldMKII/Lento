export const LABELS = { playlists: 'Playlists', recent: 'Recently added', history: 'History', search: 'Search', artists: 'Artists', albums: 'Albums' };
export const COPY = {
  playlists: ['No playlists yet', 'Start one from any track: right-click it and choose Add to playlist.'],
  smart: ['This smart playlist is empty', 'Its rules match no tracks yet: edit them in Plex.'],
  playlist: ['This playlist is empty', 'Add tracks from Recently added or History: right-click a track, then Add to playlist.'],
  recent: ['Nothing added recently'],
  history: ['Nothing played yet', 'Tracks you play past 90% show up here.'],
  connect: ['Connect to your Plex server', 'Enter its address and your token to start.'],
  artists: ['No artists'],
  albums: ['No albums'],
  artist: ['No tracks by this artist'],
  album: ['No tracks on this album'],
  error: ['Could not load this view'],
} satisfies Record<string, [string, string?]>;
