import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Loaded } from '../api';

const loadArtists = vi.fn();
const loadPlaylists = vi.fn();

vi.mock('../api', async (orig) => ({ ...(await orig<typeof import('../api')>()), loadArtists, loadPlaylists }));

const { Nav } = await import('./nav');
const loaded = { title: 'x' } as Loaded;

function make() {
  const n = new Nav({ url: 'http://plex', token: 't' });
  n.mainEl = document.createElement('div');
  return n;
}

describe('Nav.open cache', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    localStorage.clear();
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

  it('keeps the cache across a restart', async () => {
    await make().open({ view: 'artists' });
    const n = make();
    await n.open({ view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(1);
    expect(n.result).toEqual(loaded);
  });

  it('stores only the card fields of artists', async () => {
    loadArtists.mockResolvedValue({ kind: 'artists', items: [{ ratingKey: '1', title: 'A', summary: 'long' }] });
    await make().open({ view: 'artists' });
    expect((JSON.parse(localStorage.getItem('cache:view:artists')!) as { x: { items: unknown } }).x.items).toEqual([{ ratingKey: '1', title: 'A' }]);
  });

  it('refetches artists cached in the future after a clock change', async () => {
    localStorage.setItem('cache:view:artists', JSON.stringify({ x: loaded, at: Date.now() + 3_600_000 }));
    await make().open({ view: 'artists' });
    expect(loadArtists).toHaveBeenCalledTimes(1);
  });

  it('keeps the stored cache under its budget', async () => {
    localStorage.setItem('cache:view:albums', JSON.stringify({ x: loaded, at: 1, pad: 'x'.repeat(1_199_000) }));
    loadArtists.mockResolvedValue({ kind: 'artists', items: [{ ratingKey: '1', title: 'A'.repeat(5_000) }] });
    const n = make();
    await n.open({ view: 'artists' });
    expect(localStorage.getItem('cache:view:artists')).toBeNull();
    expect(n.cache.has('view:artists')).toBe(true);
  });

  it('drops stored entries on delete and clear', async () => {
    const n = make();
    await n.open({ view: 'artists' });
    n.cache.delete('view:artists');
    expect(localStorage.getItem('cache:view:artists')).toBeNull();
    await n.open({ view: 'playlists' });
    n.cache.clear();
    expect(localStorage.getItem('cache:view:playlists')).toBeNull();
  });

  it('keeps an entry in memory when storage is full', async () => {
    localStorage.setItem('cache:view:artists', '{}');
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const n = make();
    await n.open({ view: 'artists' });
    full.mockRestore();
    expect(n.cache.get('view:artists')?.x).toEqual(loaded);
    expect(localStorage.getItem('cache:view:artists')).toBeNull();
  });
});
