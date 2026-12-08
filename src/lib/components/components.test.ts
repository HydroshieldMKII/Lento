import { invoke } from '@tauri-apps/api/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serve, state, track } from '../../test/plex';
import { player } from '../player/player';
import { createElement, type ReactElement } from 'react';
import { SharedContext, type Shared } from '../app/context';
import Menu from './layout/Menu';
import Sidebar from './layout/Sidebar';
import CardGrid from './library/CardGrid';
import TrackList from './library/TrackList';
import Lyrics from './player/Lyrics';
import AudioInfo from './settings/AudioInfo';

const cfg = { url: 'http://plex', token: 't' };
const shared: Shared = { menuOpen: false, served: null, cfg };
const withShared = (el: ReactElement, value = shared) => render(createElement(SharedContext, { value }, el));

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
    fireEvent.click(opener);
    fireEvent.pointerUp(window);
    await new Promise((r) => setTimeout(r));
    fireEvent.pointerDown(document.body);
    fireEvent.pointerDown(one);
    expect(onclose).toHaveBeenCalledTimes(5);
  });
});

describe('Sidebar', () => {
  it('marks the current page and navigates', async () => {
    const onnav = vi.fn();
    const onsettings = vi.fn();
    render(createElement(Sidebar, { root: 'albums', settings: false, inert: false, onnav, onsettings }));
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

  it('moves focus to the list when the focused row leaves the rendered window', async () => {
    const tracks = Array.from({ length: 500 }, (_, i) => track(String(i)));
    withShared(createElement(TrackList, { tracks, currentKey: null, currentIndex: null, onplay: () => {} }));
    const list = screen.getByRole('list');
    list.style.overflowY = 'auto';
    const first = screen.getAllByRole('listitem')[0]!.querySelector('button')!;
    first.focus();
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: -20_000 } as DOMRect);
    fireEvent.scroll(document.documentElement);
    fireEvent.scroll(window);
    expect(document.activeElement === list || document.activeElement === first).toBe(true);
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
});

describe('AudioInfo', () => {
  it('compares the hardware rate with the file', async () => {
    player.status = { ...player.status, rate: 96000 };
    vi.mocked(invoke).mockResolvedValue({
      output: { host: 'ALSA', device: 'default', rate: 96000, channels: 2 },
      hardware: [
        { name: 'USB · DAC', rate: 96000, format: 'S24_3LE', channels: 2 },
        { name: 'HDMI', rate: 48000, format: 'S16_LE', channels: 2 },
      ],
      rate_matching: ['PULSE_PROP=node.force-rate=0'],
    });
    render(createElement(AudioInfo));
    await screen.findByText(/USB · DAC: 96 kHz · S24_3LE · 2 ch · matches the file/);
    expect(screen.getByText(/HDMI: 48 kHz · S16_LE · 2 ch · differs from the file/)).toBeTruthy();
    expect(screen.getByText('96 kHz · 2 ch · 32-bit float · ALSA · default')).toBeTruthy();
    expect(screen.getByText('PULSE_PROP=node.force-rate=0')).toBeTruthy();
    player.status = { ...player.status, rate: 0 };
    vi.mocked(invoke).mockResolvedValue({ output: null, hardware: [], rate_matching: [] });
    await waitFor(() => expect(screen.getByText('No running device reported')).toBeTruthy(), { timeout: 2000 });
    expect(screen.getByText('Not set')).toBeTruthy();
  });

  it('lists two running substreams of one device', async () => {
    const sub = { name: 'USB · DAC', rate: 44100, format: 'S16_LE', channels: 2 };
    vi.mocked(invoke).mockResolvedValue({ output: null, hardware: [sub, sub], rate_matching: [] });
    render(createElement(AudioInfo));
    await waitFor(() => expect(screen.getAllByText(/USB · DAC: 44.1 kHz/)).toHaveLength(2));
  });
});

describe('CardGrid', () => {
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
