import { observableRef } from 'mobx';
import {
  LABELS,
  loadAlbum,
  loadAlbums,
  loadArtist,
  loadArtists,
  loadHistory,
  loadPlaylist,
  loadPlaylists,
  loadRecent,
  routeKey,
  type Cfg,
  type Loaded,
  type Route,
  type Sort,
} from '../api';
import { player } from '../player/player';
import { observable } from '../store';
import { afterRender } from '../ui';
import { keep, pick, saved } from './prefs';

export type Snap = { route: Route; title: string; result: Loaded | null; sort: Sort; anchor: number; np: boolean };
type Loader = (cfg: Cfg) => Promise<Loaded>;
type Cached = { x: Loaded; at: number };

const stored = () => Object.keys(localStorage).filter((k) => k.startsWith('cache:'));
const card = ['ratingKey', 'title', 'titleSort', 'thumb', 'addedAt', 'lastViewedAt', 'parentTitle', 'parentRatingKey', 'year', 'leafCount'];
const slim = (x: Loaded): Loaded => (x.kind === 'artists' || x.kind === 'albums' ? ({ ...x, items: x.items.map((i: object) => pick(i, card)) } as Loaded) : x);

const isFresh = (at = -Infinity) => Date.now() - at >= 0 && Date.now() - at < 60_000;

class Cache extends Map<string, Cached> {
  constructor() {
    super();
    for (const k of stored()) {
      const v = saved<Cached | null>(k, null);
      if (v?.x && v.at) super.set(k.slice(6), v);
    }
  }

  override set(k: string, v: Cached) {
    const key = `cache:${k}`;
    const others = stored().reduce((n, o) => n + (o === key ? 0 : (localStorage.getItem(o)?.length ?? 0)), 0);
    keep(key, JSON.stringify({ ...v, x: slim(v.x) }), 1_200_000 - others);
    return super.set(k, v);
  }

  override delete(k: string) {
    localStorage.removeItem(`cache:${k}`);
    return super.delete(k);
  }

  override clear() {
    stored().forEach((k) => localStorage.removeItem(k));
    super.clear();
  }
}

const views = { playlists: loadPlaylists, recent: loadRecent, history: loadHistory, artists: loadArtists, albums: loadAlbums };

export function loaderOf(r: Route): Loader | null {
  if ('view' in r) return views[r.view];
  if ('playlist' in r) return (c) => loadPlaylist(c, r.playlist);
  if ('artist' in r) return (c) => loadArtist(c, r.artist);
  if ('album' in r) return (c) => loadAlbum(c, r.album);
  return null;
}

export function titleOf(r: Route) {
  if ('view' in r) return LABELS[r.view];
  if ('search' in r) return LABELS.search;
  if ('playlist' in r) return r.playlist.title;
  return r.title ?? '';
}

export class Nav {
  cfg: Cfg | null = null;
  route: Route = { view: 'playlists' };
  root: keyof typeof LABELS = 'playlists';
  trail: Snap[] = [];
  ahead: Snap[] = [];
  heading = '';
  gridQuery = '';
  result: Loaded | null = null;
  error: string | null = null;
  loading = false;
  page: 'library' | 'settings' = 'library';
  sort: Sort = null;
  nowOpen = false;
  queueOpen = false;
  cache = new Cache();
  held: number | null = null;
  mainEl!: HTMLElement;
  headingEl!: HTMLHeadingElement;
  #seq = 0;

  constructor(cfg: Cfg | null) {
    this.cfg = cfg;
    observable(this, {
      cfg: observableRef,
      route: observableRef,
      trail: observableRef,
      ahead: observableRef,
      result: observableRef,
      sort: observableRef,
      cache: false,
      held: false,
      mainEl: false,
      headingEl: false,
    });
  }

  get pl() {
    return 'playlist' in this.route ? this.route.playlist : null;
  }

  #remember = (r: Route, x: Loaded) => 'view' in r && this.cache.set(routeKey(r), { x, at: Date.now() });
  focusTop = () => (this.page === 'library' && 'search' in this.route ? document.getElementById('search-field') : this.headingEl)?.focus();

  open = async (r: Route) => {
    this.page = 'library';
    this.sort = null;
    this.gridQuery = '';
    this.route = r;
    this.heading = titleOf(r);
    this.result = ('view' in r ? this.cache.get(routeKey(r))?.x : null) ?? null;
    this.error = null;
    this.mainEl.scrollTop = 0;
    const load = loaderOf(r);
    if (this.result && this.cfg && load) {
      this.heading = this.result.title;
      this.loading = false;
      ++this.#seq;
      await afterRender();
      if (this.#onLibrary()) this.focusTop();
      if ('view' in r && (r.view === 'artists' || r.view === 'albums') && isFresh(this.cache.get(routeKey(r))?.at)) return;
      return this.refresh();
    }
    this.loading = Boolean(this.cfg) && Boolean(load);
    const seq = ++this.#seq;
    if (!this.cfg) return;
    if (load) {
      try {
        const loaded = await load(this.cfg);
        if (seq !== this.#seq) return;
        this.result = loaded;
        this.#remember(r, loaded);
        this.heading = loaded.title;
      } catch (e) {
        if (seq !== this.#seq) return;
        this.error = String(e);
      }
    }
    this.loading = false;
    await afterRender();
    if (this.#onLibrary()) this.focusTop();
  };

  #onLibrary = () => this.page === 'library';

  refresh = async (): Promise<void> => {
    const load = loaderOf(this.route);
    if (!this.cfg || this.page !== 'library' || !load) return;
    if (this.loading) return this.open(this.route);
    const seq = ++this.#seq;
    const loaded = await load(this.cfg).catch(() => null);
    if (loaded && seq === this.#seq) {
      this.#remember(this.route, loaded);
      this.result = loaded;
      this.heading = loaded.title;
    }
  };

  go = (r: Route) => {
    const settings = this.page === 'settings';
    const from = this.snap(settings ? -1 : this.anchorOf());
    this.closeNow();
    if (routeKey(r) === routeKey(this.route)) return settings ? this.showPage('library') : undefined;
    this.ahead = [];
    this.trail = [...this.trail, from].slice(-50);
    return this.open(r);
  };

  snap = (anchor = this.anchorOf()): Snap => ({ route: this.route, title: this.heading, result: this.result, sort: this.sort, anchor, np: this.nowOpen });

  anchorOf = () => {
    if (this.held != null) return this.held;
    if (!this.mainEl.scrollTop) return 0;
    if (this.gridQuery.trim()) return -1;
    const r = this.mainEl.getBoundingClientRect();
    for (let y = r.top + 56; y < r.top + 400; y += 24) {
      const li = document.elementFromPoint(r.left + 40, y)?.closest('#content li');
      if (li?.hasAttribute('aria-posinset')) return Number(li.getAttribute('aria-posinset')) - 1;
      if (li) return [...document.querySelectorAll('#content li')].indexOf(li);
    }
    return 0;
  };

  back = () => {
    const s = this.trail.at(-1);
    if (!s) return;
    this.ahead = [...this.ahead, this.snap()].slice(-50);
    this.trail = this.trail.slice(0, -1);
    return this.restore(s);
  };

  forward = () => {
    const s = this.ahead.at(-1);
    if (!s) return;
    this.trail = [...this.trail, this.snap()].slice(-50);
    this.ahead = this.ahead.slice(0, -1);
    return this.restore(s);
  };

  restore = async (s: Snap) => {
    this.closeNow();
    this.gridQuery = '';
    if (!s.result || 'search' in s.route) {
      await this.open(s.route);
      if (s.np && player.track) this.openNow();
      return;
    }
    ++this.#seq;
    this.page = 'library';
    this.sort = s.sort;
    this.error = null;
    this.loading = false;
    this.route = s.route;
    this.heading = s.title;
    this.result = s.result;
    await afterRender();
    this.#scrollToAnchor(s.anchor);
    this.headingEl.focus({ preventScroll: true });
    if (s.np && player.track) this.openNow();
    if (this.pl || routeKey(this.route) === 'view:playlists') void this.refresh();
  };

  #scrollToAnchor(anchor: number) {
    const main = this.mainEl;
    if (anchor <= 0) {
      main.scrollTop = 0;
      return;
    }
    const tracks = !document.querySelector('#content .grid') && document.querySelector<HTMLElement>('#content ol.tracks');
    if (tracks) {
      main.scrollTop += tracks.getBoundingClientRect().top - main.getBoundingClientRect().top + anchor * 52 - 88;
      return;
    }
    const li = document.querySelectorAll<HTMLElement>('#content li')[anchor];
    if (!li) {
      main.scrollTop = 0;
      return;
    }
    const chunk = li.closest<HTMLElement>('.grid ul');
    if (chunk) chunk.style.contentVisibility = 'visible';
    li.scrollIntoView({ block: 'start' });
    if (chunk) chunk.style.contentVisibility = '';
  }

  nav = (k: keyof typeof LABELS) => {
    this.trail = this.ahead = [];
    this.root = k;
    void this.open(k === 'search' ? { search: '' } : { view: k });
  };

  home = () => {
    this.trail = this.ahead = [];
    this.root = 'playlists';
    void this.open({ view: 'playlists' });
  };

  showPage = async (p: 'library' | 'settings') => {
    this.page = p;
    await afterRender();
    this.focusTop();
  };

  openNow = () => {
    this.held = this.anchorOf();
    this.nowOpen = true;
  };

  closeNow = () => (this.nowOpen = false);

  toggleQueue = () => (this.queueOpen = !this.queueOpen);
  closeQueue = () => (this.queueOpen = false);
  search = (query: string) => (this.route = { search: query });
  filter = (query: string) => (this.gridQuery = query);
  sortBy = (s: Sort) => (this.sort = s);
  attach = (el: { main?: HTMLElement; heading?: HTMLHeadingElement }) => {
    if (el.main) this.mainEl = el.main;
    if (el.heading) this.headingEl = el.heading;
  };

  showing = (r: Route) => this.page === 'library' && !this.nowOpen && routeKey(r) === routeKey(this.route);
}
