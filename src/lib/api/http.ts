import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import type { Cfg, Container, Track } from './types';

export const base = (cfg: Cfg) => cfg.url.replace(/\/+$/, '');
type Method = 'GET' | 'PUT' | 'POST' | 'DELETE';
export const onServer = (path: unknown) => typeof path === 'string' && /^\/(?![/\\])/.test(path);
export const api = <T>(cfg: Cfg, path: string, method: Method = 'GET') =>
  onServer(path) ? invoke<Container<T>>('plex', { url: base(cfg) + path, token: cfg.token, method }) : Promise.reject(new Error(`not a server path: ${path}`));
export const items = <T>(r: Container<T>): T[] => r?.MediaContainer?.Metadata ?? [];
export const q = encodeURIComponent;
export const page = '&X-Plex-Container-Start=0&X-Plex-Container-Size=200';

export const urlOf = (cfg: Cfg, t: Track) => `${base(cfg)}${t.Media?.[0]?.Part?.[0]?.key ?? ''}?X-Plex-Token=${q(cfg.token)}`;
export const artUrlFor = (cfg: Cfg, path: string, px: number) => `${base(cfg)}/photo/:/transcode?width=${px}&height=${px}&minSize=1&upscale=1&url=${q(path)}`;

export const coverSrc = (cfg: Cfg, path: string, px: number) => `${convertFileSrc('cover', 'art')}?u=${q(artUrlFor(cfg, path, px))}`;

export const playable = (list: Track[]) => list.filter((t) => onServer(t.Media?.[0]?.Part?.[0]?.key));

export const perServer = <T>(load: (cfg: Cfg) => Promise<T>) => {
  let memo: { url: string; p: Promise<T> } | null = null;

  const get = (cfg: Cfg) => {
    if (memo?.url !== cfg.url) {
      const p = load(cfg);

      memo = { url: cfg.url, p };
      p.catch(() => memo?.p === p && (memo = null));
    }

    return memo.p;
  };

  return Object.assign(get, { forget: () => (memo = null) });
};

export const musicSections = perServer((cfg) =>
  api<never>(cfg, '/library/sections').then((r) => (r?.MediaContainer?.Directory ?? []).filter((d) => d.type === 'artist')),
);

export const perSection = async <T>(cfg: Cfg, path: (key: string) => string) =>
  (
    await Promise.all((await musicSections(cfg)).map((s) => api<T>(cfg, path(q(s.key))))).catch((e: unknown) => {
      musicSections.forget();
      throw e;
    })
  ).flatMap(items);

export const machineId = perServer((cfg) =>
  api(cfg, '/').then((r) => r?.MediaContainer?.machineIdentifier ?? Promise.reject(new Error('the server did not say who it is'))),
);
export const forgetServer = () => (musicSections.forget(), machineId.forget());
