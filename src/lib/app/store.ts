import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { createStore } from 'zustand/vanilla';
import { LABELS, routeKey, type Cfg, type Playlist, type Route, type Sort, type Track } from '../api';
import { trackOf, type PlayerStore } from '../player/player';
import { readPref, writePref, type Backdrop, type Theme } from '../prefs';
import type { MenuItem } from '../ui';

export type Root = keyof typeof LABELS;
export type Page = 'library' | 'settings';
export type Snap = { route: Route; title: string; sort: Sort; anchor: number; np: boolean; gridQuery?: string; px?: number };
type Here = Pick<Snap, 'title' | 'anchor' | 'px'>;
export type Ask = { kind: 'add'; tracks: Track[]; lists: Playlist[] | null; failed?: boolean } | { kind: 'rename' | 'delete'; p: Playlist };
type MenuState = { x: number; y: number; items: MenuItem[]; owner: string };

export type AppState = {
  cfg: Cfg | null;
  route: Route;
  root: Root;
  page: Page;
  trail: Snap[];
  ahead: Snap[];
  sort: Sort;
  gridQuery: string;
  nowOpen: boolean;
  nowRestored: boolean;
  queueOpen: boolean;
  held: number | null;
  menu: MenuState | null;
  ask: Ask | null;
  notice: string;
  played: Record<string, number>;
  theme: Theme;
  scale: number;
  fmt: boolean;
  quality: boolean;
  backdrop: Backdrop;
  volume: number;
  muted: boolean;
  fullscreen: boolean;
  navId: number;
  navKind: 'open' | 'restore' | 'page';
  open: (r: Route) => void;
  go: (r: Route, here: Here) => void;
  back: (here: Here) => Snap | undefined;
  forward: (here: Here) => Snap | undefined;
  nav: (k: Root, anchor?: number) => number;
  showPage: (p: Page) => void;
  openNow: (anchor: number) => void;
  closeNow: () => void;
  toggleQueue: () => void;
  closeQueue: () => void;
  closeMenu: () => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  setFullscreen: (on: boolean) => void;
  search: (query: string) => void;
  filter: (query: string) => void;
  sortBy: (s: Sort) => void;
  show: (text: string, ms?: number, undo?: () => void) => void;
  undo: (() => void) | null;
  keepNotice: (on: boolean) => void;
  markPlayed: (key: string) => void;
  setTheme: (theme: Theme) => void;
  setScale: (scale: number) => void;
  setFmt: (on: boolean) => void;
  setQuality: (on: boolean) => void;
  setBackdrop: (backdrop: Backdrop) => void;
};

export type AppStore = ReturnType<typeof createAppStore>;

export function titleOf(r: Route) {
  if ('view' in r) return LABELS[r.view];
  if ('search' in r) return LABELS.search;
  if ('playlist' in r) return r.playlist.title;

  return r.title ?? '';
}

export const playlistOf = (r: Route) => ('playlist' in r ? r.playlist : null);

const zoom = async (scale: number) => getCurrentWebview().setZoom(scale);

export function createAppStore(cfg: Cfg | null, player: PlayerStore) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scale = readPref('scale');

  void Promise.race([zoom(scale), new Promise((done) => setTimeout(done, 400))])
    .catch(() => {})
    .then(async () => getCurrentWindow().show())
    .catch(() => {});

  return createStore<AppState>()((set, get) => {
    const bump = (navKind: AppState['navKind']) => ({ navId: get().navId + 1, navKind, menu: null });
    const remembered: Partial<Record<Root, number>> = {};
    let heard = readPref('volume') || 100;
    const opened = (route: Route) => ({ page: 'library' as const, sort: null, gridQuery: '', route, ...bump('open') });

    const snap = ({ title, anchor, px }: Here): Snap => ({
      route: get().route,
      title,
      sort: get().sort,
      anchor,
      px,
      np: get().nowOpen,
      gridQuery: get().gridQuery,
    });

    const over = (to?: Snap) => to?.np === true && routeKey(to.route) === routeKey(get().route);

    const restored = (to: Snap) => {
      const np = to.np && trackOf(player.getState()) != null;
      const search = 'search' in to.route;

      return {
        nowOpen: np,
        nowRestored: np,
        held: np ? to.anchor : null,
        page: 'library' as const,
        sort: search ? null : to.sort,
        gridQuery: to.gridQuery ?? '',
        route: to.route,
        ...bump('restore'),
      };
    };

    return {
      cfg,
      route: { view: 'playlists' },
      root: 'playlists',
      page: 'library',
      trail: [],
      ahead: [],
      sort: null,
      gridQuery: '',
      nowOpen: false,
      nowRestored: false,
      queueOpen: false,
      held: null,
      menu: null,
      ask: null,
      notice: '',
      undo: null,
      played: readPref('played'),
      theme: readPref('theme'),
      scale,
      fmt: readPref('format'),
      quality: readPref('quality'),
      backdrop: readPref('np-bg'),
      volume: readPref('volume'),
      muted: false,
      fullscreen: false,
      navId: 0,
      navKind: 'open',

      open: (r) => set(opened(r)),

      go: (r, here) => {
        const s = get();
        const settings = s.page === 'settings';
        const from = snap(settings ? { ...here, anchor: -1, px: 0 } : here);
        const closed = { nowOpen: false, held: null };

        if (routeKey(r) === routeKey(s.route)) {
          set(settings ? { ...closed, page: 'library', ...bump('page') } : closed);

          return;
        }

        set({ ...closed, ahead: [], trail: [...s.trail, from].slice(-50), ...opened(r) });
      },

      back: (here) => {
        const { trail, ahead, nowOpen } = get();
        const to = trail.at(-1);

        if (nowOpen) {
          set({ nowOpen: false, held: null, ahead: over(ahead.at(-1)) ? ahead : [...ahead, snap(here)].slice(-50) });

          return;
        }

        if (!to) return;
        set({ ahead: [...ahead, snap(here)].slice(-50), trail: trail.slice(0, -1), ...restored(to) });

        return to;
      },

      forward: (here) => {
        const { trail, ahead, nowOpen } = get();
        const to = ahead.at(-1);

        if (!to) return;

        if (over(to)) {
          set({ ahead: ahead.slice(0, -1) });
          if (nowOpen || trackOf(player.getState()) == null) return get().forward(here);
          get().openNow(here.anchor);

          return;
        }

        set({ trail: [...trail, snap(here)].slice(-50), ahead: ahead.slice(0, -1), ...restored(to) });

        return to;
      },

      nav: (k, anchor = 0) => {
        const s = get();

        if (s.page === 'library' && 'view' in s.route && s.route.view === s.root) remembered[s.root] = anchor;
        const back = k === s.root || k === 'search' ? 0 : (remembered[k] ?? 0);

        set({ trail: [], ahead: [], root: k, ...opened(k === 'search' ? { search: '' } : { view: k }), ...(back > 0 && bump('restore')) });

        return back;
      },
      showPage: (page) => set({ page, ...bump('page') }),
      openNow: (anchor) => set({ held: anchor, nowOpen: true, nowRestored: false }),
      closeNow: () => set({ nowOpen: false, held: null }),
      toggleQueue: () => set({ queueOpen: !get().queueOpen }),
      closeQueue: () => set({ queueOpen: false }),
      closeMenu: () => set({ menu: null }),
      search: (query) => set({ route: { search: query } }),
      filter: (gridQuery) => set({ gridQuery }),
      sortBy: (sort) => set({ sort }),

      keepNotice: (on) => {
        clearTimeout(timer);
        if (!on && get().notice) timer = setTimeout(() => set({ notice: '', undo: null }), 2000);
      },

      show: (notice, ms = 3500, undo) => {
        set({ notice, undo: undo ?? null });
        clearTimeout(timer);
        timer = setTimeout(() => set({ notice: '', undo: null }), undo ? Math.max(ms, 6000) : ms);
      },

      markPlayed: (key) => {
        const played = Object.fromEntries(
          Object.entries({ ...get().played, [key]: Date.now() })
            .sort((a, b) => b[1] - a[1])
            .slice(0, 500),
        );

        set({ played });
        writePref('played', played);
      },

      setVolume: (v) => {
        const volume = Math.min(100, Math.max(0, v));

        if (volume > 0) heard = volume;
        writePref('volume', volume);
        set({ volume, muted: false });
      },

      toggleMute: () => (get().volume === 0 ? get().setVolume(heard) : set({ muted: !get().muted })),

      setFullscreen: (fullscreen) => {
        const win = getCurrentWindow();

        set({ fullscreen });

        void (fullscreen ? Promise.resolve() : win.unmaximize())
          .catch(() => {})
          .then(async () => win.setFullscreen(fullscreen))
          .catch(() => {});
      },

      setTheme: (theme) => {
        set({ theme });
        writePref('theme', theme);
      },

      setScale: (scale) => {
        set({ scale });
        writePref('scale', scale);
        zoom(scale).catch(() => {});
      },

      setFmt: (fmt) => {
        set({ fmt });
        writePref('format', fmt);
      },

      setQuality: (quality) => {
        set({ quality });
        writePref('quality', quality);
      },

      setBackdrop: (backdrop) => {
        set({ backdrop });
        writePref('np-bg', backdrop);
      },
    };
  });
}
