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
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(200);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(200);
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
  it('builds the glow backdrop by doubling a tiny copy, so no grid bands show', () => {
    const fx = createPulse(document.createElement('canvas'), () => current, false, 'glow');
    const art = document.createElement('canvas');

    art.width = 600;
    art.height = 600;
    fx.setArt(art);

    const steps = calls
      .filter((c) => c.name === 'drawImage' && c.args[0] instanceof HTMLCanvasElement && c.args[3] === c.args[4])
      .map((c) => [(c.args[0] as HTMLCanvasElement).width, c.args[3]])
      .filter(([w]) => (w as number) <= 96);

    expect(steps).toEqual(
      expect.arrayContaining([
        [12, 24],
        [24, 48],
        [48, 96],
        [96, 192],
      ]),
    );

    fx.destroy();
  });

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

  it('stops asking for frames while paused and restarts when resumed', () => {
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    const fx = createPulse(document.createElement('canvas'), () => current, false, 'glow');

    play([0.2]);
    expect(frames).toHaveLength(1);
    fx.setActive(false);
    expect(cancel).toHaveBeenCalled();
    play([0.2, 0.2]);
    expect(frames).toHaveLength(0);
    fx.setActive(true);
    expect(frames).toHaveLength(1);
    fx.setActive(true);
    expect(frames).toHaveLength(1);
    fx.destroy();
  });

  it('sizes from the resize observer and never reads the layout while drawing', () => {
    const seen: (() => void)[] = [];

    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(f: () => void) {
          seen.push(f);
        }
        observe() {}
        disconnect() {}
      },
    );

    const canvas = document.createElement('canvas');
    const rect = vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get');

    createPulse(canvas, () => current, false, 'glow');
    rect.mockClear();
    play([0, 0.5, 0]);
    expect(rect).not.toHaveBeenCalled();
    rect.mockReturnValue(100);
    vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(100);
    seen[0]!();
    expect(canvas.width).toBe(100);
    vi.unstubAllGlobals();
  });

  it('sizes the canvas from its layout box, ignoring a transform in flight', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 50, height: 50 } as DOMRect);
    const canvas = document.createElement('canvas');

    createPulse(canvas, () => current, false, 'glow');
    expect(canvas.width).toBeGreaterThan(50);
  });

  it('draws one still frame while paused after art or size changes, without asking for more frames', () => {
    const canvas = document.createElement('canvas');
    const fx = createPulse(canvas, () => current, false, 'glow');

    fx.setActive(false);
    calls = [];
    frames = [];
    const raf = vi.spyOn(window, 'requestAnimationFrame');

    raf.mockClear();
    fx.setArt(document.createElement('canvas'));
    expect(calls.some((c) => c.name === 'drawImage' || c.name === 'fillRect')).toBe(true);
    calls = [];
    fx.clearArt();
    expect(calls.length).toBeGreaterThan(0);
    calls = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(120);
    vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(120);
    fx.burst();
    expect(calls.length).toBeGreaterThan(0);
    expect(raf).not.toHaveBeenCalled();
  });

  it('keeps disc bars inside the cover on the loudest beats', () => {
    createPulse(document.createElement('canvas'), () => current, true, 'disc');
    const quiet = Array.from({ length: 12 }, () => 0.2);

    play([...quiet, 0.95, ...quiet, 0.95, ...quiet, 0.95, ...Array.from({ length: 30 }, () => 1)], 1000);
    const bars = calls.filter((c, i) => c.name === 'lineTo' && calls[i - 3]?.name === 'set strokeStyle');

    expect(bars.length).toBeGreaterThan(0);
    expect(bars.every((c) => Math.hypot(c.args[0] as number, c.args[1] as number) <= 86.001)).toBe(true);
  });

  it.each(['disc', 'halo'] as const)('fades %s beat rings out before they reach the edge of the cover', (mode) => {
    let alpha = 1;
    let stroke = '';
    const crossing: number[] = [];

    createPulse(document.createElement('canvas'), () => current, false, mode);
    const quiet = Array.from({ length: 12 }, () => 0.2);

    play([...quiet, 0.95, ...quiet, 0.95, ...quiet, 0.95, ...Array.from({ length: 90 }, () => 0.2)], 1000);
    expect(calls.filter((c) => c.name === 'arc' && c.args[0] === 0 && c.args[1] === 0 && (c.args[2] as number) > 60).length).toBeGreaterThan(0);

    for (const c of calls) {
      if (c.name === 'set globalAlpha') alpha = c.args[0] as number;
      if (c.name === 'set strokeStyle') stroke = String(c.args[0]);
      if (c.name !== 'arc' || c.args[0] !== 0 || c.args[1] !== 0) continue;
      const seen = mode === 'halo' ? Number(/\/ ([\d.e-]+)\)/.exec(stroke)?.[1] ?? 1) : alpha;

      if ((c.args[2] as number) > 92 && seen > 0.001) crossing.push(c.args[2] as number);
    }

    expect(crossing).toEqual([]);
  });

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
