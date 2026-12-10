import { invoke } from '@tauri-apps/api/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { serve, state, track } from '../../test/plex';
import { createPlayerStore } from '../player/player';
import { AppProvider } from '../app/provider';
import { QueryClientProvider } from '@tanstack/react-query';
import { createElement, useLayoutEffect, type ReactElement } from 'react';
import { createQueryClient } from '../app/library';
import { SharedContext, type Shared } from '../app/context';
import { AnchorContext, type Anchor } from '../app/scroll';
import Menu from './layout/Menu';
import Sidebar from './layout/Sidebar';
import CardGrid from './library/CardGrid';
import TrackList from './library/TrackList';
import Lyrics from './player/Lyrics';
import AudioInfo from './settings/AudioInfo';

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

describe('Menu', () => {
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
    view.rerender(ui('200'));
    expect(scrolled).not.toHaveBeenCalled();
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

describe('Lyrics', () => {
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
  it('registers its anchor as a card index and restores to it', async () => {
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
    expect(screen.getByRole('button', { name: 'Card 150' })).toBeTruthy();
    view.unmount();
    expect(slot.current).toBeNull();
    Reflect.deleteProperty(root, 'scrollTo');
    Reflect.deleteProperty(root, 'scrollHeight');
  });

  it('keeps the matching cards when filtered and says so when none match', () => {
    const card = (n: number) => ({ key: String(n), title: `Card ${n}`, sub: '', thumb: '' });
    const props = { items: [1, 2, 3, 12], card, noun: 'albums', onopen() {}, onplay() {} };
    const view = withShared(createElement(CardGrid<number>, { ...props, query: 'card 1' }));

    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    view.rerender(createElement(AppProvider, null, createElement(CardGrid<number>, { ...props, query: 'zzz' })));
    expect(screen.getByRole('status').textContent).toBe('No albums match “zzz”');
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
