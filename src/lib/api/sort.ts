import type { CardSort, Sort, SortKey, Track } from './types';

export function playOrder(n: number, start: number, shuffle: boolean): number[] {
  const all = [...Array(n).keys()];

  if (!shuffle || !n) return all;
  const rest = all.filter((i) => i !== start);

  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const a = rest[i];
    const b = rest[j];

    if (a === undefined || b === undefined) continue;
    rest[i] = b;
    rest[j] = a;
  }

  return [start, ...rest];
}

export function reorder(order: number[], current: number, listLen: number, on: boolean): { order: number[]; current: number } {
  const playing = order[current];

  if (playing === undefined) return { order, current };
  const list = order.filter((i) => i < listLen).sort((a, b) => a - b);
  const before = order.slice(0, current).filter((i) => i >= listLen);
  const rest = order.slice(current + 1);
  const back = [...rest].reverse().findIndex((i) => i < listLen);
  const cut = rest.length - Math.max(back, 0);
  const after = rest.slice(0, cut).filter((i) => i >= listLen);
  const tail = rest.slice(cut).filter((i) => i >= listLen);

  if (on) {
    const pool = playing < listLen ? list : [...list, playing];
    const s = playOrder(pool.length, pool.indexOf(playing), true).flatMap((k) => pool[k] ?? []);

    return { order: [...before, ...s.slice(0, 1), ...after, ...s.slice(1), ...tail], current: before.length };
  }

  const anchor =
    playing < listLen
      ? playing
      : (order
          .slice(0, current)
          .filter((i) => i < listLen)
          .at(-1) ?? -1);

  const head = list.filter((i) => i <= anchor && i !== playing);

  return { order: [...head, ...before, playing, ...after, ...list.filter((i) => i > anchor), ...tail], current: head.length + before.length };
}

const sortValue: Record<SortKey, (t: Track) => string | number> = {
  title: (t) => t.title ?? '',
  album: (t) => t.parentTitle ?? '',
  added: (t) => t.addedAt ?? 0,
  duration: (t) => t.duration ?? 0,
};

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export const byTitle = (a: { title: string; titleSort?: string }, b: { title: string; titleSort?: string }) =>
  collator.compare(a.titleSort ?? a.title, b.titleSort ?? b.title);

export function sortTracks(list: Track[], sort: Sort): Track[] {
  if (!sort) return list;
  const v = sortValue[sort.key];

  return [...list].sort((a, b) => {
    const x = v(a),
      y = v(b);

    const c = typeof x === 'string' ? collator.compare(x, y as string) : x - (y as number);

    return sort.desc ? -c : c;
  });
}

type Sortable = { ratingKey: string; title: string; titleSort?: string; addedAt?: number; lastViewedAt?: number };

export function sortCards<T extends Sortable>(items: T[], order: CardSort, played: Record<string, number> = {}): T[] {
  const last = (x: T) => Math.max(played[x.ratingKey] ?? 0, (x.lastViewedAt ?? 0) * 1000);

  switch (order) {
    case 'title':
      return [...items].sort(byTitle);
    case 'added':
      return [...items].sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));
    default:
      return [...items].sort((a, b) => last(b) - last(a));
  }
}

export const popular = (tracks: Track[]) =>
  [...tracks].sort((a, b) => (b.ratingCount ?? 0) - (a.ratingCount ?? 0) || (b.viewCount ?? 0) - (a.viewCount ?? 0)).slice(0, 10);
