import { act, fireEvent, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SharedContext } from '../../app/context';
import Art from './Art';

const cfg = { url: 'http://plex', token: 't' };
const shown = (path?: string) => createElement(SharedContext, { value: { cfg, served: cfg } }, createElement(Art, { path, px: 640, fade: 300 }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Art cross-fade', () => {
  it('keeps both layers until the fade ends on a normal switch', () => {
    const { container, rerender } = render(shown('/a'));

    rerender(shown('/b'));
    expect(container.querySelectorAll('img')).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(599));
    expect(container.querySelectorAll('img')).toHaveLength(2);
    act(() => void vi.advanceTimersByTime(1));
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });

  it('fades the old layer out and removes it after fade ms when there is no cover', () => {
    const { container, rerender } = render(shown('/a'));
    const before = container.querySelector('img')!;

    fireEvent.load(before);
    rerender(shown(undefined));
    const img = container.querySelector('img');

    expect(img).toBe(before);
    expect(img?.className).toContain('out');
    expect(img?.classList.contains('shown')).toBe(false);
    act(() => void vi.advanceTimersByTime(299));
    expect(container.querySelectorAll('img')).toHaveLength(1);
    act(() => void vi.advanceTimersByTime(1));
    expect(container.querySelectorAll('img')).toHaveLength(0);
  });

  it('fades the old layer out at once when the new cover fails to load', () => {
    const { container, rerender } = render(shown('/a'));

    rerender(shown('/b'));
    const [old, incoming] = container.querySelectorAll('img');

    fireEvent.error(incoming!);
    expect(container.querySelectorAll('img')).toHaveLength(1);
    expect(old?.className).toContain('out');
  });
});

describe('Art retry', () => {
  it('retries a cover that failed before once it is asked for again', () => {
    const { container, rerender } = render(shown('/a'));

    fireEvent.error(container.querySelector('img')!);
    rerender(shown('/b'));
    rerender(shown('/a'));
    act(() => void vi.advanceTimersByTime(600));
    expect(container.querySelectorAll('img')).toHaveLength(1);
  });
});

describe('Art first paint', () => {
  it('shows an image that is already decoded without a fade', () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true);
    const { container } = render(shown('/a'));

    expect(container.querySelector('img')?.classList.contains('shown')).toBe(true);
    vi.restoreAllMocks();
  });

  it('keeps the fade for an image that is still loading', () => {
    const { container } = render(shown('/a'));

    expect(container.querySelector('img')?.classList.contains('shown')).toBe(false);
  });
});
