import { DETAILS, PULSE_MODES, type Detail, type PulseMode } from './pulse';
import type { CardSort, Cfg, Repeat } from './api';
import type { Saved } from './player/player';

export type Grid = 'grid' | 'artists' | 'albums';
export type Panel = 'queue' | 'lyrics';
export type Theme = 'auto' | 'light' | 'dark';

export const SCALES = [1, 1.25, 1.5, 1.75, 2];

type Def<T> = { parse: (raw: string | null) => T; format: (v: T) => string; max?: number };
const def = <T>(d: Def<T>) => d;

const json = <T>(fallback: T, max?: number) =>
  def<T>({
    parse: (raw) => {
      try {
        return (JSON.parse(raw ?? '') as T | null) ?? fallback;
      } catch {
        return fallback;
      }
    },
    format: (v) => JSON.stringify(v),
    max,
  });

const flag = (on: boolean) => def<boolean>({ parse: (raw) => (on ? raw !== '0' : raw === '1'), format: (v) => (v ? '1' : '0') });

const sort = (fallback: CardSort) =>
  def<CardSort>({ parse: (raw) => (raw === 'recent' || raw === 'title' || raw === 'added' ? raw : fallback), format: String });

const table = {
  volume: def<number>({
    parse: (raw) => {
      const n = Number(raw ?? 100);

      return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 100;
    },
    format: String,
  }),
  device: def<string>({ parse: (raw) => raw ?? '', format: String }),
  format: flag(false),
  quality: flag(false),
  shuffle: flag(false),
  repeat: def<Repeat>({ parse: (raw) => (raw === 'all' || raw === 'one' ? raw : 'off'), format: String }),
  'np-visual': flag(false),
  'np-style': def<PulseMode>({ parse: (raw) => PULSE_MODES.find((m) => m === raw) ?? 'glow', format: String }),
  'np-detail': def<Detail>({ parse: (raw) => DETAILS.find((d) => d === raw) ?? 'high', format: String }),
  'np-panel': def<Panel>({ parse: (raw) => (raw === 'lyrics' ? 'lyrics' : 'queue'), format: String }),
  theme: def<Theme>({ parse: (raw) => (raw === 'light' || raw === 'dark' ? raw : 'auto'), format: String }),
  scale: def<number>({ parse: (raw) => (SCALES.includes(Number(raw)) ? Number(raw) : 1), format: String }),
  'sort:grid': sort('recent'),
  'sort:artists': sort('title'),
  'sort:albums': sort('title'),
  queue: json<Partial<Saved> | null>(null, 2_000_000),
  current: def<number | null>({ parse: (raw) => (raw === null || !Number.isInteger(Number(raw)) ? null : Number(raw)), format: String }),
  at: def<number>({ parse: json(0).parse, format: String, max: 32 }),
  played: json<Record<string, number>>({}),
  cfg: json<Cfg | null>(null),
};

type Table = typeof table;
type Key = keyof Table;

export const saved = <T>(key: string, fallback: T): T => json(fallback).parse(localStorage.getItem(key));

export const keep = (key: string, value: string, max: number) => {
  try {
    if (value.length > max) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    localStorage.removeItem(key);
  }
};

export const pick = <T extends object>(o: T, keys: readonly string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k))) as T;

export const readPref = <K extends Key>(key: K): ReturnType<Table[K]['parse']> => table[key].parse(localStorage.getItem(key)) as ReturnType<Table[K]['parse']>;

export const writePref = <K extends Key>(key: K, value: Parameters<Table[K]['format']>[0]) => {
  const d = table[key] as Def<typeof value>;

  try {
    const text = d.format(value);

    if (d.max === undefined) localStorage.setItem(key, text);
    else keep(key, text, d.max);
  } catch {
    return;
  }
};

export function readCfg(): Cfg | null {
  const c = readPref('cfg');
  const token = c?.token || window.__lentoToken;

  return c?.url && token ? { url: c.url, token } : null;
}

export const clearPref = (key: Key) => localStorage.removeItem(key);
