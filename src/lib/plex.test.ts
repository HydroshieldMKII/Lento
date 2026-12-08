import { describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
import { addToPlaylist, albumLine, hubsOf, popular, routeKey, fold, forgetServer, loadHistory, loadLyrics, musicSections, lyricStream, mapHistory, parseLyrics, minutes, playOrder, playable, plural, reorder, sortCards, sortTracks, total, type Track } from './plex';

const t = (ratingKey: string, duration?: number, key?: string): Track => ({ ratingKey, duration, Media: key ? [{ Part: [{ key }] }] : undefined });

describe('plex helpers', () => {
  it('minutes and fold', () => {
    expect(minutes(0)).toBe('0 min');
    expect(minutes(5_400_000)).toBe('1 h 30 min');
    expect(minutes(3_570_000)).toBe('1 h 0 min');
    expect(fold('Été')).toBe('ete');
    expect(fold('PLAY')).toBe('play');
  });
  it('sortCards', () => {
    const p = (ratingKey: string, more = {}) => ({ ratingKey, title: ratingKey, ...more });
    const keys = (l: { ratingKey: string }[]) => l.map((x) => x.ratingKey).join('');
    expect(keys(sortCards([p('a'), p('b'), p('c'), p('d')], 'recent', { c: 2, a: 1 }))).toBe('cabd');
    expect(keys(sortCards([p('a'), p('b', { lastViewedAt: 5 }), p('c')], 'recent', { c: 4000 }))).toBe('bca');
    expect(keys(sortCards([p('b'), p('É'), p('a'), p('z', { titleSort: 'A0' })], 'title'))).toBe('azbÉ');
    expect(keys(sortCards([p('a', { addedAt: 1 }), p('b'), p('c', { addedAt: 3 })], 'added'))).toBe('cab');
  });
  it('reorder: tracks queued by hand stay beside the playing one', () => {
    expect(reorder([1, 12, 0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], 0, 12, false)).toEqual({ order: [0, 1, 12, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], current: 1 });
    const on = reorder([0, 1, 12, 2, 3], 1, 12, true);
    expect([on.current, on.order[0], on.order[1]]).toEqual([0, 1, 12]);
    expect([...on.order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 12]);
    expect(reorder([12, 0, 1, 3], 2, 12, false)).toEqual({ order: [0, 12, 1, 3], current: 2 });
    expect(reorder([0, 1, 12, 2], 2, 12, false)).toEqual({ order: [0, 1, 12, 2], current: 2 });
    expect(reorder([12, 0, 13, 1], 1, 12, true).order.slice(0, 3)).toEqual([12, 0, 13]);
  });
  it('sortTracks', () => {
    const n = (ratingKey: string, title: string, duration: number): Track => ({ ratingKey, title, duration });
    const list = [n('1', 'b', 30), n('2', 'A', 10), n('3', 'a', 20), n('4', 'Track 10', 5), n('5', 'Track 9', 5)];
    const keys = (l: Track[]) => l.map((t) => t.ratingKey).join('');
    expect(sortTracks(list, null)).toBe(list);
    expect(keys(sortTracks(list, { key: 'title', desc: false }))).toBe('23154');
    expect(keys(sortTracks(list, { key: 'title', desc: true }))).toBe('45123');
    expect(keys(sortTracks(list, { key: 'duration', desc: false }))).toBe('45231');
    expect(keys(list)).toBe('12345');
  });
  it('plural', () => {
    expect(plural(1, 'track')).toBe('1 track');
    expect(plural(0, 'track')).toBe('0 tracks');
  });
  it('total', () => {
    expect(total([t('a', 59 * 60000 + 29000)])).toBe('59 min');
    expect(total([t('a', 30 * 60000), t('b', 30 * 60000)])).toBe('1 h 0 min');
    expect(total([])).toBe('0 min');
    expect(total([t('a'), t('b', 120000)])).toBe('2 min');
  });
  it('playable keeps order and drops tracks without a part key', () => {
    expect(playable([t('a', 1, '/p/a'), t('b'), t('c', 1, '/p/c')]).map((x) => x.ratingKey)).toEqual(['a', 'c']);
    expect(playable([t('x', 1, '@evil.test/x'), t('y', 1, '//evil.test/y')])).toEqual([]);
  });
  it('mapHistory drops non-tracks and unknown keys, keeps repeats', () => {
    const full = [t('1'), t('2')];
    const plays = [{ ratingKey: '2', type: 'track' }, { ratingKey: '9', type: 'movie' }, { ratingKey: '7', type: 'track' }, { ratingKey: '2', type: 'track' }, { ratingKey: '1', type: 'track' }];
    expect(mapHistory(plays, full).map((x) => x.ratingKey)).toEqual(['2', '2', '1']);
  });
  it('playOrder: list order, or start first and the rest shuffled', () => {
    expect(playOrder(4, 2, false)).toEqual([0, 1, 2, 3]);
    for (let n = 0; n < 30; n++) {
      const o = playOrder(8, 5, true);
      expect(o[0]).toBe(5);
      expect([...o].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    }
    expect(playOrder(1, 0, true)).toEqual([0]);
    expect(playOrder(0, 0, true)).toEqual([]);
  });
});

describe('artist and album helpers', () => {
  const c = (ratingKey: string, ratingCount?: number, viewCount?: number): Track => ({ ratingKey, ratingCount, viewCount });
  const keys = (l: { ratingKey: string }[]) => l.map((x) => x.ratingKey).join('');
  it('popular', () => {
    expect(keys(popular([c('a', 1), c('b', 5), c('c', 5, 2), c('d'), c('e', 1)]))).toBe('cbaed');
    expect(popular([c('a'), c('b')]).length).toBe(2);
    expect(popular(Array.from({ length: 15 }, (_, i) => c(String(i)))).length).toBe(10);
  });
  it('hubsOf', () => {
    const m = (n: number, p: string) => Array.from({ length: n }, (_, i) => ({ ratingKey: p + i }));
    const tr = (k: string, ok = true) => ({ ratingKey: k, Media: ok ? [{ Part: [{ key: '/p' }] }] : undefined });
    const r = hubsOf({ MediaContainer: { Hub: [
      { type: 'artist', Directory: m(5, 'a') }, { type: 'artist', Metadata: m(5, 'b') }, { type: 'show', Metadata: m(3, 'x') },
      { type: 'album', Metadata: m(9, 'c') }, { type: 'track', Metadata: [tr('t1'), tr('t2', false), ...Array.from({ length: 30 }, (_, i) => tr('u' + i))] },
    ] } });
    expect(r.artists.length).toBe(8);
    expect(r.artists[0].ratingKey).toBe('a0');
    expect(r.artists[5].ratingKey).toBe('b0');
    expect(r.albums.length).toBe(8);
    expect(r.tracks.length).toBe(20);
    expect(keys(r.tracks.slice(0, 2))).toBe('t1u0');
    expect(keys(hubsOf({ MediaContainer: { Hub: [{ type: 'album', Metadata: m(2, 'c') }, { type: 'album', Metadata: m(3, 'c') }] } }).albums)).toBe('c0c1c2');
    expect(hubsOf(null)).toEqual({ artists: [], albums: [], tracks: [] });
  });
  it('albumLine', () => {
    const a = { ratingKey: '1', title: 't', parentTitle: 'Ann', year: 1999 };
    expect(albumLine(a, true)).toBe('Ann · 1999');
    expect(albumLine({ ...a, parentTitle: undefined }, true)).toBe('1999');
    expect(albumLine({ ...a, year: undefined }, true)).toBe('Ann');
    expect(albumLine(a, false)).toBe('1999');
    expect(albumLine({ ratingKey: '1', title: 't' }, true)).toBe('');
  });
  it('routeKey', () => {
    expect(routeKey({ view: 'albums' })).toBe('view:albums');
    expect(routeKey({ search: 'a' })).toBe(routeKey({ search: 'b' }));
    expect(routeKey({ artist: '5', title: 'x' })).toBe('artist:5');
    expect(routeKey({ album: '6' })).toBe('album:6');
    expect(routeKey({ playlist: { ratingKey: '7', title: 'p' } })).toBe('playlist:7');
  });
});

describe('lyrics', () => {
  it('never sends the token off the server: a stream key that is not a server path is refused', async () => {
    const m = vi.mocked(invoke);
    m.mockReset();
    m.mockResolvedValueOnce({ MediaContainer: { Metadata: [{ Media: [{ Part: [{ key: '/p', Stream: [{ streamType: 4, key: '@evil.example/l' }] }] }] }] } });
    await expect(loadLyrics({ url: 'http://plex.lan:32400', token: 't' }, { ratingKey: '1' } as Track)).rejects.toThrow('not a server path');
    expect(m).toHaveBeenCalledTimes(1);
  });
  it('reads LRC: metadata, offset, multi-tag lines, fractions, gaps', () => {
    const l = parseLyrics('\uFEFF[ar:Someone]\n[offset:500]\n[00:12.3]b\n[00:05]a\n[01:00.12][00:30.123]chorus\n[00:40.00]\nnoise');
    expect(l?.timed).toBe(true);
    expect(l?.lines).toEqual([
      { at: 4.5, text: 'a' }, { at: 11.8, text: 'b' }, { at: 29.623, text: 'chorus' }, { at: 39.5, text: '' }, { at: 59.62, text: 'chorus' },
    ]);
    expect(parseLyrics('[offset:+500]\n[00:05]a')?.lines).toEqual([{ at: 4.5, text: 'a' }]);
  });
  it('reads plain text, keeping gaps and a [Verse 1] line', () => {
    expect(parseLyrics('  <html><body>x</body></html>')).toBeNull();
    expect(parseLyrics('[Verse 1]\none\n\ntwo\n\n')).toEqual({ timed: false, lines: [{ at: null, text: '[Verse 1]' }, { at: null, text: 'one' }, { at: null, text: '' }, { at: null, text: 'two' }] });
    expect(parseLyrics('')).toBeNull();
  });
  it('drops word timings and LRC header tags', () => {
    expect(parseLyrics('[00:01.00]<00:01.00>Hello <00:01.50>world')?.lines).toEqual([{ at: 1, text: 'Hello world' }]);
    expect(parseLyrics('[ar:Someone]\n[ti:Song]\nline one')).toEqual({ timed: false, lines: [{ at: null, text: 'line one' }] });
  });
  it('reads structured lines', () => {
    const body = { MediaContainer: { Lyrics: [{ Line: [{ Span: [{ startOffset: 1500, text: 'a ' }, { text: 'b' }] }, { Span: [{ text: 'c' }] }] }] } };
    expect(parseLyrics(body)).toEqual({ timed: true, lines: [{ at: 1.5, text: 'a b' }, { at: null, text: 'c' }] });
    expect(parseLyrics({ MediaContainer: {} })).toBeNull();
    expect(parseLyrics(null)).toBeNull();
  });
  const meta = (Stream: object[]): any => ({ MediaContainer: { Metadata: [{ ratingKey: '1', Media: [{ Part: [{ key: '/p', Stream }] }] }] } });
  it('finds the lyric stream, preferring a timed one', () => {
    expect(lyricStream(meta([{ streamType: 2, key: '/a' }, { streamType: 4, key: '/txt', codec: 'txt' }, { streamType: 4, key: '/lrc', timed: 1 }]))).toEqual({ key: '/lrc', timed: true });
    expect(lyricStream(meta([{ streamType: 4, key: '/txt', timed: '0' }]))).toEqual({ key: '/txt', timed: false });
    expect(lyricStream(meta([{ streamType: 2, key: '/a' }, { streamType: 4 }]))).toBeNull();
    expect(lyricStream(null)).toBeNull();
  });
  it('loadLyrics: none without a stream', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(meta([]));
    expect(await loadLyrics({ url: 'http://x', token: 't' }, t('1'))).toBeNull();
  });
});

describe('musicSections', () => {
  const dirs = { MediaContainer: { Directory: [{ type: 'artist', key: '1' }, { type: 'movie', key: '2' }] } };
  const cfg = { url: 'http://s1', token: 't' };
  it('forgetServer also forgets the server id used for playlist edits', async () => {
    const inv = vi.mocked(invoke);
    inv.mockReset();
    inv.mockImplementation(async (_c, a) => ((a as { url: string }).url === 'http://s1/' ? { MediaContainer: { machineIdentifier: 'm' } } : null));
    forgetServer();
    const p = { ratingKey: '1', title: 'p' };
    await addToPlaylist(cfg, p, [t('9')]);
    await addToPlaylist(cfg, p, [t('9')]);
    forgetServer();
    await addToPlaylist(cfg, p, [t('9')]);
    expect(inv.mock.calls.filter(([, a]) => (a as { url: string }).url === 'http://s1/')).toHaveLength(2);
  });
  it('asks once, retries after a failure, and resets for another server', async () => {
    const inv = vi.mocked(invoke);
    forgetServer();
    inv.mockClear();
    inv.mockResolvedValue(dirs);
    expect(await musicSections(cfg)).toEqual([{ type: 'artist', key: '1' }]);
    await musicSections(cfg);
    expect(inv).toHaveBeenCalledTimes(1);
    await musicSections({ ...cfg, url: 'http://s2' });
    expect(inv).toHaveBeenCalledTimes(2);
    forgetServer();
    inv.mockRejectedValueOnce('down');
    await expect(musicSections(cfg)).rejects.toBe('down');
    await Promise.resolve();
    await musicSections(cfg);
    expect(inv).toHaveBeenCalledTimes(4);
  });
});

describe('history', () => {
  it('asks each music section for its own plays, latest first', async () => {
    const inv = vi.mocked(invoke);
    forgetServer();
    inv.mockReset();
    const asked: string[] = [];
    inv.mockImplementation(async (_cmd, a) => {
      const url = (a as { url: string }).url;
      asked.push(url);
      if (url.endsWith('/library/sections')) return { MediaContainer: { Directory: [{ type: 'artist', key: '1' }, { type: 'movie', key: '2' }, { type: 'artist', key: '3' }] } };
      if (url.includes('librarySectionID=1')) return { MediaContainer: { Metadata: [{ ratingKey: 'a', type: 'track', viewedAt: 1 }] } };
      if (url.includes('librarySectionID=3')) return { MediaContainer: { Metadata: [{ ratingKey: 'b', type: 'track', viewedAt: 2 }, { ratingKey: 'e', type: 'episode', viewedAt: 3 }] } };
      return { MediaContainer: { Metadata: [t('a', 1, '/p/a'), t('b', 1, '/p/b')] } };
    });
    const r = await loadHistory({ url: 'http://h', token: 't' });
    expect(asked.filter((u) => u.includes('/history/')).map((u) => u.match(/librarySectionID=(\d+)/)?.[1])).toEqual(['1', '3']);
    expect(r.items.map((x) => x.ratingKey)).toEqual(['b', 'a']);
    forgetServer();
    inv.mockReset();
  });
});
