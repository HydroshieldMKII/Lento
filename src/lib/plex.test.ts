import { describe, expect, it } from 'vitest';
import { mapHistory, playOrder, playable, plural, total, type Track } from './plex';

const t = (ratingKey: string, duration?: number, key?: string): Track => ({ ratingKey, duration, Media: key ? [{ Part: [{ key }] }] : undefined });

describe('plex helpers', () => {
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
