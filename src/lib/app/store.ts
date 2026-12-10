import { getCurrentWebview } from '@tauri-apps/api/webview';
import { createStore } from 'zustand/vanilla';
import { LABELS, routeKey, type Cfg, type Playlist, type Route, type Sort, type Track } from '../api';
import { trackOf, type PlayerStore } from '../player/player';
import { readPref, writePref, type Theme } from '../prefs';
import type { MenuItem } from '../ui';

export type Root = keyof typeof LABELS;
export type Page = 'library' | 'settings';
export type Snap = { route: Route; title: string; sort: Sort; anchor: number; np: boolean };
type Here = Pick<Snap, 'title' | 'anchor'>;
export type Ask = { kind: 'add'; tracks: Track[]; lists: Playlist[] | null } | { kind: 'rename' | 'delete'; p: Playlist };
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
  volume: number;
  muted: boolean;
  navId: number;
  navKind: 'open' | 'restore' | 'page';
  open: (r: Route) => void;
  go: (r: Route, here: Here) => void;
  back: (here: Here) => Snap | undefined;
  forward: (here: Here) => Snap | undefined;
  nav: (k: Root) => void;
  showPage: (p: Page) => void;
  openNow: (anchor: number) => void;
  closeNow: () => void;
  toggleQueue: () => void;
  closeQueue: () => void;
  closeMenu: () => void;
  setVolume: (v: number) => void;
  toggleMute: () => void;
  search: (query: string) => void;
  filter: (query: string) => void;
  sortBy: (s: Sort) => void;
  show: (text: string, ms?: number) => void;
  markPlayed: (key: string) => void;
  setTheme: (theme: Theme) => void;
  setScale: (scale: number) => void;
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

  zoom(scale).catch(() => {});

  return createStore<AppState>()((set, get) => {
    const bump = (navKind: AppState['navKind']) => ({ navId: get().navId + 1, navKind });
    const opened = (route: Route) => ({ page: 'library' as const, sort: null, gridQuery: '', route, ...bump('open') });
    const snap = ({ title, anchor }: Here): Snap => ({ route: get().route, title, sort: get().sort, anchor, np: get().nowOpen });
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
        gridQuery: '',
        route: to.route,
        ...bump(search ? 'open' : 'restore'),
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
      played: readPref('played'),
      theme: readPref('theme'),
      scale,
      volume: readPref('volume'),
      muted: false,
      navId: 0,
      navKind: 'open',

      open: (r) => set(opened(r)),

      go: (r, here) => {
        const s = get();
        const settings = s.page === 'settings';
        const from = snap(settings ? { ...here, anchor: -1 } : here);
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

      nav: (k) => set({ trail: [], ahead: [], root: k, ...opened(k === 'search' ? { search: '' } : { view: k }) }),
      showPage: (page) => set({ page, ...bump('page') }),
      openNow: (anchor) => set({ held: anchor, nowOpen: true, nowRestored: false }),
      closeNow: () => set({ nowOpen: false, held: null }),
      toggleQueue: () => set({ queueOpen: !get().queueOpen }),
      closeQueue: () => set({ queueOpen: false }),
      closeMenu: () => set({ menu: null }),
      search: (query) => set({ route: { search: query } }),
      filter: (gridQuery) => set({ gridQuery }),
      sortBy: (sort) => set({ sort }),

      show: (notice, ms = 3500) => {
        set({ notice });
        clearTimeout(timer);
        timer = setTimeout(() => set({ notice: '' }), ms);
      },

      markPlayed: (key) => {
        const played = { ...get().played, [key]: Date.now() };

        set({ played });
        writePref('played', played);
      },

      setVolume: (v) => {
        const volume = Math.min(100, Math.max(0, v));

        writePref('volume', volume);
        set({ volume, muted: false });
      },

      toggleMute: () => set({ muted: !get().muted }),

      setTheme: (theme) => {
        set({ theme });
        writePref('theme', theme);
      },

      setScale: (scale) => {
        set({ scale });
        writePref('scale', scale);
        zoom(scale).catch(() => {});
      },
    };
  });
}
