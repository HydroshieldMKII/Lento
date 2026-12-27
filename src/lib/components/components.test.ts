import { invoke } from '@tauri-apps/api/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { serve, state, track } from '../../test/plex';
import { createPlayerStore } from '../player/player';
import { usePlayerSync } from '../player/sync';
import { AppProvider } from '../app/provider';
import { QueryClientProvider } from '@tanstack/react-query';
import { createElement, useLayoutEffect, type ReactElement } from 'react';
import { createQueryClient } from '../app/library';
import { SharedContext, type Shared } from '../app/context';
import { AnchorContext, type Anchor } from '../app/scroll';
import Menu from './layout/Menu';
import PlaylistDialogs from './dialogs/PlaylistDialogs';
import Sidebar from './layout/Sidebar';
import CardGrid from './library/CardGrid';
import TrackList from './library/TrackList';
import SearchView from './library/SearchView';
import Boundary from './layout/Boundary';
import Lyrics from './player/Lyrics';
import AudioInfo from './settings/AudioInfo';
import baseCss from '../../styles/base.css?raw';
import playerCss from '../../styles/player.css?raw';
import nowPlayingCss from '../../styles/now-playing.css?raw';
import overlaysCss from '../../styles/overlays.css?raw';
import libraryCss from '../../styles/library.css?raw';
import responsiveCss from '../../styles/responsive.css?raw';

const cfg = { url: 'http://plex', token: 't' };
const shared: Shared = { served: null, cfg };

const withShared = (el: ReactElement, value = shared) =>
  render(createElement(AppProvider, null, createElement(QueryClientProvider, { client: createQueryClient() }, createElement(SharedContext, { value }, el))));

const jumpTo = (root: HTMLElement) =>
  ((o: ScrollToOptions) => {
    root.scrollTop = o.top ?? 0;
    fireEvent.scroll(root);
  }) as typeof root.scrollTo;

beforeEach(() => serve());

describe('Add to playlist', () => {
  it('is one Tab stop with the arrows, Home and End moving between playlists', () => {
    const lists = ['A', 'B', 'C'].map((title) => ({ ratingKey: title, title }));

    render(createElement(PlaylistDialogs, { ask: { kind: 'add', tracks: [], lists }, onclose() {}, onadd() {}, onrename() {}, ondelete() {} } as never));

    const items = ['A', 'B', 'C'].map((name) => screen.getByRole('button', { name }));

    expect(items.map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    items[0]!.focus();
    fireEvent.keyDown(items[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1]!, { key: 'End' });
    expect(document.activeElement).toBe(items[2]);
    fireEvent.keyDown(items[2]!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1]!, { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0]!, { key: 'End' });
    expect(items.map((b) => b.tabIndex)).toEqual([-1, -1, 0]);
  });
});

describe('Menu', () => {
  it('gives focus back to the control that opened it when it closes from inside', () => {
    const opener = document.createElement('button');

    document.body.append(opener);
    opener.focus();
    const view = render(createElement(Menu, { x: 0, y: 0, items: [{ label: 'One', run() {} }], onclose() {} }));

    expect(document.activeElement?.textContent).toBe('One');
    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('opens above its ⋯ button when there is no room below', () => {
    const opener = document.createElement('button');

    opener.setAttribute('aria-haspopup', 'menu');
    opener.setAttribute('aria-expanded', 'true');
    document.body.append(opener);
    vi.spyOn(opener, 'getBoundingClientRect').mockReturnValue({ top: 700, bottom: 728, left: 10, right: 38, width: 28, height: 28 } as DOMRect);
    const size = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 150 } as DOMRect);

    render(createElement(Menu, { x: 10, y: 732, items: [{ label: 'One', run() {} }], onclose() {} }));
    expect(screen.getByRole('menu').style.top).toBe('546px');
    size.mockRestore();
    opener.remove();
  });

  it('jumps with Home, End and a typed letter, separates groups, and closes when the window resizes', () => {
    const run = vi.fn();
    const onclose = vi.fn();

    render(
      createElement(Menu, {
        x: 10,
        y: 10,
        items: [
          { label: 'Play next', run },
          { label: 'Go to artist', run, group: 1 },
          { label: 'Go to album', run, group: 1 },
          { label: 'Remove', run, danger: true, group: 2 },
        ],
        onclose,
      }),
    );

    const [play, artist, album, remove] = screen.getAllByRole('menuitem') as [HTMLElement, HTMLElement, HTMLElement, HTMLElement];

    expect(document.querySelectorAll('.menu-sep')).toHaveLength(2);
    fireEvent.keyDown(play, { key: 'End' });
    expect(document.activeElement).toBe(remove);
    fireEvent.keyDown(remove, { key: 'Home' });
    expect(document.activeElement).toBe(play);
    fireEvent.keyDown(play, { key: 'g' });
    expect(document.activeElement).toBe(artist);
    fireEvent.keyDown(artist, { key: 'g' });
    expect(document.activeElement).toBe(album);
    fireEvent.pointerMove(remove);
    expect(document.activeElement).toBe(remove);
    fireEvent(window, new Event('resize'));
    expect(onclose).toHaveBeenCalled();
  });

  it('moves with the arrow keys, wraps, and closes on Escape, Tab or a click outside', async () => {
    const run = vi.fn();
    const onclose = vi.fn();

    render(
      createElement(Menu, {
        x: 10,
        y: 10,
        items: [
          { label: 'One', run },
          { label: 'Two', run },
          { label: 'Three', run, danger: true },
        ],
        onclose,
      }),
    );

    const [one, two, three] = screen.getAllByRole('menuitem') as [HTMLElement, HTMLElement, HTMLElement];

    expect(document.activeElement).toBe(one);
    fireEvent.keyDown(one, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(two);
    fireEvent.keyDown(two, { key: 'ArrowUp' });
    fireEvent.keyDown(one, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(three);
    screen.getByRole('menu').focus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(three);
    screen.getByRole('menu').focus();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(one);
    fireEvent.keyDown(one, { key: 'x' });
    fireEvent.keyDown(one, { key: 'Escape' });
    fireEvent.keyDown(one, { key: 'Tab' });
    expect(onclose).toHaveBeenCalledTimes(2);
    fireEvent.click(three);
    expect(run).toHaveBeenCalledOnce();
    const opener = document.createElement('button');

    opener.setAttribute('aria-expanded', 'true');
    document.body.append(opener);
    fireEvent.pointerDown(opener);
    expect(onclose).toHaveBeenCalledTimes(3);
    fireEvent.pointerDown(document.body);
    fireEvent.pointerDown(one);
    expect(onclose).toHaveBeenCalledTimes(4);
  });
});

describe('Sidebar', () => {
  it('marks the current page and navigates', async () => {
    const onnav = vi.fn();
    const onsettings = vi.fn();

    render(createElement(AppProvider, null, createElement(Sidebar, { root: 'albums', settings: false, inert: false, onnav, onsettings, onopen: vi.fn() })));
    expect(screen.getByRole('button', { name: 'Albums' }).getAttribute('aria-current')).toBe('page');
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onnav).toHaveBeenCalledWith('history');
    expect(onsettings).toHaveBeenCalledOnce();
  });

  it('shows the new playlist cover, never the old one, when the queue starts from another playlist', () => {
    const store = createPlayerStore(() => null);
    const from = (ratingKey: string) => ({ ratingKey, title: ratingKey, composite: `/comp/${ratingKey}` });

    store.setState({ origin: from('p1') });
    const sidebar = createElement(Sidebar, { root: 'albums', settings: false, inert: false, onnav: vi.fn(), onsettings: vi.fn(), onopen: vi.fn() });

    render(createElement(AppProvider, { store, children: createElement(SharedContext, { value: { cfg, served: cfg } }, sidebar) }));
    fireEvent.load(document.querySelector('.origin img')!);
    act(() => store.setState({ origin: from('p3') }));

    expect(document.querySelectorAll('.origin img')).toHaveLength(1);
  });
});

describe('TrackList', () => {
  it('renders only the rows near the viewport of a very large list', () => {
    const tracks = Array.from({ length: 10_000 }, (_, i) => track(String(i)));

    withShared(createElement(TrackList, { tracks, currentKey: '3', currentIndex: null, onplay: () => {}, follow: true }));
    const rows = screen.getAllByRole('listitem');

    expect(rows.length).toBeLessThanOrEqual(64);
    expect(rows[0]!.getAttribute('aria-setsize')).toBe('10000');
    expect(rows[3]!.getAttribute('aria-current')).toBe('true');
  });

  it('keeps the focused row rendered after it scrolls out of range', () => {
    const tracks = Array.from({ length: 500 }, (_, i) => track(String(i)));

    withShared(createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {} }));
    const list = screen.getByRole('list');

    list.style.overflowY = 'auto';
    const first = screen.getAllByRole('listitem')[0]!.querySelector('button')!;

    first.focus();
    list.scrollTop = 20_000;
    fireEvent.scroll(list);
    const rows = screen.getAllByRole('listitem');

    expect(rows.length).toBeLessThanOrEqual(64);
    expect(rows[0]!.getAttribute('aria-posinset')).toBe('1');
    expect(rows.at(-1)!.getAttribute('aria-posinset')).not.toBe('1');
    expect(document.activeElement).toBe(first);
    expect(first.isConnected).toBe(true);
  });

  it('shows the quality label only when the setting is on', () => {
    const tracks = [track('1', { Media: [{ audioCodec: 'flac', bitrate: 1411 }] })];
    const list = () => withShared(createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {} }));

    const off = list();

    expect(document.querySelector('.q')).toBeNull();
    off.unmount();
    localStorage.setItem('quality', '1');
    onTestFinished(() => localStorage.removeItem('quality'));
    list();
    expect(document.querySelector('.q')?.textContent).toBe('FLAC · 1411 kbps');
  });

  it('holds off following the playing track after the user scrolls the list, then catches up when the hold ends', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });

    onTestFinished(() => {
      vi.useRealTimers();
    });

    const tracks = Array.from({ length: 500 }, (_, i) => track(String(i)));

    const ui = (currentKey: string) =>
      createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey, currentIndex: null, onplay: () => {}, follow: true }));

    const view = render(ui('3'));
    const list = screen.getByRole('list');
    const scrolled = vi.spyOn(list, 'scrollTo');

    fireEvent.wheel(list);
    view.rerender(ui('200'));
    vi.setSystemTime(Date.now() - 60_000);
    act(() => void vi.advanceTimersByTime(3000));
    expect(scrolled).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1100));
    expect(scrolled).toHaveBeenCalled();
    scrolled.mockClear();
    fireEvent.wheel(list);
    act(() => void vi.advanceTimersByTime(5000));
    expect(scrolled).not.toHaveBeenCalled();
  });

  it('hides the date column only where the list has no column headers', () => {
    const tracks = [track('1')];
    const view = render(createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {} })));

    expect(screen.getByRole('list').classList.contains('no-added')).toBe(true);

    view.rerender(
      createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {}, onsort: () => {} })),
    );

    expect(screen.getByRole('list').classList.contains('no-added')).toBe(false);
  });

  it('opens a row menu below its ⋯ button rather than under the cursor', () => {
    const onmenu = vi.fn();

    render(createElement(AppProvider, null, createElement(TrackList, { tracks: [track('1')], currentKey: null, currentIndex: null, onplay() {}, onmenu })));
    const more = screen.getByRole('button', { name: /More options/ });

    vi.spyOn(more, 'getBoundingClientRect').mockReturnValue({ left: 300, bottom: 120 } as DOMRect);
    fireEvent.click(more, { clientX: 310, clientY: 110 });
    expect(onmenu).toHaveBeenCalledWith(0, 300, 124, 'main:0');
  });

  it('keeps the rows in view still when new tracks arrive at the top of a scrolled list', () => {
    const old = [track('1'), track('2'), track('3')];

    const ui = (tracks: typeof old) =>
      createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay() {}, anchored: true }));

    const view = render(ui(old));

    document.documentElement.scrollTop = 100;
    view.rerender(ui([track('8'), track('9'), ...old]));
    expect(document.documentElement.scrollTop).toBe(100 + 2 * 52);
    const sorted = [...old, track('8'), track('9')];

    view.rerender(
      createElement(
        AppProvider,
        null,
        createElement(TrackList, { tracks: sorted, currentKey: null, currentIndex: null, onplay() {}, anchored: true, sort: { key: 'title', desc: false } }),
      ),
    );

    expect(document.documentElement.scrollTop).toBe(100 + 2 * 52);
    document.documentElement.scrollTop = 0;
  });

  it('scrolls a row reached by keyboard in the queue clear of its faded bottom edge', async () => {
    const tracks = Array.from({ length: 100 }, (_, i) => track(String(i)));

    render(createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {}, scope: 'queue' })));
    const root = document.documentElement;

    Object.defineProperty(root, 'scrollHeight', { value: 100 * 52, configurable: true });
    onTestFinished(() => void Reflect.deleteProperty(root, 'scrollHeight'));
    const scrolled = vi.spyOn(root, 'scrollTo');

    screen.getAllByRole('listitem')[14]!.querySelector<HTMLElement>('.row')!.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    await new Promise(requestAnimationFrame);
    expect(scrolled.mock.calls.at(-1)?.[0]).toMatchObject({ top: 16 * 52 + 48 - 800 });
  });

  it('keeps Tab into a scrolled list on the first row in view, not an overscan row above it', () => {
    const tracks = Array.from({ length: 500 }, (_, i) => track(String(i)));

    render(createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {} })));
    const root = document.documentElement;

    act(() => jumpTo(root)({ top: 5200 }));
    onTestFinished(() => void (root.scrollTop = 0));
    const stop = screen.getAllByRole('listitem').find((li) => li.querySelector('.row')?.getAttribute('tabindex') === '0');

    expect(stop?.getAttribute('aria-posinset')).toBe('102');
  });

  it('moves focus between rows with the arrow keys, Home and End', async () => {
    const tracks = Array.from({ length: 5 }, (_, i) => track(String(i)));

    render(createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {} })));
    const rows = () => screen.getAllByRole('listitem').map((li) => li.querySelector<HTMLElement>('.row')!);

    const press = async (key: string) => {
      fireEvent.keyDown(document.activeElement!, { key });
      await new Promise(requestAnimationFrame);
    };

    rows()[0]!.focus();
    await press('ArrowDown');
    expect(document.activeElement).toBe(rows()[1]);
    await press('End');
    expect(document.activeElement).toBe(rows()[4]);
    await press('ArrowDown');
    expect(document.activeElement).toBe(rows()[4]);
    await press('Home');
    expect(document.activeElement).toBe(rows()[0]);
  });

  it('does not follow the playing track while a row is being dragged', () => {
    const tracks = Array.from({ length: 500 }, (_, i) => track(String(i)));

    const ui = (currentKey: string) =>
      createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey, currentIndex: null, onplay: () => {}, onmove: () => {}, follow: true }));

    const view = render(ui('3'));
    const list = screen.getByRole('list');
    const scrolled = vi.spyOn(list, 'scrollTo');
    const row = screen.getAllByRole('listitem')[5]!.querySelector('.row')!;

    fireEvent.pointerDown(row, { button: 0, clientY: 100 });
    fireEvent.pointerMove(row, { buttons: 1, clientY: 130 });
    expect(list.classList.contains('reordering')).toBe(true);
    expect(list.style.getPropertyValue('--drag-y')).toBe('30px');
    view.rerender(ui('200'));
    expect(scrolled).not.toHaveBeenCalled();
  });

  const dragToEdge = () => {
    const tracks = Array.from({ length: 50 }, (_, i) => track(String(i)));

    const view = render(
      createElement(AppProvider, null, createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {}, onmove: () => {} })),
    );

    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ top: 0, bottom: 200, height: 200, left: 0, right: 400, width: 400 } as DOMRect);

    const row = screen.getAllByRole('listitem')[1]!.querySelector('.row')!;

    fireEvent.pointerDown(row, { button: 0, clientY: 100 });
    fireEvent.pointerMove(row, { buttons: 1, clientY: 190 });

    return { view, rect, row };
  };

  it('keeps scrolling while a dragged row is held at the edge of the list', async () => {
    const frames = vi.spyOn(window, 'requestAnimationFrame');
    const { rect, row } = dragToEdge();
    const asked = frames.mock.calls.length;

    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(frames.mock.calls.length).toBeGreaterThan(asked + 2);
    fireEvent.pointerUp(row);
    expect(document.documentElement.scrollTop).toBeGreaterThan(24);
    document.documentElement.scrollTop = 0;
    rect.mockRestore();
    frames.mockRestore();
  });

  it('stops scrolling at the edge once the list goes away mid-drag', async () => {
    const { view, rect } = dragToEdge();

    await new Promise(requestAnimationFrame);
    view.unmount();
    const at = document.documentElement.scrollTop;

    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    expect(document.documentElement.scrollTop).toBe(at);
    document.documentElement.scrollTop = 0;
    rect.mockRestore();
  });

  it('registers its anchor only when it is the main list', async () => {
    const slot: { current: Anchor | null } = { current: null };
    const tracks = Array.from({ length: 500 }, (_, i) => track(String(i)));

    const mount = (anchored: boolean) =>
      render(
        createElement(
          AppProvider,
          null,
          createElement(AnchorContext, { value: slot }, createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {}, anchored })),
        ),
      );

    mount(false).unmount();
    expect(slot.current).toBeNull();
    const view = mount(true);
    const reg = slot.current!;
    const root = document.documentElement;

    Object.defineProperty(root, 'scrollHeight', { value: 30_000, configurable: true });
    root.scrollTo = jumpTo(root);
    reg.scrollTo(120);
    await waitFor(() => expect(root.scrollTop).toBe(120 * 52 - 88));
    expect(reg.anchor()).toBe(120);
    Reflect.deleteProperty(root, 'scrollTo');
    Reflect.deleteProperty(root, 'scrollHeight');
    view.unmount();
    expect(slot.current).toBeNull();
  });
});

describe('TrackList restore', () => {
  it('applies a wanted row only once the top margin is measured', async () => {
    const slot: { current: Anchor | null } = { current: null };
    const tracks = Array.from({ length: 500 }, (_, i) => track(String(i)));
    const root = document.documentElement;

    const top = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return { top: this.tagName === 'OL' ? 200 - root.scrollTop : 0 } as DOMRect;
    });

    Object.defineProperty(root, 'scrollHeight', { value: 30_000, configurable: true });
    root.scrollTo = jumpTo(root);
    const element = createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {}, anchored: true });

    const Probe = () => {
      useLayoutEffect(() => slot.current?.scrollTo(120), []);

      return null;
    };

    render(createElement(AppProvider, null, createElement(AnchorContext, { value: slot }, element, createElement(Probe))));
    await waitFor(() => expect(root.scrollTop).toBe(200 + 120 * 52 - 88));
    top.mockRestore();
    Reflect.deleteProperty(root, 'scrollTo');
    Reflect.deleteProperty(root, 'scrollHeight');
  });
});

describe('SearchView', () => {
  it('keeps saying there are no results, dimmed, while the next query is on its way', async () => {
    vi.mocked(invoke).mockResolvedValue({ MediaContainer: { Hub: [] } });
    const props = { onopen() {}, onplay() {}, onplaycard() {}, onmenu() {}, onartist() {}, onalbum() {}, currentKey: null };
    const client = createQueryClient();

    const ui = (query: string) =>
      createElement(
        AppProvider,
        null,
        createElement(QueryClientProvider, { client }, createElement(SharedContext, { value: shared }, createElement(SearchView, { ...props, query }))),
      );

    const view = render(ui('zz'));

    await screen.findByText('No results for “zz”', {}, { timeout: 2000 });
    view.rerender(ui('zzz'));
    expect(screen.getByText('No results for “zz”').closest('.results')?.classList.contains('stale')).toBe(true);
    await screen.findByText('No results for “zzz”', {}, { timeout: 2000 });
  });
});

describe('Lyrics', () => {
  it('fades in the no-lyrics note fresh rather than swapping the loading text in place', async () => {
    const t = track('1', { Media: [] });

    let reply: (v: unknown) => void = () => {};

    vi.mocked(invoke).mockImplementation(() => new Promise((done) => (reply = done)));
    withShared(createElement(Lyrics, { track: t, position: 0, onseek: () => {} }));
    const loading = await screen.findByText('Loading lyrics…');
    const region = screen.getByRole('status');

    reply({ MediaContainer: { Metadata: [t] } });
    const none = await screen.findByText('No lyrics for this track');

    expect(none).not.toBe(loading);
    expect(loading.isConnected).toBe(false);
    expect(screen.getByRole('status')).toBe(region);
  });

  it('lets the keyboard reach and scroll untimed lyrics, which have no line buttons', async () => {
    const t = track('1');

    vi.mocked(invoke).mockImplementation(async (_c, a) =>
      (a as { url: string }).url.endsWith('/metadata/1') ? { MediaContainer: { Metadata: [t] } } : 'plain words\nmore words',
    );

    withShared(createElement(Lyrics, { track: t, position: 0, onseek: () => {} }));
    await screen.findByText('plain words');
    expect(screen.getByRole('list', { name: 'Lyrics' }).tabIndex).toBe(0);
  });

  it('shows untimed lyrics, a missing state, and retries a failure', async () => {
    const t = track('1');

    vi.mocked(invoke).mockImplementation(async (_c, a) => {
      const url = (a as { url: string }).url;

      if (url.endsWith('/library/metadata/1')) return { MediaContainer: { Metadata: [t] } };

      return 'plain words\nmore words';
    });

    withShared(createElement(Lyrics, { track: t, position: 0, onseek: () => {} }));
    await screen.findByText('plain words');
    serve();
    state.fail = /metadata\/9/;
    withShared(createElement(Lyrics, { track: track('9'), position: 0, onseek: () => {} }));
    await screen.findByText(/Could not load lyrics/);
    vi.mocked(invoke).mockResolvedValue({ MediaContainer: { Metadata: [track('9', { Media: [] })] } });
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByText('No lyrics for this track');
  });

  it('fills three dots in turn during an intro or a long gap, and shows none for a short one', async () => {
    const t = track('1');
    const words = '[00:08.00]one\n[00:10.00]\n[00:22.00]two\n[00:23.00]\n[00:25.00]three';

    vi.mocked(invoke).mockImplementation(async (_c, a) => ((a as { url: string }).url.endsWith('/metadata/1') ? { MediaContainer: { Metadata: [t] } } : words));
    const client = createQueryClient();

    const ui = (position: number) =>
      createElement(
        QueryClientProvider,
        { client },
        createElement(SharedContext, { value: shared }, createElement(Lyrics, { track: t, position, onseek: () => {} })),
      );

    const fill = () => [...document.querySelectorAll<HTMLElement>('.dots i')].map((d) => Number(d.style.getPropertyValue('--p')));
    const view = render(ui(0));

    await screen.findByText('one');
    expect(fill()).toEqual([0.1875, 0, 0, 0, 0, 0]);
    view.rerender(ui(15));
    expect(fill()).toEqual([1, 1, 1, 1, 0.375, 0]);
    expect([...document.querySelectorAll('.dots')].map((d) => d.classList.contains('gone'))).toEqual([true, false]);
  });

  it('keeps the blur when a line is pressed to seek or Tab leaves the lyrics, but not when the list itself is grabbed', async () => {
    const t = track('1');

    vi.mocked(invoke).mockImplementation(async (_c, a) =>
      (a as { url: string }).url.endsWith('/metadata/1') ? { MediaContainer: { Metadata: [t] } } : '[00:01.00]one\n[00:05.00]two',
    );

    withShared(createElement(Lyrics, { track: t, position: 0, onseek: () => {} }));
    const line = await screen.findByRole('button', { name: 'two' });
    const list = screen.getByRole('list', { name: 'Lyrics' });

    fireEvent.pointerDown(line);
    fireEvent.keyDown(line, { key: ' ' });
    fireEvent.keyDown(line, { key: 'ArrowRight' });
    fireEvent.keyDown(line, { key: 'Tab' });
    fireEvent.keyDown(line, { key: 'Tab', shiftKey: true });
    expect(list.classList.contains('browsing')).toBe(false);
    fireEvent.pointerDown(list);
    expect(list.classList.contains('browsing')).toBe(true);
    const lines = screen.getAllByRole('button').filter((b) => b.closest('ol'));

    expect(lines.filter((b) => b.tabIndex === 0)).toHaveLength(1);
    lines[0]!.focus();
    fireEvent.keyDown(lines[0]!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(lines[1]);
  });

  it('returns to the current line when the browse hold ends', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    const client = createQueryClient();

    render(
      createElement(
        AppProvider,
        null,
        createElement(
          QueryClientProvider,
          { client },
          createElement(SharedContext, { value: shared }, createElement(Lyrics, { track: track('1'), position: 6, onseek: () => {} })),
        ),
      ),
    );

    const list = (await screen.findByText('second line')).closest('ol')!;

    fireEvent.wheel(list);
    list.scrollTop = 300;
    await act(() => vi.advanceTimersByTimeAsync(4100));
    await waitFor(() => expect(list.scrollTop).toBe(0));
  });

  it('scrolls back to the top when the position returns before the first line', async () => {
    const client = createQueryClient();
    const lyrics = (position: number) => createElement(Lyrics, { track: track('1'), position, onseek: () => {} });

    const at = (position: number) =>
      createElement(AppProvider, null, createElement(QueryClientProvider, { client }, createElement(SharedContext, { value: shared }, lyrics(position))));

    const view = render(at(6));
    const list = (await screen.findByText('second line')).closest('ol')!;

    list.scrollTop = 300;
    view.rerender(at(0));
    await waitFor(() => expect(list.scrollTop).toBe(0), { timeout: 2000 });
  });
});

describe('AudioInfo', () => {
  const mount = (store = createPlayerStore(() => null)) => (render(createElement(AppProvider, { store, children: createElement(AudioInfo) })), store);
  const setRate = (store: ReturnType<typeof createPlayerStore>, rate: number) => act(() => store.setState((s) => ({ status: { ...s.status, rate } })));

  it('compares the hardware rate with the file', async () => {
    const store = createPlayerStore(() => null);

    setRate(store, 96000);

    vi.mocked(invoke).mockResolvedValue({
      output: { host: 'ALSA', device: 'default', rate: 96000, channels: 2 },
      hardware: [
        { name: 'USB · DAC', rate: 96000, format: 'S24_3LE', channels: 2 },
        { name: 'HDMI', rate: 48000, format: 'S16_LE', channels: 2 },
      ],
      rate_matching: ['PULSE_PROP=node.force-rate=0'],
    });

    mount(store);
    await screen.findByText('USB · DAC: 96 kHz · S24_3LE · 2 ch');
    expect(screen.getByText('HDMI: 48 kHz · S16_LE · 2 ch')).toBeTruthy();
    expect(screen.getByText('By the system: 96 kHz → 48 kHz on HDMI')).toBeTruthy();
    expect(screen.getByText('96 kHz · 32-bit float · 2 ch · ALSA · default')).toBeTruthy();
    expect(screen.getByText('100% · samples unchanged')).toBeTruthy();
    expect(screen.getByText('PULSE_PROP=node.force-rate=0')).toBeTruthy();
    setRate(store, 0);
    vi.mocked(invoke).mockResolvedValue({ output: null, hardware: [], rate_matching: [] });
    await waitFor(() => expect(screen.getByText('No running device reported')).toBeTruthy(), { timeout: 2000 });
    expect(screen.getByText('Not set')).toBeTruthy();
    expect(screen.queryByText('Resampling')).toBeNull();
  });

  it('credits a conversion to Lento when it sends the device another rate than the file', async () => {
    const store = createPlayerStore(() => null);

    setRate(store, 48000);

    vi.mocked(invoke).mockResolvedValue({
      output: { host: 'CoreAudio', device: 'Thresh', rate: 44100, channels: 2 },
      hardware: [{ name: 'Thresh', rate: 44100, format: 'F32', channels: 2 }],
      rate_matching: [],
    });

    mount(store);

    await screen.findByText('By Lento: 48 kHz → 44.1 kHz');
    expect(screen.queryByText(/By the system/)).toBeNull();
  });

  it('lists two running substreams of one device', async () => {
    const sub = { name: 'USB · DAC', rate: 44100, format: 'S16_LE', channels: 2 };

    vi.mocked(invoke).mockResolvedValue({ output: null, hardware: [sub, sub], rate_matching: [] });
    mount();
    await waitFor(() => expect(screen.getAllByText(/USB · DAC: 44.1 kHz/)).toHaveLength(2));
  });
});

describe('CardGrid', () => {
  it('registers its anchor as a card index, restores to it, and keeps Tab on the first card in view', async () => {
    const slot: { current: Anchor | null } = { current: null };
    const root = document.documentElement;

    Object.defineProperty(root, 'scrollHeight', { value: 200_000, configurable: true });
    root.scrollTo = jumpTo(root);
    const card = (n: number) => ({ key: String(n), title: `Card ${n}`, sub: '', thumb: '' });
    const items = Array.from({ length: 300 }, (_, i) => i);

    const view = render(
      createElement(
        AppProvider,
        null,
        createElement(
          AnchorContext,
          { value: slot },
          createElement(CardGrid<number>, { items, card, noun: 'albums', onopen() {}, onplay() {}, anchored: true }),
        ),
      ),
    );

    expect(screen.getAllByRole('listitem').length).toBeLessThan(20);
    slot.current!.scrollTo(150);
    await waitFor(() => expect(root.scrollTop).toBeGreaterThan(0));
    expect(slot.current!.anchor()).toBe(150);
    expect(screen.getByRole('button', { name: 'Card 150' }).tabIndex).toBe(0);
    view.unmount();
    expect(slot.current).toBeNull();
    Reflect.deleteProperty(root, 'scrollTo');
    Reflect.deleteProperty(root, 'scrollHeight');
  });

  it('shows Play as busy until the card has started playing', async () => {
    let done = () => {};

    const started = new Promise<void>((r) => (done = r));
    const card = (n: number) => ({ key: String(n), title: `Card ${n}`, sub: '', thumb: '' });

    withShared(createElement(CardGrid<number>, { items: [1], card, noun: 'albums', onopen() {}, onplay: () => started }));
    const play = screen.getByRole('button', { name: 'Play Card 1' });

    fireEvent.click(play);
    expect(play.getAttribute('aria-busy')).toBe('true');
    await act(async () => done());
    expect(play.getAttribute('aria-busy')).toBe('false');
  });

  it('moves between cards with the arrow keys from a single Tab stop', async () => {
    const card = (n: number) => ({ key: String(n), title: `Card ${n}`, sub: '', thumb: '' });

    withShared(createElement(CardGrid<number>, { items: [1, 2, 3], card, noun: 'albums', onopen() {}, onplay() {} }));
    const cards = () => screen.getAllByRole('button').filter((b) => b.classList.contains('card'));

    await waitFor(() => expect(cards().length).toBe(3));
    expect(cards().filter((b) => b.tabIndex === 0)).toHaveLength(1);
    cards()[0]!.focus();
    const handled = !fireEvent.keyDown(cards()[0]!, { key: 'ArrowRight' });

    await new Promise(requestAnimationFrame);
    expect(handled).toBe(true);
    expect(document.activeElement).toBe(cards()[1]);
  });

  it('keeps the matching cards when filtered and says so when none match', () => {
    const card = (n: number) => ({ key: String(n), title: `Card ${n}`, sub: '', thumb: '' });
    const props = { items: [1, 2, 3, 12], card, noun: 'albums', onopen() {}, onplay() {} };
    const view = withShared(createElement(CardGrid<number>, { ...props, query: 'card 1' }));

    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    view.rerender(createElement(AppProvider, null, createElement(CardGrid<number>, { ...props, query: 'zzz' })));
    expect(screen.getByRole('status').textContent).toBe('No albums match “zzz”Try a shorter or different filter.');
  });

  it.each([
    [1, 328],
    [2, 480],
  ])('requests covers sized for a pixel ratio of %i', async (ratio, width) => {
    const before = window.devicePixelRatio;

    Object.defineProperty(window, 'devicePixelRatio', { value: ratio, configurable: true });

    try {
      const card = () => ({ key: 'a', title: 'A', sub: '', thumb: '/a/1' });

      const { container } = withShared(createElement(CardGrid<number>, { items: [1], card, noun: 'albums', onopen() {}, onplay() {} }), {
        ...shared,
        served: cfg,
      });

      await waitFor(() => expect(decodeURIComponent(container.querySelector('img')?.src ?? '')).toContain(`width=${width}&`));
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: before, configurable: true });
    }
  });
});

const block = (css: string, selector: string) => css.split(`\n${selector} {\n`)[1]?.split('\n}')[0] ?? '';

describe('lyric blur', () => {
  it('blurs other lines with a text shadow, which a moving line cannot clip, rather than a filter', () => {
    const line = block(nowPlayingCss, '.lyrics.timed li');

    expect(line).toContain('color: transparent;');
    expect(line).toContain('text-shadow: 0 0 calc(var(--d) * 1.4px) var(--text);');
    expect(line).not.toContain('filter');
    expect(block(nowPlayingCss, '.lyrics li button')).toContain('text-shadow: inherit;');

    for (const sharp of [".lyrics.timed li[aria-current='true']", '.lyrics.timed.browsing li']) {
      expect(block(nowPlayingCss, sharp)).toContain('color: inherit;');
      expect(block(nowPlayingCss, sharp)).toContain('text-shadow: none;');
    }

    expect(nowPlayingCss.split('@media (prefers-reduced-motion: reduce) {\n  .lyrics.timed li {\n')[1]?.split('}')[0]).toContain('text-shadow: none;');
  });
});

describe('cursor', () => {
  it.each([
    ['button', baseCss, 'pointer'],
    ['button:disabled', baseCss, 'default'],
    ["input[type='range']", playerCss, 'pointer'],
    ["input[type='range']:disabled", playerCss, 'default'],
    ['.sort-by', playerCss, 'pointer'],
    ['.settings .check', playerCss, 'pointer'],
    ['.settings .check input', playerCss, 'pointer'],
    ['.filter::-webkit-search-cancel-button', playerCss, 'pointer'],
  ])('shows the %s with the right cursor', (selector, css, cursor) => {
    expect(block(css, selector)).toContain(`cursor: ${cursor};`);
  });
});

describe('feedback styles', () => {
  it('shows the repeat-one badge as a solid accent pill in every state', () => {
    expect(block(playerCss, '.mode .one')).toContain('background: var(--accent);');
    expect(block(playerCss, '.mode .one')).toContain('color: var(--on-accent);');
    expect(playerCss).not.toMatch(/\.one \{[^}]*background: (?!var\(--accent\))/);
  });

  it('fades in the no-match message of a filtered grid each time it appears', () => {
    expect(block(playerCss, '.grid-empty > .state')).toContain('animation: fade var(--medium) var(--ease);');
  });

  it('leaves room for the focus ring of the player bar artist and album links', () => {
    expect(block(responsiveCss, 'footer .now .a.links')).toContain('overflow: visible;');
  });

  it('shows the focus ring of untimed lyrics, which their fade mask would hide', () => {
    const ring = block(nowPlayingCss, 'body.keys .lyrics:not(.timed):focus-visible');

    expect(ring).toContain('outline-offset: -2px;');
    expect(ring).toContain('mask-image: none;');
  });

  it('waits before showing that playlists are loading in the add dialog', () => {
    expect(block(overlaysCss, '.dialog-list.loading .dialog-note')).toContain('animation: fade var(--medium) 0.4s backwards;');
  });

  it('keeps the Sign in with Plex button one width while its label changes', () => {
    expect(block(responsiveCss, '.signin > .btn')).toContain('min-width: 140px;');
  });

  it('pads the queue lists as deep as their bottom fade, so the last row reads clearly', () => {
    expect(block(nowPlayingCss, '.np-queue .tracks')).toContain('padding-bottom: 48px;');
    expect(block(nowPlayingCss, '.queue-panel .tracks')).toContain('padding-bottom: 32px;');
  });

  it('shows a keyboard-focused lyric line sharp and lifted, like browse mode', () => {
    const line = block(nowPlayingCss, "body.keys .lyrics.timed li:not([aria-current='true']):has(> button:focus-visible)");

    expect(line).toContain('opacity: 0.65;');
    expect(line).toContain('color: inherit;');
    expect(line).toContain('text-shadow: none;');
  });

  it('lifts a hovered lyric line so its hover background shows', () => {
    expect(block(nowPlayingCss, ".lyrics.timed li:not([aria-current='true']):has(> button:hover)")).toContain('opacity: 0.65;');
  });

  it('rings the toast Undo in the toast text colour, which contrasts in both themes', () => {
    expect(block(overlaysCss, '.notice .btn:focus-visible')).toContain('outline-color: var(--bg);');
  });

  it('gives the lyrics Retry link the soft underline that firms on hover', () => {
    expect(responsiveCss).toContain(
      '.byline .link,\n.lyrics-note .link {\n  text-decoration: underline;\n  text-decoration-color: color-mix(in srgb, currentColor 35%, transparent);',
    );

    expect(responsiveCss).toContain('.byline .link:hover,\n.lyrics-note .link:hover {\n  text-decoration-color: currentColor;');
  });

  it('settles the playing bars into three equal low bars on pause', () => {
    expect(block(libraryCss, '.eq i')).toContain('--rest: 0.3;');
    expect(libraryCss).not.toMatch(/\.eq i:nth-child\(\d\) \{[^}]*--rest/);
  });

  it('animates the playing bars by their transform, which costs less than a custom property recalculated on every frame', () => {
    expect(block(libraryCss, '.eq i')).toContain('animation: eq 0.9s ease-in-out infinite;');
    expect(block(libraryCss, '@keyframes eq')).toContain('transform: scaleY(calc(var(--rest) + 0.7 * var(--amp)));');
    expect(block(libraryCss, '@keyframes eq')).not.toMatch(/^\s*--/m);
  });

  it('holds the playing bars of the list that Now Playing covers', () => {
    expect(block(libraryCss, 'body.paused .eq i,\nbody.np-open main .eq i')).toContain('animation-play-state: paused;');
  });

  it('leaves the Now Playing cover as it is on hover and press, with no brightening or shrinking', () => {
    expect(nowPlayingCss + responsiveCss).not.toMatch(/\.np-cover:(hover|active)[^{]*\{[^}]*(scale|filter)/);
  });

  it('keeps the player bar on one stacked, composited layer, so closing Now Playing does not repaint it', () => {
    expect(block(`\n${playerCss}`, 'footer')).toContain('z-index: 11;');
    expect(block(`\n${playerCss}`, 'footer')).toContain('will-change: transform;');
    expect(nowPlayingCss).not.toContain('body.now-playing footer');
  });
});

describe('Boundary', () => {
  it('offers a reload and drops the cache after a render fails', () => {
    const reload = vi.fn();

    const Bad = () => {
      throw new Error('boom');
    };

    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('location', { reload });
    localStorage.setItem('cache:view:history', '{}');
    localStorage.setItem('cfg', '{}');
    ['queue', 'current', 'at'].forEach((k) => localStorage.setItem(k, '1'));
    render(createElement(Boundary, null, createElement(Bad)));
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
    expect(reload).toHaveBeenCalled();
    expect(localStorage.getItem('cache:view:history')).toBeNull();
    expect(localStorage.getItem('cfg')).toBe('{}');
    expect(['queue', 'current', 'at'].map((k) => localStorage.getItem(k))).toEqual([null, null, null]);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe('player sync', () => {
  it('checks the player every half second while playing and every two seconds while paused', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const store = createPlayerStore(() => null);
    const poll = vi.fn(async () => {});

    store.setState({ poll, status: { ...store.getState().status, paused: true } });
    const Sync = () => (usePlayerSync(), null);

    render(createElement(AppProvider, { store, children: createElement(Sync) }));
    act(() => void vi.advanceTimersByTime(4000));
    expect(poll).toHaveBeenCalledTimes(2);
    act(() => store.setState({ status: { ...store.getState().status, paused: false } }));
    act(() => void vi.advanceTimersByTime(1000));
    expect(poll).toHaveBeenCalledTimes(4);
  });
});
