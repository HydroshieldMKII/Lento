import { QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serve, track } from '../../../test/plex';
import { createQueryClient } from '../../app/library';
import { AppProvider } from '../../app/provider';
import { SharedContext } from '../../app/context';
import NowPlaying, { blur } from './NowPlaying';

const flags = vi.hoisted(() => ({ still: false }));

vi.mock('../../ui', async (orig) => ({ ...(await orig<typeof import('../../ui')>()), reduced: () => flags.still }));

const cfg = { url: 'http://plex', token: 't' };
const shared = { served: cfg, cfg };
const images: { decoded: () => void }[] = [];
const ink = new Map<HTMLCanvasElement, boolean>();
const softened: HTMLCanvasElement[] = [];

const pixels = (c: HTMLCanvasElement) => ({
  getImageData: () => ({ data: new Uint8ClampedArray(c.width * c.height * 4) }),
  putImageData: () => softened.push(c),
});

beforeEach(() => {
  flags.still = false;
  serve();
  images.length = 0;
  ink.clear();
  softened.length = 0;

  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 104;
      decoded = () => {};
      decode = () => new Promise<void>((done) => (this.decoded = done));
      constructor() {
        images.push(this);
      }
    },
  );

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { ...pixels(this), drawImage: () => ink.set(this, true), clearRect: () => ink.set(this, false) } as unknown as CanvasRenderingContext2D;
  } as never);
});

const props = (t: ReturnType<typeof track>) => ({
  track: t,
  queue: [t],
  current: 0,
  onjump: () => {},
  onclose: () => {},
  onmenu: () => {},
  position: 0,
  onseek: () => {},
  format: '',
});

const ui = (t: ReturnType<typeof track>) =>
  createElement(
    QueryClientProvider,
    { client: createQueryClient() },
    createElement(AppProvider, null, createElement(SharedContext, { value: shared }, createElement(NowPlaying, props(t) as never))),
  );

describe('NowPlaying backdrop', () => {
  it('blurs the shrunken cover before stretching it over the screen', async () => {
    render(ui(track('1')));
    await act(async () => images[0]!.decoded());
    expect(softened.map((c) => c.width)).toEqual([160]);
  });

  it('spreads a bright spot into a smooth falloff without changing a flat colour', () => {
    const n = 40;
    const spot = new Uint8ClampedArray(n * n * 4).fill(255, (20 * n + 18) * 4, (20 * n + 23) * 4);
    const flat = new Uint8ClampedArray(n * n * 4).fill(90);

    blur(spot, n, 4);
    blur(flat, n, 4);
    const row = Array.from({ length: 16 }, (_, i) => spot[(20 * n + 20 + i) * 4]!);

    expect(row[0]).toBeLessThan(255);
    expect(row.every((v, i) => i === 0 || v <= row[i - 1]!)).toBe(true);
    expect(row[8]).toBeGreaterThan(0);
    expect(new Set(flat)).toEqual(new Set([90]));
  });

  it('is drawn once the cover is decoded, and cleared when the next track has no cover', async () => {
    const { container, rerender } = render(ui(track('1')));
    const backdrop = container.querySelector<HTMLCanvasElement>('.np-bg canvas')!;

    expect(ink.get(backdrop)).toBe(false);
    await act(async () => images[0]!.decoded());
    expect(ink.get(backdrop)).toBe(true);
    rerender(ui(track('2', { parentThumb: undefined })));
    expect(ink.get(backdrop)).toBe(false);
  });

  it('ignores a cover that finishes decoding after the track changed', async () => {
    const { container, rerender } = render(ui(track('1')));
    const backdrop = container.querySelector<HTMLCanvasElement>('.np-bg canvas')!;

    rerender(ui(track('2', { parentThumb: undefined })));
    await act(async () => images[0]!.decoded());
    expect(ink.get(backdrop)).not.toBe(true);
  });

  it('keeps the previous cover until the next one is decoded', async () => {
    const { container, rerender } = render(ui(track('1')));
    const backdrop = container.querySelector<HTMLCanvasElement>('.np-bg canvas')!;

    await act(async () => images[0]!.decoded());
    rerender(ui(track('2', { parentThumb: '/other' })));
    expect(ink.get(backdrop)).toBe(true);
    await act(async () => images[1]!.decoded());
    expect(ink.get(backdrop)).toBe(true);
  });

  it('repaints once per frame on a burst of resizes, without resizing the canvas', async () => {
    const clears = vi.fn();

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return { ...pixels(this), drawImage: () => {}, clearRect: clears } as unknown as CanvasRenderingContext2D;
    } as never);

    render(ui(track('1')));
    await act(async () => images[0]!.decoded());
    const frames: FrameRequestCallback[] = [];

    vi.stubGlobal('requestAnimationFrame', (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const width = vi.spyOn(HTMLCanvasElement.prototype, 'width', 'set');

    clears.mockClear();
    for (let i = 0; i < 5; i++) window.dispatchEvent(new Event('resize'));
    expect(frames).toHaveLength(1);
    frames[0]!(0);
    expect(clears).toHaveBeenCalledTimes(1);
    expect(width).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  describe('cross-fade', () => {
    const fades = (spy: { mock: { contexts: unknown[]; calls: unknown[][] } }, container: HTMLElement) =>
      spy.mock.calls.filter((_, i) => spy.mock.contexts[i] === container.querySelector('.np-over'));

    const change = async (first: ReturnType<typeof track>, next: ReturnType<typeof track>) => {
      const spy = vi.spyOn(Element.prototype, 'animate');
      const view = render(ui(first));

      await act(async () => images[0]!.decoded());
      view.rerender(ui(next));
      await act(async () => images[1]?.decoded());

      return { spy, container: view.container };
    };

    it('fades the old cover out over the new one', async () => {
      const { spy, container } = await change(track('1'), track('2', { parentThumb: '/other' }));
      const calls = fades(spy, container);

      expect(calls).toHaveLength(1);
      expect(calls[0]![1]).toMatchObject({ duration: 300 });
    });

    it('starts a second fade from the blend still on screen', async () => {
      const draws: { on: HTMLCanvasElement; from: unknown }[] = [];
      const cancel = vi.fn();

      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
        return { ...pixels(this), drawImage: (from: unknown) => draws.push({ on: this, from }), clearRect: () => {} } as unknown as CanvasRenderingContext2D;
      } as never);

      vi.spyOn(Element.prototype, 'animate').mockReturnValue({ playState: 'running', cancel } as unknown as Animation);

      const view = render(ui(track('1')));
      const backdrop = view.container.querySelector<HTMLCanvasElement>('.np-bg canvas')!;
      const over = view.container.querySelector<HTMLCanvasElement>('.np-over')!;

      await act(async () => images[0]!.decoded());
      view.rerender(ui(track('2', { parentThumb: '/b' })));
      await act(async () => images[1]!.decoded());
      draws.length = 0;
      view.rerender(ui(track('3', { parentThumb: '/c' })));
      await act(async () => images[2]!.decoded());

      const blend = draws.findIndex((d) => d.on === backdrop && d.from === over);
      const copy = draws.findIndex((d) => d.on === over);

      expect(blend).toBeGreaterThanOrEqual(0);
      expect(blend).toBeLessThan(copy);
      expect(cancel).toHaveBeenCalledTimes(1);
    });

    it('does not fade on first open', async () => {
      const spy = vi.spyOn(Element.prototype, 'animate');
      const { container } = render(ui(track('1')));

      await act(async () => images[0]!.decoded());
      expect(fades(spy, container)).toHaveLength(0);
    });

    it('does not fade when the next track has no cover', async () => {
      const { spy, container } = await change(track('1'), track('2', { parentThumb: undefined }));

      expect(fades(spy, container)).toHaveLength(0);
    });

    it('does not fade when the backdrop has no size', async () => {
      vi.stubGlobal('innerWidth', 0);
      const { spy, container } = await change(track('1'), track('2', { parentThumb: '/other' }));

      vi.unstubAllGlobals();
      expect(fades(spy, container)).toHaveLength(0);
    });

    it('still crossfades under reduced motion, since only opacity changes', async () => {
      flags.still = true;
      const { spy, container } = await change(track('1'), track('2', { parentThumb: '/other' }));

      expect(fades(spy, container)).toHaveLength(1);
    });
  });
});
