import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
import { Player } from './player.svelte';
import type { Status, Track } from '../api';

const inv = vi.mocked(invoke);
const t = (ratingKey: string): Track => ({ ratingKey, duration: 200_000, Media: [{ Part: [{ key: `/p/${ratingKey}` }] }] });
const list = (n: number) => Array.from({ length: n }, (_, i) => t(String(i)));
const status = (s: Partial<Status>): Status => ({ index: null, position: 0, rate: 44100, paused: false, error: null, busy: false, ended: false, ...s });
const make = () => {
  const p = new Player();
  p.cfg = () => ({ url: 'http://s', token: 't' });
  return p;
};
const keys = (p: Player) => p.queue.map((x) => x.ratingKey).join(' ');
const polled = (p: Player, s: Partial<Status>) => (inv.mockResolvedValueOnce(status(s)), p.poll());

beforeEach(() => inv.mockReset().mockResolvedValue(undefined));

describe('player', () => {
  it('a resumed track is scrobbled once, counting the session before', async () => {
    const scrobbles = () => inv.mock.calls.filter(([c, a]) => c === 'plex' && (a as { url: string }).url.includes('/:/scrobble')).length;
    inv.mockResolvedValue(null);
    for (const [at, n] of [
      [190, 0],
      [42, 1],
    ] as const) {
      inv.mockClear();
      const p = make();
      p.resume({ source: list(1), fromLen: 1, order: [0], current: 0 }, at);
      p.setPaused(false);
      await polled(p, { index: 0, position: 191 });
      expect(scrobbles()).toBe(n);
    }
  });
  it('a resumed queue survives idle polls and starts where it stopped', async () => {
    const p = make();
    p.resume({ source: list(3), fromLen: 3, order: [0, 1, 2], current: 1 }, 42);
    for (let i = 0; i < 3; i++) await polled(p, {});
    expect([p.current, p.status.paused, keys(p)]).toEqual([1, true, '0 1 2']);
    p.setPaused(false);
    expect(inv).toHaveBeenCalledWith('play', expect.objectContaining({ index: 1, at: 42, urls: expect.any(Array) as unknown }));
    expect(inv.mock.calls.at(-1)).toEqual(['pause', { paused: false }]);
  });
  it('a start waits for the engine, then takes what it says', async () => {
    const p = make();
    await p.play(list(3), 1, false);
    expect(p.pending).toEqual({ index: 1, at: 0 });
    await polled(p, { index: 0, position: 90, busy: true });
    await polled(p, {});
    expect([p.pending?.index, p.current]).toEqual([1, 1]);
    await polled(p, { index: 2, position: 1 });
    expect([p.pending, p.current]).toEqual([null, 2]);
  });
  it('a status asked for before a command went out is dropped', async () => {
    const p = make();
    await p.play(list(3), 0, false);
    await polled(p, { index: 0, position: 50 });
    let answer!: (s: Status) => void;
    inv.mockReturnValueOnce(new Promise<Status>((r) => (answer = r)));
    const late = p.poll();
    await p.start(2);
    answer(status({ index: 0, position: 50 }));
    await late;
    expect([p.pending?.index, p.current]).toEqual([2, 2]);
  });
  it('an old error does not settle a start the engine is still busy with', async () => {
    const p = make();
    await p.play(list(2), 1, false);
    await polled(p, { busy: true, error: 'download failed' });
    expect([p.pending?.index, p.current]).toEqual([1, 1]);
    await polled(p, { error: 'download failed' });
    expect([p.pending, p.current]).toEqual([null, null]);
  });
  it('an ended queue settles a start at once', async () => {
    const p = make();
    await p.play(list(1), 0, false);
    await polled(p, { ended: true });
    expect([p.pending, p.current, p.track]).toEqual([null, null, null]);
  });
  it('sends the queue once: a seek or a jump sends none', async () => {
    const p = make();
    await p.play(list(3), 0, false);
    await p.seek(30);
    await p.start(2);
    const sent = inv.mock.calls.filter(([c]) => c === 'play').map(([, a]) => (a as { urls: string[] | null }).urls?.length ?? null);
    expect(sent).toEqual([3, null, null]);
    await p.play(list(2), 0, false);
    expect((inv.mock.calls.filter(([c]) => c === 'play').at(-1)![1] as { urls: string[] }).urls).toHaveLength(2);
  });
  it('enqueue and dequeue move indices around the playing track', async () => {
    const p = make();
    await p.play(list(4), 1, false);
    expect(p.enqueue([t('n')], true)).toBe('Plays next');
    expect(p.enqueue([t('e')], false)).toBe('Added to queue');
    expect([keys(p), p.current]).toEqual(['0 1 n 2 3 e', 1]);
    expect(p.dequeue(1)).toBe(false);
    expect(p.dequeue(0)).toBe(true);
    expect([keys(p), p.current, p.track?.ratingKey]).toEqual(['1 n 2 3 e', 0, '1']);
  });
  it('shuffle keeps a track queued next where it is, both ways', async () => {
    const p = make();
    await p.play(list(5), 2, false);
    p.enqueue([t('n')], true);
    p.setShuffle(true);
    expect([p.current, p.queue[0]!.ratingKey, p.queue[1]!.ratingKey, p.queue.length]).toEqual([0, '2', 'n', 6]);
    p.setShuffle(false);
    expect([keys(p), p.current]).toEqual(['0 1 2 n 3 4', 2]);
  });
  it('nothing playing: enqueue starts playback and keeps the shuffle setting', async () => {
    const p = make();
    p.shuffle = true;
    expect(p.enqueue([t('a')], false)).toBeNull();
    await Promise.resolve();
    expect([p.shuffle, p.current]).toEqual([true, 0]);
  });
  it('a card Play that answers after a later play request changes nothing', async () => {
    const p = make();
    let answer!: (l: Track[]) => void;
    const slow = p.playRoute(() => new Promise<Track[]>((r) => (answer = r)));
    await p.play(list(2), 1, false);
    answer(list(9));
    expect(await slow).toBe('stale');
    expect(p.queue).toHaveLength(2);
    let fail!: (e: unknown) => void;
    const failing = p.playRoute(() => new Promise<Track[]>((_, r) => (fail = r)));
    await p.play(list(2), 0, false);
    fail('down');
    expect(await failing).toBe('stale');
    await expect(p.playRoute(() => Promise.reject(new Error('down')))).rejects.toThrow('down');
    expect(await p.playRoute(async () => [])).toBe('empty');
  });
  it('a pause is not undone by a status asked for before it', async () => {
    const p = make();
    await p.play(list(2), 0, false);
    let answer!: (s: Status) => void;
    inv.mockReturnValueOnce(new Promise<Status>((r) => (answer = r)));
    const late = p.poll();
    p.setPaused(true);
    answer(status({ index: 0, position: 5 }));
    await late;
    expect(p.status.paused).toBe(true);
  });
  it('a track played again from the start is scrobbled again', async () => {
    const p = make();
    inv.mockResolvedValue(null);
    await p.play(list(2), 0, false);
    const scrobbles = () => inv.mock.calls.filter(([c, a]) => c === 'plex' && (a as { url: string }).url.includes('/:/scrobble')).length;
    await polled(p, { index: 0, position: 190 });
    await p.seek(0);
    await polled(p, { index: 0, position: 1 });
    await polled(p, { index: 0, position: 190 });
    expect(scrobbles()).toBe(2);
  });
  it('clear stops and empties, and drops a card Play in flight', async () => {
    const p = make();
    await p.play(list(2), 0, false);
    let answer!: (l: Track[]) => void;
    const slow = p.playRoute(() => new Promise<Track[]>((r) => (answer = r)));
    p.clear();
    answer(list(3));
    expect(await slow).toBe('stale');
    expect([p.queue.length, p.current, inv.mock.calls.some(([c]) => c === 'stop')]).toEqual([0, null, true]);
  });
});
