import type { CardSort } from '../api';

export type Grid = 'grid' | 'artists' | 'albums';

export const saved = <T>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? '') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
};

export const savedSort = (k: Grid, fallback: CardSort): CardSort => {
  const v = localStorage.getItem(`sort:${k}`);
  return v === 'recent' || v === 'title' || v === 'added' ? v : fallback;
};

export const pick = <T extends object>(o: T, keys: readonly string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k))) as T;

export const keep = (key: string, value: string, max: number) => {
  try {
    if (value.length > max) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    localStorage.removeItem(key);
  }
};
