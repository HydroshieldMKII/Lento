import { QueryClientProvider } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serve, track } from '../../../test/plex';
import { start } from '../../../test/app';
import { SharedContext } from '../../app/context';
import { createQueryClient } from '../../app/library';
import { AppProvider } from '../../app/provider';
import { useLevels } from '../../hooks/useLevels';
import { readPref } from '../../prefs';
import { palette } from '../../pulse';
import { createPlayerStore } from '../../player/player';
import type { Track } from '../../api';
import NowPlaying from './NowPlaying';

const modes = vi.hoisted(() => [] as string[]);
const cleared = vi.hoisted(() => ({ n: 0 }));

vi.mock('../../pulse', async (orig) => {
  const real = await orig<typeof import('../../pulse')>();

  return {
    ...real,
    createPulse: (...args: Parameters<typeof real.createPulse>) => {
      modes.push(`${args[3] ?? 'glow'}/${args[4] ?? 'high'}`);
      const fx = real.createPulse(...args);

      return {
        ...fx,
        clearArt: () => {
          cleared.n++;
          fx.clearArt();
        },
      };
    },
  };
});

const cfg = { url: 'http://plex', token: 't' };

const ui = (t: Track = track('1'), store?: ReturnType<typeof createPlayerStore>) =>
  createElement(
    QueryClientProvider,
    { client: createQueryClient() },
    createElement(
      AppProvider,
      { store, children: null },
      createElement(
        SharedContext,
        { value: { served: cfg, cfg } },
        createElement(NowPlaying, {
          track: t,
          queue: [t],
          current: 0,
          onjump() {},
          onclose() {},
          onmenu() {},
          onmove() {},
          position: 0,
          onseek() {},
          format: '',
        }),
      ),
    ),
  );

beforeEach(() => {
  serve();
  localStorage.clear();
  modes.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
});

describe('beat visual', () => {
  it('swaps the cover for the visual and back, and remembers the choice', async () => {
    const { container } = render(ui());
    const cover = screen.getByRole('button', { name: 'Beat visual' });

    expect(cover.getAttribute('aria-pressed')).toBe('false');
    expect(container.querySelector('canvas.pulse')).toBeNull();
    fireEvent.click(cover);
    expect(cover.getAttribute('aria-pressed')).toBe('true');
    expect(cover.title).toBe('Show album cover');
    expect(container.querySelector('canvas.pulse')).not.toBeNull();
    expect(readPref('np-visual')).toBe(true);
    fireEvent.click(cover);
    expect(readPref('np-visual')).toBe(false);
    await waitFor(() => expect(container.querySelector('canvas.pulse')).toBeNull());
  });

  it('opens straight into the saved visual, style and detail', () => {
    localStorage.setItem('np-visual', '1');
    localStorage.setItem('np-style', 'disc');
    localStorage.setItem('np-detail', 'low');
    const { container } = render(ui());

    expect(container.querySelector('canvas.pulse')).not.toBeNull();
    expect(modes).toEqual(['disc/low']);
  });

  it('stops asking for levels while the window is hidden', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);

    localStorage.setItem('np-visual', '1');
    render(ui());
    await act(() => new Promise(requestAnimationFrame));
    await act(() => new Promise(requestAnimationFrame));
    expect(vi.mocked(invoke).mock.calls.some(([c]) => c === 'levels')).toBe(false);
    hidden.mockRestore();
  });

  it('still shows the cover when it cannot be loaded for pixel reading', async () => {
    const plain: string[] = [];

    vi.stubGlobal(
      'Image',
      class {
        crossOrigin: string | null = null;
        src = '';
        decode = () => {
          if (this.crossOrigin) return Promise.reject(new Error('blocked'));
          plain.push(this.src);

          return new Promise(() => {});
        };
      },
    );

    localStorage.setItem('np-visual', '1');
    render(ui());
    await waitFor(() => expect(plain).toHaveLength(1));
    vi.unstubAllGlobals();
  });

  it('drops the last cover when the next track has none', () => {
    localStorage.setItem('np-visual', '1');
    const view = render(ui());

    const bare: Track = track('2');

    delete bare.parentThumb;
    cleared.n = 0;
    view.rerender(ui(bare));
    expect(cleared.n).toBe(1);
  });

  it('falls back to Glow and high detail for unknown saved values', () => {
    localStorage.setItem('np-style', 'lasers');
    localStorage.setItem('np-detail', 'ultra');
    expect(readPref('np-style')).toBe('glow');
    expect(readPref('np-detail')).toBe('high');
  });

  it('lets Settings choose the style', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const select = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Now playing visual' });

    expect([...select.options].map((o) => o.text)).toEqual(['Glow', 'Halo', 'Dots', 'Disc', 'VHS']);
    fireEvent.change(select, { target: { value: 'vhs' } });
    expect(readPref('np-style')).toBe('vhs');
  });

  it('lets Settings choose the detail and previews the choice', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const detail = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Visual detail' });
    const preview = () => document.querySelector('.visual-preview canvas.pulse');
    const first = preview();

    expect([...detail.options].map((o) => o.text)).toEqual(['Low', 'Medium', 'High']);
    expect(detail.value).toBe('high');
    expect(first).not.toBeNull();
    fireEvent.change(detail, { target: { value: 'low' } });
    expect(readPref('np-detail')).toBe('low');
    expect(preview()).not.toBe(first);
    expect(modes.at(-1)).toBe('glow/low');
    fireEvent.change(screen.getByRole('combobox', { name: 'Now playing visual' }), { target: { value: 'halo' } });
    expect(modes.at(-1)).toBe('halo/low');
  });

  it('uses fallback colours when the cover cannot be read', () => {
    expect(palette(document.createElement('canvas'))).toEqual([275, 180]);
  });
});

describe('beat visual while paused', () => {
  const asks = () => vi.mocked(invoke).mock.calls.filter(([c]) => c === 'levels').length;
  const frame = () => act(() => new Promise(requestAnimationFrame));

  const withPlayer = (paused: boolean) => {
    const t = track('1');
    const store = createPlayerStore(() => cfg);

    store.setState({ source: [t], order: [0], current: 0, status: { ...store.getState().status, paused } });

    return { store, t };
  };

  const open = (store: ReturnType<typeof createPlayerStore>, t: Track) => ui(t, store);

  it('asks for levels while playing and stops about 600 ms after a pause', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    localStorage.setItem('np-visual', '1');
    vi.mocked(invoke).mockClear();
    const { store, t } = withPlayer(false);

    render(open(store, t));
    await frame();
    await frame();
    expect(asks()).toBeGreaterThan(0);
    act(() => store.setState({ status: { ...store.getState().status, paused: true } }));
    await act(async () => vi.advanceTimersByTime(500));
    await frame();
    const mid = asks();

    await frame();
    expect(asks()).toBeGreaterThan(mid);
    await act(async () => vi.advanceTimersByTime(200));
    await frame();
    const done = asks();

    await frame();
    await frame();
    expect(asks()).toBe(done);
    vi.useRealTimers();
  });

  it('never asks for levels while paused from the start', async () => {
    localStorage.setItem('np-visual', '1');
    vi.mocked(invoke).mockClear();
    const { store, t } = withPlayer(true);

    render(open(store, t));
    await frame();
    await frame();
    expect(asks()).toBe(0);
  });
});

describe('useLevels', () => {
  it('asks no faster than the detail frame cap', async () => {
    const asked = vi.mocked(invoke).mockImplementation(async () => ({ bass: 0, mid: 0, high: 0, bands: [] }));
    const queue: FrameRequestCallback[] = [];

    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => queue.push(f));
    asked.mockClear();
    const view = renderHook(() => useLevels(true, 'low'));

    for (let i = 1; i <= 6; i++) {
      const f = queue.splice(0);

      await act(async () => f.forEach((cb) => cb(i * 16)));
    }

    expect(asked.mock.calls.filter(([c]) => c === 'levels')).toHaveLength(3);
    view.unmount();
    vi.restoreAllMocks();
  });

  it('ignores a levels reply with no data instead of failing', async () => {
    const handled: Promise<unknown>[] = [];

    vi.mocked(invoke).mockImplementation(() => {
      const reply = Promise.resolve(null);

      return { then: (...on: Parameters<typeof reply.then>) => (handled.push(reply.then(...on)), handled.at(-1)) } as Promise<unknown>;
    });

    const view = renderHook(() => useLevels(true));

    await act(() => new Promise(requestAnimationFrame));
    expect(handled.length).toBeGreaterThan(0);
    await expect(Promise.all(handled)).resolves.toBeDefined();
    expect(view.result.current().bass).toBe(0);
    view.unmount();
  });

  it('asks Rust for levels only while active, one request at a time', async () => {
    let answer: (v: unknown) => void = () => {};

    const asked = vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === 'levels' ? new Promise((done) => (answer = done)) : null));
    const frame = () => act(() => new Promise(requestAnimationFrame));
    const view = renderHook(({ on }) => useLevels(on), { initialProps: { on: false } });

    await frame();
    expect(asked).not.toHaveBeenCalledWith('levels');
    view.rerender({ on: true });
    await frame();
    await frame();
    await frame();
    expect(asked.mock.calls.filter(([c]) => c === 'levels')).toHaveLength(1);
    expect(view.result.current().bass).toBe(0);
    await act(async () => answer({ bass: 0.7, mid: 0.2, high: 0.1, bands: [0.5] }));
    expect(view.result.current().bass).toBe(0.7);
    await frame();
    expect(asked.mock.calls.filter(([c]) => c === 'levels')).toHaveLength(2);
    view.rerender({ on: false });
    const calls = asked.mock.calls.length;

    await frame();
    await frame();
    expect(asked.mock.calls.length).toBe(calls);
    expect(view.result.current().bass).toBe(0);
  });
});
