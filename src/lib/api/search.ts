import { api, playable, q } from './http';
import type { Album, Artist, Cfg, Container, Track } from './types';

export function hubsOf(c: Container<never>): { artists: Artist[]; albums: Album[]; tracks: Track[] } {
  const of = (type: string) =>
    (c?.MediaContainer?.Hub ?? [])
      .filter((h) => h.type === type)
      .flatMap((h) => h.Metadata ?? h.Directory ?? [])
      .filter((x, i, l) => l.findIndex((y) => y.ratingKey === x.ratingKey) === i);

  return { artists: of('artist').slice(0, 8), albums: of('album').slice(0, 8), tracks: playable(of('track')).slice(0, 20) };
}

export async function search(cfg: Cfg, query: string) {
  if (!query.trim()) return { artists: [], albums: [], tracks: [] } as ReturnType<typeof hubsOf>;

  return hubsOf(await api<never>(cfg, `/hubs/search?query=${q(query.trim())}&limit=20`));
}
