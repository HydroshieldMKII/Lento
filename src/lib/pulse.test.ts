import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPulse, demoLevels, PULSE_MODES, type Detail, type Levels } from './pulse';

type Call = { name: string; args: unknown[] };

let calls: Call[];
let frames: FrameRequestCallback[];

const fakeContext = () =>
  new Proxy(
    {},
    {
      get: (store, key: string) => {
        if (key in store) return store[key];
        if (key === 'createRadialGradient') return () => ({ addColorStop() {} });
        if (key === 'getImageData') return (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) });

        return (...args: unknown[]) => calls.push({ name: key, args });
      },
      set: (store: Record<string, unknown>, key: string, value: unknown) => {
        store[key] = value;
        calls.push({ name: `set ${key}`, args: [value] });

        return true;
      },
    },
  );

beforeEach(() => {
  calls = [];
  frames = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeContext() as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 200, height: 200 } as DOMRect);
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((f) => frames.push(f));
});

afterEach(() => vi.restoreAllMocks());

const level = (bass: number): Levels => ({ bass, mid: 0.5, high: 0.9, bands: Array.from({ length: 48 }, () => bass) });

function play(script: number[], from = 0) {
  let t = from;

  for (const bass of script) {
    current = level(bass);
    t += 16;
    const next = frames.splice(0);

    next.forEach((f) => f(t));
  }

  return t;
}

let current = level(0);

describe('pulse engine', () => {
  it.each(PULSE_MODES.flatMap((m) => [[m, false] as const, [m, true] as const]))(
    'draws %s (reduced motion: %s) through a drop, kicks and a pause',
    (mode, still) => {
      const canvas = document.createElement('canvas');
      const fx = createPulse(canvas, () => current, still, mode);

      fx.setArt(document.createElement('canvas'));
      fx.burst();
      const t = play([0, 0, 0.9, 0.4, 0.2, 0.95, 0.5, 0.1, 0.9, 0.3]);

      fx.setActive(false);
      const drawn = calls.length;

      play([0.9, 0.9], t);
      expect(calls.length).toBe(drawn);
      fx.setActive(true);
      play([0.95, 0, 0.95], t + 40);
      expect(calls.length).toBeGreaterThan(drawn);
      expect(calls.some((c) => c.name === 'fillRect')).toBe(true);
      fx.destroy();
    },
  );

  it('never shakes the frame with reduced motion', () => {
    createPulse(document.createElement('canvas'), () => current, true, 'disc');
    play([0, 0.95, 0.2, 0.95]);
    expect(calls.filter((c) => c.name === 'translate').every((c) => c.args[0] === 100 && c.args[1] === 100)).toBe(true);
  });

  it.each([
    ['low', 100],
    ['medium', 150],
    ['high', 200],
  ] as const)('sizes the canvas for %s detail', (detail, side) => {
    const canvas = document.createElement('canvas');

    createPulse(canvas, () => current, false, 'glow', detail);
    play([0]);
    expect(canvas.width).toBe(side);
  });

  it.each([
    ['low', 2],
    ['medium', 4],
    ['high', 4],
  ] as [Detail, number][])('caps %s detail to %i of four 16 ms frames', (detail, drawn) => {
    let reads = 0;

    createPulse(
      document.createElement('canvas'),
      () => {
        reads++;

        return current;
      },
      false,
      'disc',
      detail,
    );

    play([0, 0, 0, 0]);
    expect(reads).toBe(drawn);
  });
});

describe('demo levels', () => {
  it('beats twice a second within range', () => {
    const on = demoLevels(0);
    const off = demoLevels(400);

    expect(on.bands).toHaveLength(48);
    expect(on.bass).toBeGreaterThan(off.bass + 0.5);
    expect(demoLevels(500).bass).toBeCloseTo(on.bass);
    expect([on, off].flatMap((l) => [l.bass, l.mid, l.high, ...Array.from(l.bands)]).every((v) => v >= 0 && v <= 1)).toBe(true);
  });
});
