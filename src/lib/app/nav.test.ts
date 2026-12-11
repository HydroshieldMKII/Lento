import { onlineManager, QueryObserver, type QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { createElement, useContext, useLayoutEffect, useRef } from 'react';
import type { Loaded, Route } from '../api';
import type { Anchor } from './scroll';

const loadArtists = vi.fn();
const loadPlaylists = vi.fn();

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), loadArtists, loadPlaylists }));

const { AnchorContext, anchorOf, scrollToAnchor, useScrollAnchor } = await import('./scroll');

function Register({ list }: { list: Anchor }) {
  useScrollAnchor(list);

  return null;
}

const { AppProvider, useApp, useAppStore } = await import('./provider');
const { useNavigation } = await import('./nav');

type Seen = { nav: ReturnType<typeof useNavigation>; slot: { current: Anchor | null } | null; app: ReturnType<typeof useAppStore> };

function Page({ list, onready, shown = false }: { list: Anchor; onready: (s: Seen) => void; shown?: boolean }) {
  const main = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const open = useApp((s) => 'playlist' in s.route);
  const nav = useNavigation(main, heading, false);
  const slot = useContext(AnchorContext);
  const app = useAppStore();

  useLayoutEffect(() => {
    onready({ nav, slot, app });
  });

  return open || shown ? createElement(Register, { list }) : null;
}

const { createQueryClient, forgetLibrary, libraryQuery, persistLibrary, viewOf } = await import('./library');
const loaded = { kind: 'artists', title: 'x', items: [] } as unknown as Loaded;

type Shown = { client: QueryClient; observer: QueryObserver<Loaded> | null; route: Route };

function make(): Shown {
  const client = createQueryClient();

  persistLibrary(client);

  return { client, observer: null, route: { view: 'playlists' } };
}

function show(n: Shown, r: Route) {
  n.observer?.destroy();
  n.observer = new QueryObserver(n.client, libraryQuery(r, { url: 'http://plex', token: 't' }));
  n.observer.subscribe(() => {});
  n.route = r;
}

const view = (n: Shown) => viewOf(n.observer!.getCurrentResult(), n.route);

async function open(n: Shown, r: Route) {
  show(n, r);
  await vi.waitFor(() => expect(n.client.isFetching()).toBe(0));
}

describe('library cache', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    localStorage.clear();
    loadArtists.mockReset().mockResolvedValue(loaded);
    loadPlaylists.mockReset().mockResolvedValue(loaded);
  });

  afterEach(() => vi.useRealTimers());

  it('skips refetching artists under 60 s and refetches after', async () => {
    const n = make();

    await open(n, { view: 'artists' });
    await open(n, { view: 'playlists' });
    await open(n, { view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_001);
    await open(n, { view: 'playlists' });
    await open(n, { view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(2);
  });

  it('still refetches on an explicit reload', async () => {
    const n = make();

    await open(n, { view: 'artists' });
    await view(n).reload();
    expect(loadArtists).toHaveBeenCalledTimes(2);
  });

  it('refetches artists after the library is forgotten', async () => {
    const n = make();

    await open(n, { view: 'artists' });
    forgetLibrary(n.client);
    await open(n, { view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(2);
  });

  it('always refetches a cached playlists view, showing the cached one meanwhile', async () => {
    const n = make();

    await open(n, { view: 'playlists' });
    await open(n, { view: 'artists' });
    show(n, { view: 'playlists' });
    expect(view(n).result).toEqual(loaded);
    expect(view(n).loading).toBe(false);
    await vi.waitFor(() => expect(loadPlaylists).toHaveBeenCalledTimes(2));
  });

  it('keeps the cache across a restart', async () => {
    await open(make(), { view: 'artists' });
    const n = make();

    await open(n, { view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(1);
    expect(view(n).result).toEqual(loaded);
  });

  it('stores only the card fields of artists', async () => {
    loadArtists.mockResolvedValue({ kind: 'artists', items: [{ ratingKey: '1', title: 'A', summary: 'long' }] });
    await open(make(), { view: 'artists' });
    expect((JSON.parse(localStorage.getItem('cache:view:artists')!) as { x: { items: unknown } }).x.items).toEqual([{ ratingKey: '1', title: 'A' }]);
  });

  it('refetches artists cached in the future after a clock change', async () => {
    localStorage.setItem('cache:view:artists', JSON.stringify({ x: loaded, at: Date.now() + 3_600_000 }));
    await open(make(), { view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(1);
  });

  it('keeps the stored cache under its budget', async () => {
    localStorage.setItem('cache:view:albums', JSON.stringify({ x: loaded, at: 1, pad: 'x'.repeat(1_199_000) }));
    loadArtists.mockResolvedValue({ kind: 'artists', items: [{ ratingKey: '1', title: 'A'.repeat(5_000) }] });
    const n = make();

    await open(n, { view: 'artists' });
    expect(localStorage.getItem('cache:view:artists')).toBeNull();
    expect(view(n).result?.kind).toBe('artists');
  });

  it('drops stored entries when the library is forgotten', async () => {
    const n = make();

    await open(n, { view: 'artists' });
    await open(n, { view: 'playlists' });
    forgetLibrary(n.client);
    expect(localStorage.getItem('cache:view:artists')).toBeNull();
    expect(localStorage.getItem('cache:view:playlists')).toBeNull();
  });

  it('keeps the stored entry when its query is garbage collected', async () => {
    const n = make();

    await open(n, { view: 'artists' });
    n.observer!.destroy();
    n.client.removeQueries({ queryKey: ['library', 'view:artists'] });
    expect(localStorage.getItem('cache:view:artists')).not.toBeNull();
    forgetLibrary(n.client);
    expect(localStorage.getItem('cache:view:artists')).toBeNull();
  });

  it('still fetches while the webview reports offline', async () => {
    onlineManager.setOnline(false);

    try {
      await open(make(), { view: 'artists' });
      expect(loadArtists).toHaveBeenCalledTimes(1);
    } finally {
      onlineManager.setOnline(true);
    }
  });

  it('ignores a stored entry of the wrong shape', async () => {
    localStorage.setItem('cache:view:artists', JSON.stringify({ x: { kind: 'artists' }, at: 1 }));
    const n = make();

    expect(n.client.getQueryData(['library', 'view:artists'])).toBeUndefined();
  });

  it('keeps an entry in memory when storage is full', async () => {
    localStorage.setItem('cache:view:artists', '{}');

    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });

    const n = make();

    await open(n, { view: 'artists' });
    full.mockRestore();
    expect(view(n).result).toEqual(loaded);
    expect(localStorage.getItem('cache:view:artists')).toBeNull();
  });

  it('shows the error of a failed load, and ignores a failed refetch of shown data', async () => {
    loadArtists.mockRejectedValueOnce('offline');
    const n = make();

    await open(n, { view: 'artists' });
    expect(view(n).error).toBe('offline');
    await view(n).reload();
    expect(view(n).error).toBeNull();
    loadArtists.mockRejectedValueOnce('offline');
    await view(n).reload();
    expect(view(n).error).toBeNull();
    expect(view(n).result).toEqual(loaded);
  });
});

describe('scroll anchor', () => {
  it('remembers the top row of a scrolled list, and nothing for a filtered grid', () => {
    const main = document.createElement('main');
    const list = { anchor: () => 7, scrollTo: vi.fn() };

    expect(anchorOf(main, list)).toBe(0);
    main.scrollTop = 40;
    expect([anchorOf(main, list), anchorOf(main, null)]).toEqual([7, 0]);
    scrollToAnchor(main, 7, { current: list });
    expect([list.scrollTo.mock.calls, main.scrollTop]).toEqual([[[7]], 40]);
    scrollToAnchor(main, 0, { current: list }, 300);
    expect(main.scrollTop).toBe(300);
    scrollToAnchor(main, -1, { current: list }, 300);
    expect(main.scrollTop).toBe(0);
  });

  const page = (list: Anchor, shown = false) => {
    let seen: Seen | undefined;

    const ui = (on: boolean) => createElement(AppProvider, null, createElement(Page, { list, shown: on, onready: (s) => void (seen = s) }));

    const view = render(ui(shown));

    return { seen: () => seen!, show: () => view.rerender(ui(true)) };
  };

  it('does not carry a row still waiting for one page onto the next page opened', () => {
    const list = { anchor: () => 0, scrollTo: vi.fn() };
    const { seen } = page(list);

    scrollToAnchor(document.createElement('main'), 400, seen().slot);
    act(() => seen().nav.go({ playlist: { ratingKey: 'p9', title: 'Other' } }));

    expect(list.scrollTo).not.toHaveBeenCalled();
  });

  it('keeps a waiting row through actions that stay on the page', () => {
    const list = { anchor: () => 0, scrollTo: vi.fn() };
    const { seen, show } = page(list);

    scrollToAnchor(document.createElement('main'), 400, seen().slot);
    act(() => seen().nav.back());
    act(() => seen().nav.openNow());
    show();

    expect(list.scrollTo.mock.calls).toEqual([[400]]);
  });

  it('drops a waiting row when the list is filtered before it loads', () => {
    const list = { anchor: () => 0, scrollTo: vi.fn() };
    const { seen, show } = page(list);

    scrollToAnchor(document.createElement('main'), 400, seen().slot);
    act(() => seen().app.setState({ gridQuery: 'x' }));
    show();

    expect(list.scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls a list that is still loading to its row once it registers', () => {
    const main = document.createElement('main');
    const slot = { current: null as Anchor | null };
    const list = { anchor: () => 0, scrollTo: vi.fn() };
    const ui = (on: boolean) => createElement(AnchorContext, { value: slot }, on ? createElement(Register, { list }) : null);
    const view = render(ui(false));

    scrollToAnchor(main, 400, slot);
    expect(main.scrollTop).toBe(0);
    view.rerender(ui(true));
    expect(list.scrollTo.mock.calls).toEqual([[400]]);
  });
});
