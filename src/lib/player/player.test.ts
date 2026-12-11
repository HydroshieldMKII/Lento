import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
import { createPlayerStore, queueOf, trackOf, type PlayerStore } from './player';
import { mediaControls } from './media';
import { createAppStore } from '../app/store';
import { persistPlayer, restorePlayer } from './persist';
import { readPref, writePref } from '../prefs';
import { track } from '../../test/plex';
import type { Status, Track } from '../api';

const inv = vi.mocked(invoke);
const t = (ratingKey: string): Track => ({ ratingKey, duration: 200_000, Media: [{ Part: [{ key: `/p/${ratingKey}` }] }] });
const list = (n: number) => Array.from({ length: n }, (_, i) => t(String(i)));
const status = (s: Partial<Status>): Status => ({ index: null, position: 0, rate: 44100, paused: false, error: null, busy: false, ended: false, ...s });
const make = () => createPlayerStore(() => ({ url: 'http://s', token: 't' }));

const keys = (p: PlayerStore) =>
  queueOf(p.getState())
    .map((x) => x.ratingKey)
    .join(' ');

const polled = (p: PlayerStore, s: Partial<Status>) => (inv.mockResolvedValueOnce(status(s)), p.getState().poll());

const told = () =>
  inv.mock.calls
    .filter(([c]) => c === 'plex')
    .map(([, a]) => new URL((a as { url: string }).url).searchParams)
    .map((q) => `${q.get('ratingKey')} ${q.get('state')} ${q.get('time')}`);

beforeEach(() => inv.mockReset().mockResolvedValue(undefined));

describe('player', () => {
  it('does not ask for status with nothing queued', async () => {
    const p = make();

    inv.mockClear();
    await p.getState().poll();
    expect(inv.mock.calls.some(([c]) => c === 'status')).toBe(false);
  });

  it('reports playback to the server: at the start, every 10 s, on pause, and stopped when the track changes', async () => {
    const p = make();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(0);

    inv.mockResolvedValue(null);
    await p.getState().play(list(2), 0, false);
    await polled(p, { index: 0, position: 1 });
    await polled(p, { index: 0, position: 2 });
    clock.mockReturnValue(10_000);
    await polled(p, { index: 0, position: 11 });
    await polled(p, { index: 0, position: 12, paused: true });
    clock.mockReturnValue(30_000);
    await polled(p, { index: 0, position: 12, paused: true });
    await polled(p, { index: 0, position: 199.5 });
    await polled(p, { index: 1, position: 0.2 });
    p.getState().clear();
    expect(told()).toEqual(['0 playing 1000', '0 playing 11000', '0 paused 12000', '0 playing 199500', '0 stopped 199500', '1 playing 200', '1 stopped 200']);
    expect(inv.mock.calls.find(([c]) => c === 'plex')?.[1]).toMatchObject({ url: expect.stringContaining('key=%2Flibrary%2Fmetadata%2F0&') as string });
    clock.mockRestore();
  });

  it('a track resumed past 90% was counted by the session before, and is not reported again', async () => {
    inv.mockResolvedValue(null);

    for (const [at, n] of [
      [190, 0],
      [42, 1],
    ] as const) {
      inv.mockClear();
      const p = make();

      p.getState().resume({ source: list(1), fromLen: 1, order: [0], current: 0 }, at);
      p.getState().setPaused(false);
      await polled(p, { index: 0, position: 191 });
      expect(told()).toHaveLength(n);
    }
  });

  it('keeps the status object while a poll reports nothing new', async () => {
    const p = make();

    await p.getState().play(list(2), 0, false);
    await polled(p, { index: 0, position: 5, paused: true });
    const before = p.getState().status;

    await polled(p, { index: 0, position: 5, paused: true });
    expect(p.getState().status).toBe(before);
    await polled(p, { index: 0, position: 6, paused: true });
    expect(p.getState().status).not.toBe(before);
  });

  it('a resumed queue survives idle polls and starts where it stopped', async () => {
    const p = make();

    p.getState().resume({ source: list(3), fromLen: 3, order: [0, 1, 2], current: 1 }, 42);
    for (let i = 0; i < 3; i++) await polled(p, {});
    expect([p.getState().current, p.getState().status.paused, keys(p)]).toEqual([1, true, '0 1 2']);
    p.getState().setPaused(false);
    expect(inv).toHaveBeenCalledWith('play', expect.objectContaining({ index: 1, at: 42, urls: expect.any(Array) as unknown }));
    expect(inv.mock.calls.at(-1)).toEqual(['pause', { paused: false }]);
  });

  it('a start waits for the engine, then takes what it says', async () => {
    const p = make();

    await p.getState().play(list(3), 1, false);
    expect(p.getState().pending).toEqual({ index: 1, at: 0 });
    await polled(p, { index: 0, position: 90, busy: true });
    await polled(p, {});
    expect([p.getState().pending?.index, p.getState().current]).toEqual([1, 1]);
    await polled(p, { index: 2, position: 1 });
    expect([p.getState().pending, p.getState().current]).toEqual([null, 2]);
  });

  it('a status asked for before a command went out is dropped', async () => {
    const p = make();

    await p.getState().play(list(3), 0, false);
    await polled(p, { index: 0, position: 50 });
    let answer!: (s: Status) => void;

    inv.mockReturnValueOnce(new Promise<Status>((r) => (answer = r)));
    const late = p.getState().poll();

    await p.getState().start(2);
    answer(status({ index: 0, position: 50 }));
    await late;
    expect([p.getState().pending?.index, p.getState().current]).toEqual([2, 2]);
  });

  it('an old error does not settle a start the engine is still busy with', async () => {
    const p = make();

    await p.getState().play(list(2), 1, false, { ratingKey: 'pl', title: 'Mix' });
    await polled(p, { busy: true, error: 'download failed' });
    expect([p.getState().pending?.index, p.getState().current]).toEqual([1, 1]);
    await polled(p, { error: 'download failed' });
    expect([p.getState().pending, p.getState().current, p.getState().origin]).toEqual([null, null, null]);
  });

  it('an ended queue settles a start at once', async () => {
    const p = make();

    await p.getState().play(list(1), 0, false, { ratingKey: 'pl', title: 'Mix' });
    await polled(p, { ended: true });
    expect([p.getState().pending, p.getState().current, trackOf(p.getState()), p.getState().origin]).toEqual([null, null, null, null]);
  });

  it('a device change while playing keeps the track and holds the state until the engine answers', async () => {
    const p = make();

    await p.getState().play(list(3), 1, false);
    await polled(p, { index: 1, position: 12 });
    p.getState().setDevice('x');

    expect(inv).toHaveBeenLastCalledWith('set_output_device', { id: 'x' });
    expect(p.getState().pending).toEqual({ index: 1, at: 12, quiet: true });
  });

  it('sends the queue once: a seek or a jump sends none', async () => {
    const p = make();

    await p.getState().play(list(3), 0, false);
    await p.getState().seek(30);
    await p.getState().start(2);
    const sent = inv.mock.calls.filter(([c]) => c === 'play').map(([, a]) => (a as { urls: string[] | null }).urls?.length ?? null);

    expect(sent).toEqual([3, null, null]);
    await p.getState().play(list(2), 0, false);
    expect((inv.mock.calls.filter(([c]) => c === 'play').at(-1)![1] as { urls: string[] }).urls).toHaveLength(2);
  });

  it('enqueue and dequeue move indices around the playing track', async () => {
    const p = make();

    await p.getState().play(list(4), 1, false);
    expect(p.getState().enqueue([t('n')], true)).toBe('Plays next');
    expect(p.getState().enqueue([t('e')], false)).toBe('Added to queue');
    expect([keys(p), p.getState().current]).toEqual(['0 1 n 2 3 e', 1]);
    expect(p.getState().dequeue(1)).toBe(false);
    expect(p.getState().dequeue(0)).toBe(true);
    expect([keys(p), p.getState().current, trackOf(p.getState())?.ratingKey]).toEqual(['1 n 2 3 e', 0, '1']);
  });

  it('move keeps the playing track current', async () => {
    const p = make();

    const cases: [number, number, string, number][] = [
      [2, 0, '2 0 1 3 4', 0],
      [0, 3, '1 2 3 0 4', 1],
      [4, 0, '4 0 1 2 3', 3],
      [3, 4, '0 1 2 4 3', 2],
    ];

    for (const [from, to, order, current] of cases) {
      await p.getState().play(list(5), 2, false);
      p.getState().move(from, to);
      expect([keys(p), p.getState().current, trackOf(p.getState())?.ratingKey]).toEqual([order, current, '2']);
    }
  });

  it('move re-sends the queue', async () => {
    const p = make();

    await p.getState().play(list(3), 0, false);
    inv.mockClear();
    p.getState().move(1, 2);
    expect(inv.mock.calls.filter(([c]) => c === 'queue')).toHaveLength(1);
  });

  it('move ignores positions outside the queue', async () => {
    const p = make();

    await p.getState().play(list(3), 0, false);
    inv.mockClear();
    p.getState().move(1, 1);
    p.getState().move(-1, 1);
    p.getState().move(1, 3);
    expect([keys(p), inv.mock.calls.filter(([c]) => c === 'queue')]).toEqual(['0 1 2', []]);
  });

  it('shuffle keeps a track queued next where it is, both ways', async () => {
    const p = make();

    await p.getState().play(list(5), 2, false);
    p.getState().enqueue([t('n')], true);
    p.getState().setShuffle(true);

    expect([p.getState().current, queueOf(p.getState())[0]!.ratingKey, queueOf(p.getState())[1]!.ratingKey, queueOf(p.getState()).length]).toEqual([
      0,
      '2',
      'n',
      6,
    ]);

    p.getState().setShuffle(false);
    expect([keys(p), p.getState().current]).toEqual(['0 1 2 n 3 4', 2]);
  });

  it('nothing playing: enqueue starts playback and keeps the shuffle setting', async () => {
    const p = make();

    p.setState({ shuffle: true });
    vi.spyOn(Math, 'random').mockReturnValue(0.99);
    expect(p.getState().enqueue(list(5), false)).toBeNull();
    await vi.waitFor(() => expect(p.getState().current).toBe(0));
    vi.restoreAllMocks();
    expect([p.getState().shuffle, keys(p).split(' ')[0]]).toEqual([true, '4']);
  });

  it('a card Play keeps the shuffle setting', async () => {
    const p = make();

    p.setState({ shuffle: true });
    expect(await p.getState().playRoute(async () => list(5))).toBe('played');
    expect(p.getState().shuffle).toBe(true);
    expect(keys(p).split(' ').sort()).toEqual(['0', '1', '2', '3', '4']);
    p.setState({ shuffle: false });
    await p.getState().playRoute(async () => list(3));
    expect([p.getState().shuffle, keys(p)]).toEqual([false, '0 1 2']);
  });

  it('a card Play that answers after a later play request changes nothing', async () => {
    const p = make();
    let answer!: (l: Track[]) => void;
    const slow = p.getState().playRoute(() => new Promise<Track[]>((r) => (answer = r)));

    await p.getState().play(list(2), 1, false);
    answer(list(9));
    expect(await slow).toBe('stale');
    expect(queueOf(p.getState())).toHaveLength(2);
    let fail!: (e: unknown) => void;
    const failing = p.getState().playRoute(() => new Promise<Track[]>((_, r) => (fail = r)));

    await p.getState().play(list(2), 0, false);
    fail('down');
    expect(await failing).toBe('stale');
    await expect(p.getState().playRoute(() => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await p.getState().playRoute(async () => [])).toBe('empty');
  });

  it('a card Play that answers after the user moved to another track changes nothing', async () => {
    const p = make();
    let answer!: (l: Track[]) => void;

    await p.getState().play(list(3), 0, false);
    const slow = p.getState().playRoute(() => new Promise<Track[]>((r) => (answer = r)));

    await p.getState().next();
    answer(list(9));
    expect(await slow).toBe('stale');
    expect([queueOf(p.getState()).length, p.getState().current]).toEqual([3, 1]);
  });

  it('a pause is not undone by a status asked for before it', async () => {
    const p = make();

    await p.getState().play(list(2), 0, false);
    let answer!: (s: Status) => void;

    inv.mockReturnValueOnce(new Promise<Status>((r) => (answer = r)));
    const late = p.getState().poll();

    p.getState().setPaused(true);
    answer(status({ index: 0, position: 5 }));
    await late;
    expect(p.getState().status.paused).toBe(true);
  });

  it('a track played again from the start is reported as a new play', async () => {
    const p = make();

    inv.mockResolvedValue(null);
    await p.getState().play(list(2), 0, false);
    await polled(p, { index: 0, position: 190 });
    await p.getState().seek(0);
    await polled(p, { index: 0, position: 1 });
    expect(told()).toEqual(['0 playing 190000', '0 stopped 190000', '0 playing 1000']);
  });

  it('clear stops and empties, and drops a card Play in flight', async () => {
    const p = make();

    await p.getState().play(list(2), 0, false);
    let answer!: (l: Track[]) => void;
    const slow = p.getState().playRoute(() => new Promise<Track[]>((r) => (answer = r)));

    p.getState().clear();
    answer(list(3));
    expect(await slow).toBe('stale');
    expect([queueOf(p.getState()).length, p.getState().current, inv.mock.calls.some(([c]) => c === 'stop')]).toEqual([0, null, true]);
  });

  it('clear forgets the last status', async () => {
    const p = make();

    await p.getState().play(list(1), 0, false);
    await polled(p, { index: 0, position: 50, error: 'boom' });
    p.getState().clear();
    expect([p.getState().status.error, p.getState().status.position]).toEqual([null, 0]);
  });

  it('sends the media track again when the server changes, and a blank one once the queue is cleared', () => {
    const p = make();
    const app = createAppStore({ url: 'http://s', token: 't' }, p);

    p.getState().resume({ source: list(1), fromLen: 1, order: [0], current: 0 }, 0);
    const stop = mediaControls(p, app);
    const sent = () => inv.mock.calls.filter(([c]) => c === 'media_track').length;

    expect(sent()).toBe(1);
    app.setState({ cfg: { url: 'http://other', token: 't' } });
    expect(sent()).toBe(2);
    void p.getState().play(list(2), 1, false);
    expect(inv.mock.calls.filter(([c]) => c === 'media_track').some(([, a]) => (a as { duration: number | null }).duration === null)).toBe(false);
    p.getState().clear();
    expect(inv.mock.calls.filter(([c]) => c === 'media_track').at(-1)?.[1]).toEqual({ title: '', artist: '', album: '', duration: null, art: null });
    stop();
  });

  it('keeps a large queue across restarts by saving only the media fields playback needs', async () => {
    const media = (k: string) => [
      {
        audioCodec: 'flac',
        audioChannels: 2,
        bitrate: 1000,
        id: 7,
        container: 'flac',
        Part: [
          {
            key: `/library/parts/${k}/file.flac`,
            file: '/music/' + 'x'.repeat(60),
            Stream: [
              { streamType: 2, bitDepth: 24, codec: 'flac', displayTitle: 'y'.repeat(60) },
              ...Array.from({ length: 9 }, (_, j) => ({
                streamType: (j % 3) + 1 === 2 ? 4 : (j % 3) + 1,
                codec: 'z'.repeat(60),
                displayTitle: 'w'.repeat(60),
              })),
            ],
          },
        ],
      },
    ];

    const many = Array.from({ length: 2500 }, (_, i) => track(String(i), { Media: media(String(i)) }));
    const p = make();

    localStorage.clear();
    persistPlayer(p);
    await p.getState().play(many, 0, false);

    const saved = readPref('queue');

    expect(saved).not.toBeNull();

    expect(saved?.source?.[0]?.Media).toEqual([
      { audioCodec: 'flac', audioChannels: 2, bitrate: 1000, Part: [{ key: '/library/parts/0/file.flac', Stream: [{ streamType: 2, bitDepth: 24 }] }] },
    ]);
  });

  it('keeps the saved queue when an error stops playback, so the next launch can resume it', async () => {
    const p = make();

    localStorage.clear();
    persistPlayer(p);
    await p.getState().play(list(3), 1, false);
    await polled(p, { index: 1, position: 150 });
    const before = readPref('queue');

    await polled(p, { index: null, position: 0, error: 'output device lost' });
    expect(p.getState().current).toBeNull();
    expect(readPref('queue')).toEqual(before);
    expect(readPref('current')).toBe(1);
    expect(readPref('at')).toBe(150);
  });

  it('writes the position only on a 5 s move, a pause or a track change, and the index apart from the queue', async () => {
    const p = make();
    const put = vi.spyOn(Storage.prototype, 'setItem');

    localStorage.clear();
    persistPlayer(p);
    await p.getState().play(list(3), 0, false);
    const at = () => put.mock.calls.filter(([k]) => k === 'at').length;
    const queue = () => put.mock.calls.filter(([k]) => k === 'queue').length;

    const before = at();

    for (const position of [1, 2, 3, 4]) p.setState({ status: { ...p.getState().status, position } });
    expect(at()).toBe(before);

    p.setState({ status: { ...p.getState().status, position: 6 } });
    expect(at()).toBe(before + 1);
    p.setState({ status: { ...p.getState().status, paused: true } });
    expect(at()).toBe(before + 2);
    const queued = queue();

    p.setState({ current: 1 });
    expect([queue(), localStorage.getItem('current')]).toEqual([queued, '1']);
    expect(readPref('queue')?.current).toBe(0);
    put.mockRestore();
  });

  it('restores a queue saved with its index inside, and keeps the queue when there is no server yet', () => {
    const p = make();

    localStorage.clear();
    writePref('queue', { source: list(3), fromLen: 3, order: [0, 1, 2], current: 2 });
    restorePlayer(p, null);
    expect(readPref('queue')).not.toBeNull();
    restorePlayer(p, { url: 'http://s', token: 't' });
    expect(p.getState().current).toBe(2);
  });

  it('keeps a saved queue that was not resumed when the first write happens', () => {
    const p = make();

    localStorage.clear();
    writePref('queue', { source: list(3), fromLen: 3, order: [0, 1, 2], current: 2 });
    writePref('current', 2);
    writePref('at', 42);
    restorePlayer(p, null);
    persistPlayer(p);
    expect([readPref('queue')?.order, readPref('current'), readPref('at')]).toEqual([[0, 1, 2], 2, 42]);
  });

  it('survives a full storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('quota');
    });

    expect(() => writePref('theme', 'dark')).not.toThrow();
    expect(() => writePref('queue', { source: list(1) })).not.toThrow();
    vi.restoreAllMocks();
  });

  it('remembers at most the 500 most recent plays', () => {
    const p = make();
    const app = createAppStore({ url: 'http://s', token: 't' }, p);

    app.setState({ played: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`k${i}`, i + 1])) });
    app.getState().markPlayed('new');
    const played = app.getState().played;

    expect([Object.keys(played).length, played.new === undefined, played.k0]).toEqual([500, false, undefined]);
  });
});
