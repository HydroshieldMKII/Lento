import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { serve, track } from '../../../test/plex';
import { createQueryClient } from '../../app/library';
import { AppProvider } from '../../app/provider';
import { SharedContext } from '../../app/context';
import NowPlaying from './NowPlaying';

const cfg = { url: 'http://plex', token: 't' };
const shared = { served: cfg, cfg };
const images: { onload: (() => void) | null }[] = [];
const ink = new Map<HTMLCanvasElement, boolean>();

beforeEach(() => {
  serve();
  images.length = 0;
  ink.clear();

  vi.stubGlobal(
    'Image',
    class {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        images.push(this);
      }
    },
  );

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    return { drawImage: () => ink.set(this, true), clearRect: () => ink.set(this, false) } as unknown as CanvasRenderingContext2D;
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
  it('is cleared when the next track has no cover, even if resizing does not clear the bitmap', () => {
    const { container, rerender } = render(ui(track('1')));
    const backdrop = container.querySelector<HTMLCanvasElement>('.np-bg canvas')!;

    images[0]!.onload?.();
    expect(ink.get(backdrop)).toBe(true);
    rerender(ui(track('2', { parentThumb: undefined })));
    expect(ink.get(backdrop)).toBe(false);
  });

  it('ignores a cover that finishes loading after the track changed', () => {
    const { container, rerender } = render(ui(track('1')));
    const backdrop = container.querySelector<HTMLCanvasElement>('.np-bg canvas')!;

    rerender(ui(track('2', { parentThumb: undefined })));
    images[0]!.onload?.();
    expect(ink.get(backdrop)).not.toBe(true);
  });
});
