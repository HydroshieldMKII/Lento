import { invoke } from '@tauri-apps/api/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serve, state, track } from '../../test/plex';
import { player } from '../player/player.svelte';
import Menu from './layout/Menu.svelte';
import Sidebar from './layout/Sidebar.svelte';
import CardGrid from './library/CardGrid.svelte';
import TrackList from './library/TrackList.svelte';
import Lyrics from './player/Lyrics.svelte';
import AudioInfo from './settings/AudioInfo.svelte';

const context = new Map<string, unknown>([
  ['menuOpen', () => false],
  ['served', () => null],
  ['cfg', () => ({ url: 'http://plex', token: 't' })],
]);

beforeEach(() => serve());

describe('Menu', () => {
  it('moves with the arrow keys, wraps, and closes on Escape, Tab or a click outside', async () => {
    const run = vi.fn();
    const onclose = vi.fn();
    render(Menu, {
      props: {
        x: 10,
        y: 10,
        items: [
          { label: 'One', run },
          { label: 'Two', run },
          { label: 'Three', run, danger: true },
        ],
        onclose,
      },
    });
    const [one, two, three] = screen.getAllByRole('menuitem') as [HTMLElement, HTMLElement, HTMLElement];
    expect(document.activeElement).toBe(one);
    await fireEvent.keyDown(one, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(two);
    await fireEvent.keyDown(two, { key: 'ArrowUp' });
    await fireEvent.keyDown(one, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(three);
    screen.getByRole('menu').focus();
    await fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowUp' });
    expect(document.activeElement).toBe(three);
    screen.getByRole('menu').focus();
    await fireEvent.keyDown(screen.getByRole('menu'), { key: 'ArrowDown' });
    expect(document.activeElement).toBe(one);
    await fireEvent.keyDown(one, { key: 'x' });
    await fireEvent.keyDown(one, { key: 'Escape' });
    await fireEvent.keyDown(one, { key: 'Tab' });
    expect(onclose).toHaveBeenCalledTimes(2);
    await fireEvent.click(three);
    expect(run).toHaveBeenCalledOnce();
    const opener = document.createElement('button');
    opener.setAttribute('aria-expanded', 'true');
    document.body.append(opener);
    await fireEvent.pointerDown(opener);
    await fireEvent.click(opener);
    await fireEvent.pointerUp(window);
    await new Promise((r) => setTimeout(r));
    await fireEvent.pointerDown(document.body);
    await fireEvent.pointerDown(one);
    expect(onclose).toHaveBeenCalledTimes(5);
  });
});

describe('Sidebar', () => {
  it('marks the current page and navigates', async () => {
    const onnav = vi.fn();
    const onsettings = vi.fn();
    render(Sidebar, { props: { root: 'albums', settings: false, inert: false, onnav, onsettings } });
    expect(screen.getByRole('button', { name: 'Albums' }).getAttribute('aria-current')).toBe('page');
    await fireEvent.click(screen.getByRole('button', { name: 'History' }));
    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(onnav).toHaveBeenCalledWith('history');
    expect(onsettings).toHaveBeenCalledOnce();
  });
});

describe('TrackList', () => {
  it('renders only the rows near the viewport of a very large list', () => {
    const tracks = Array.from({ length: 10_000 }, (_, i) => track(String(i)));
    render(TrackList, { props: { tracks, currentKey: '3', currentIndex: null, onplay: () => {}, follow: true }, context });
    const rows = screen.getAllByRole('listitem');
    expect(rows.length).toBeLessThanOrEqual(64);
    expect(rows[0]!.getAttribute('aria-setsize')).toBe('10000');
    expect(rows[3]!.getAttribute('aria-current')).toBe('true');
  });

  it('moves focus to the list when the focused row leaves the rendered window', async () => {
    const tracks = Array.from({ length: 500 }, (_, i) => track(String(i)));
    render(TrackList, { props: { tracks, currentKey: null, currentIndex: null, onplay: () => {} }, context });
    const list = screen.getByRole('list');
    list.style.overflowY = 'auto';
    const first = screen.getAllByRole('listitem')[0]!.querySelector('button')!;
    first.focus();
    vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({ top: -20_000 } as DOMRect);
    await fireEvent.scroll(document.documentElement);
    await fireEvent.scroll(window);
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
    render(Lyrics, { props: { track: t, position: 0, onseek: () => {} }, context });
    await screen.findByText('plain words');
    serve();
    state.fail = /metadata\/9/;
    render(Lyrics, { props: { track: track('9'), position: 0, onseek: () => {} }, context });
    await screen.findByText(/Could not load lyrics/);
    vi.mocked(invoke).mockResolvedValue({ MediaContainer: { Metadata: [track('9', { Media: [] })] } });
    await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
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
    render(AudioInfo);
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
    render(AudioInfo);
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
      const { container } = render(CardGrid<number>, {
        props: { items: [1], card: () => ({ key: 'a', title: 'A', sub: '', thumb: '/a/1' }), noun: 'albums', onopen() {}, onplay() {} },
        context: new Map([...context, ['served', () => ({ url: 'http://plex', token: 't' })]]),
      });
      await waitFor(() => expect(decodeURIComponent(container.querySelector('img')?.src ?? '')).toContain(`width=${width}&`));
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: before, configurable: true });
    }
  });
});
