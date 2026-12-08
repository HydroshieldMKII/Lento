import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Loaded } from '../api';

const loadArtists = vi.fn();
const loadPlaylists = vi.fn();

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), loadArtists, loadPlaylists }));

const { Nav } = await import('./nav.svelte');
const loaded = { title: 'x' } as Loaded;

function make() {
  const n = new Nav({ url: 'http://plex', token: 't' });
  n.mainEl = document.createElement('div');
  return n;
}

describe('Nav.open cache', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    loadArtists.mockReset().mockResolvedValue(loaded);
    loadPlaylists.mockReset().mockResolvedValue(loaded);
  });
  afterEach(() => vi.useRealTimers());

  it('skips refetching artists under 60 s and refetches after', async () => {
    const n = make();
    await n.open({ view: 'artists' });
    await n.open({ view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    await n.open({ view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(2);
  });

  it('still refetches on an explicit refresh', async () => {
    const n = make();
    await n.open({ view: 'artists' });
    await n.refresh();
    expect(loadArtists).toHaveBeenCalledTimes(2);
  });

  it('refetches artists after the cache is cleared', async () => {
    const n = make();
    await n.open({ view: 'artists' });
    n.cache.clear();
    await n.open({ view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(2);
  });

  it('always refetches a cached playlists view', async () => {
    const n = make();
    await n.open({ view: 'playlists' });
    await n.open({ view: 'playlists' });
    expect(loadPlaylists).toHaveBeenCalledTimes(2);
  });
});
