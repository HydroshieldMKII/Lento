import { describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
import { loadLyrics, lyricStream, parseLyrics, withBreaks, type Track } from '.';

const t = (ratingKey: string, duration?: number, key?: string): Track => ({ ratingKey, duration, Media: key ? [{ Part: [{ key }] }] : undefined });

describe('lyrics', () => {
  it('never sends the token off the server: a stream key that is not a server path is refused', async () => {
    const m = vi.mocked(invoke);

    m.mockReset();
    m.mockResolvedValueOnce({ MediaContainer: { Metadata: [{ Media: [{ Part: [{ key: '/p', Stream: [{ streamType: 4, key: '@evil.example/l' }] }] }] }] } });
    await expect(loadLyrics({ url: 'http://plex.lan:32400', token: 't' }, { ratingKey: '1' })).rejects.toThrow('not a server path');
    expect(m).toHaveBeenCalledTimes(1);
  });

  it('reads LRC: metadata, offset, multi-tag lines, fractions, gaps', () => {
    const l = parseLyrics('\uFEFF[ar:Someone]\n[offset:500]\n[00:12.3]b\n[00:05]a\n[01:00.12][00:30.123]chorus\n[00:40.00]\nnoise');

    expect(l?.timed).toBe(true);

    expect(l?.lines).toEqual([
      { at: 4.5, text: 'a' },
      { at: 11.8, text: 'b' },
      { at: 29.623, text: 'chorus' },
      { at: 39.5, text: '' },
      { at: 59.62, text: 'chorus' },
    ]);

    expect(parseLyrics('[offset:+500]\n[00:05]a')?.lines).toEqual([{ at: 4.5, text: 'a' }]);
  });

  it('reads plain text, keeping gaps and a [Verse 1] line', () => {
    expect(parseLyrics('  <html><body>x</body></html>')).toBeNull();

    expect(parseLyrics('[Verse 1]\none\n\ntwo\n\n')).toEqual({
      timed: false,
      lines: [
        { at: null, text: '[Verse 1]' },
        { at: null, text: 'one' },
        { at: null, text: '' },
        { at: null, text: 'two' },
      ],
    });

    expect(parseLyrics('')).toBeNull();
  });

  it('drops word timings and LRC header tags', () => {
    expect(parseLyrics('[00:01.00]<00:01.00>Hello <00:01.50>world')?.lines).toEqual([{ at: 1, text: 'Hello world' }]);
    expect(parseLyrics('[ar:Someone]\n[ti:Song]\nline one')).toEqual({ timed: false, lines: [{ at: null, text: 'line one' }] });
  });

  it('reads structured lines', () => {
    const body = { MediaContainer: { Lyrics: [{ Line: [{ Span: [{ startOffset: 1500, text: 'a ' }, { text: 'b' }] }, { Span: [{ text: 'c' }] }] }] } };

    expect(parseLyrics(body)).toEqual({
      timed: true,
      lines: [
        { at: 1.5, text: 'a b' },
        { at: null, text: 'c' },
      ],
    });

    expect(parseLyrics({ MediaContainer: {} })).toBeNull();
    expect(parseLyrics(null)).toBeNull();
  });

  const meta = (
    Stream: { streamType: number; key?: string; timed?: boolean | number | string; codec?: string; format?: string }[],
  ): Parameters<typeof lyricStream>[0] => ({
    MediaContainer: { Metadata: [{ ratingKey: '1', Media: [{ Part: [{ key: '/p', Stream }] }] }] },
  });

  it('finds the lyric stream, preferring a timed one', () => {
    expect(
      lyricStream(
        meta([
          { streamType: 2, key: '/a' },
          { streamType: 4, key: '/txt', codec: 'txt' },
          { streamType: 4, key: '/lrc', timed: 1 },
        ]),
      ),
    ).toEqual({ key: '/lrc', timed: true });

    expect(lyricStream(meta([{ streamType: 4, key: '/txt', timed: '0' }]))).toEqual({ key: '/txt', timed: false });
    expect(lyricStream(meta([{ streamType: 2, key: '/a' }, { streamType: 4 }]))).toBeNull();
    expect(lyricStream(null)).toBeNull();
  });

  it('loadLyrics: none without a stream', async () => {
    vi.mocked(invoke).mockResolvedValueOnce(meta([]));
    expect(await loadLyrics({ url: 'http://x', token: 't' }, t('1'))).toBeNull();
  });

  it('adds a break only where the next line comes 10 seconds or more later', () => {
    const lines = [
      { at: 1, text: 'a' },
      { at: 4, text: 'b' },
      { at: 7, text: 'c' },
      { at: 20, text: 'd' },
      { at: 29.5, text: 'e' },
    ];

    expect(withBreaks({ timed: true, lines })).toEqual([...lines.slice(0, 3), { at: 10, text: '' }, ...lines.slice(3)]);
  });

  it('adds an intro break, keeps the breaks a file already has and leaves plain lyrics alone', () => {
    const lines = [
      { at: 8, text: 'a' },
      { at: 11, text: '' },
      { at: 20, text: 'b' },
    ];

    expect(withBreaks({ timed: true, lines })).toEqual([{ at: 0, text: '' }, ...lines]);
    expect(withBreaks({ timed: false, lines: [{ at: null, text: 'x' }] })).toEqual([{ at: null, text: 'x' }]);
    expect(withBreaks(null)).toEqual([]);
  });
});
