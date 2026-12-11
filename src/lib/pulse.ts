export type Levels = { bass: number; mid: number; high: number; bands: ArrayLike<number> };

export const PULSE_MODES = ['glow', 'halo', 'dots', 'disc', 'vhs'] as const;

export type PulseMode = (typeof PULSE_MODES)[number];

export const DETAILS = ['low', 'medium', 'high'] as const;

export type Detail = (typeof DETAILS)[number];

const SCALE: Record<Detail, number> = { low: 0.5, medium: 0.75, high: 1 };

export const FPS: Record<Detail, number> = { low: 30, medium: 60, high: Infinity };

export function demoLevels(t: number): Levels {
  const bass = 0.85 * Math.exp(-6 * ((t % 500) / 500));
  const mid = 0.4 + 0.2 * Math.sin(t / 700);
  const high = 0.3 * Math.exp(-((t + 250) % 500) / 80);

  return {
    bass,
    mid,
    high,
    bands: Array.from({ length: 48 }, (_, i) => Math.min(1, bass * (1 - i / 48) + mid * 0.5 * Math.sin((Math.PI * i) / 48) + (high * i) / 48)),
  };
}

const calm = new Set<PulseMode>(['glow', 'halo', 'dots']);

export type PulseFx = {
  setArt: (src: CanvasImageSource) => void;
  clearArt: () => void;
  setActive: (on: boolean) => void;
  burst: () => void;
  destroy: () => void;
};

type Spark = { x: number; y: number; vx: number; vy: number; life: number; max: number; size: number; color: string };
type Ring = { r: number; v: number; life: number; color: string; w: number };

const TAU = Math.PI * 2;
const ACCENT = '#f0b14a';
const BARS = 72;

function copy(src: CanvasImageSource, n: number) {
  const c = document.createElement('canvas');

  c.width = c.height = n;
  c.getContext('2d')?.drawImage(src, 0, 0, n, n);

  return c;
}

const hsl = (h: number, s: number, l: number, a = 1) => `hsl(${h} ${s}% ${l}% / ${a})`;

function tint(src: CanvasImageSource, n: number, ch: number) {
  const c = document.createElement('canvas');

  c.width = c.height = n;
  const x = c.getContext('2d');

  if (!x) return c;
  x.drawImage(src, 0, 0, n, n);
  x.globalCompositeOperation = 'multiply';
  x.fillStyle = ['#f00', '#0f0', '#00f'][ch] ?? '#000';
  x.fillRect(0, 0, n, n);
  x.globalCompositeOperation = 'destination-in';
  x.drawImage(src, 0, 0, n, n);

  return c;
}

export function palette(src: CanvasImageSource): [number, number] {
  try {
    const c = document.createElement('canvas');

    c.width = c.height = 24;
    const x = c.getContext('2d', { willReadFrequently: true });

    if (!x) return [275, 180];
    x.drawImage(src, 0, 0, 24, 24);
    const d = x.getImageData(0, 0, 24, 24).data;
    const px: { h: number; score: number }[] = [];

    for (let i = 0; i < d.length; i += 4) {
      const r = (d[i] ?? 0) / 255;
      const g = (d[i + 1] ?? 0) / 255;
      const b = (d[i + 2] ?? 0) / 255;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const delta = max - min;

      if (!delta) continue;
      let h = max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;

      h = (h * 60 + 360) % 360;
      px.push({ h, score: (delta / max) * max });
    }

    px.sort((a, b) => b.score - a.score);
    const first = px[0]?.h ?? 275;
    const far = px.find((p) => Math.min(Math.abs(p.h - first), 360 - Math.abs(p.h - first)) > 55);

    return [Math.round(first), Math.round(far?.h ?? (first + 140) % 360)];
  } catch {
    return [275, 180];
  }
}

export function createPulse(canvas: HTMLCanvasElement, read: () => Levels, still = false, start: PulseMode = 'glow', detail: Detail = 'high'): PulseFx {
  const ctx = canvas.getContext('2d');
  const sparks: Spark[] = [];
  const rings: Ring[] = [];
  const bars = new Float32Array(BARS / 2);
  let art: HTMLCanvasElement[] = [];
  let base: HTMLCanvasElement | null = null;
  let soft: HTMLCanvasElement | null = null;
  const dotsN = 30;
  const lum = new Float32Array(dotsN * dotsN).fill(0.5);
  const mode = start;
  let hues: [number, number] = [275, 180];
  let side = 0;
  let radius = 0;
  let avg = 0.3;
  let prevBass = 0;
  let last = 0;
  let punch = 0;
  let flash = 0;
  let shake = 0;
  let glitch = 0;
  let spin = 0;
  let quiet = 1;
  let frame = 0;
  let drawn = -Infinity;
  const gap = 1000 / FPS[detail] - 4;
  let active = true;
  let painted = false;

  const fit = () => {
    const n = Math.round(Math.min(canvas.clientWidth, canvas.clientHeight) * Math.min(devicePixelRatio, 2) * SCALE[detail]);

    if (n && n !== side) {
      side = canvas.width = canvas.height = n;
      redraw();
    }
  };

  const redraw = () => {
    if (active) return;
    drawn = -Infinity;
    paint(0);
  };

  const watch = new ResizeObserver(() => fit());

  watch.observe(canvas);
  fit();

  const kick = (k: number, drop: boolean) => {
    punch = 1;
    shake = Math.max(shake, k);
    if (drop) flash = 1;
    if (k > 0.7 || drop) glitch = 1;
    const [h0, h1] = hues;

    rings.push({ r: radius, v: side * (0.8 + k * 0.7), life: 1, color: drop ? ACCENT : hsl(h0, 95, 66), w: side * 0.012 * (0.6 + k) });

    if (drop) {
      rings.push({ r: radius, v: side * 1.6, life: 1, color: hsl(h1, 95, 66), w: side * 0.02 });
      rings.push({ r: radius * 0.9, v: side * 0.5, life: 1, color: '#fff', w: side * 0.006 });
    }

    const n = still ? 8 : drop ? 110 : Math.round(16 + k * 30);

    for (let i = 0; i < n && sparks.length < 700; i++) {
      const a = Math.random() * TAU;
      const sp = side * (0.3 + Math.random() * 0.9) * (0.6 + k) * (drop ? 1.7 : 1);
      const roll = Math.random();

      sparks.push({
        x: Math.cos(a) * radius,
        y: Math.sin(a) * radius,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: 1,
        max: 0.5 + Math.random() * 0.8,
        size: side * (0.002 + Math.random() * 0.004),
        color: roll < 0.18 ? ACCENT : roll < 0.3 ? '#fff' : hsl(roll < 0.65 ? h0 : h1, 95, 60 + Math.random() * 20),
      });
    }
  };

  const smoothBars = (lv: Levels, dt: number) => {
    const half = BARS / 2;

    for (let i = 0; i < half; i++) {
      const at = Math.floor((i / half) * lv.bands.length * 0.82);
      const v = Math.min(1, lv.bands[at] ?? 0);
      const b = bars[i] ?? 0;

      bars[i] = v > b ? b + (v - b) * Math.min(1, dt * 22) : Math.max(v, b - dt * 1.6);
    }
  };

  const post = () => {
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    if (calm.has(mode)) {
      flash *= 0.3;
      glitch = 0;
    }

    if (!still && glitch > 0.12) {
      for (let k = 0; k < 4; k++) {
        const y = Math.random() * side;
        const h = side * (0.008 + Math.random() * 0.05);

        ctx.drawImage(canvas, 0, y, side, h, (Math.random() - 0.5) * side * 0.09 * glitch, y, side, h);
      }
    }

    if (!still && flash > 0.02) {
      ctx.fillStyle = hsl(hues[0], 100, 82, flash * 0.4);
      ctx.fillRect(0, 0, side, side);
    }

    ctx.globalCompositeOperation = 'source-over';
    const edge = ctx.createRadialGradient(side / 2, side / 2, side * 0.42, side / 2, side / 2, side * 0.74);

    edge.addColorStop(0, 'transparent');
    edge.addColorStop(1, 'rgb(8 6 14 / 0.85)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, side, side);
  };

  const vhs = (t: number, bass: number, mid: number, jx: number, jy: number) => {
    if (!ctx) return;
    const [h0, h1] = hues;
    const zoom = side * (1.04 + punch * 0.07 + bass * 0.03);
    const x0 = (side - zoom) / 2 + jx;
    const y0 = (side - zoom) / 2 + jy;
    const rows = 36;
    const rh = zoom / rows;
    const sh = 512 / rows;
    const off = still ? 0 : side * (0.004 + punch * 0.018 + glitch * 0.01);

    ctx.fillStyle = 'rgb(8 6 14)';
    ctx.fillRect(0, 0, side, side);
    ctx.globalCompositeOperation = 'lighter';

    if (art.length) {
      for (let r = 0; r < rows; r++) {
        const tear = glitch > 0.2 && Math.random() < 0.15 ? (Math.random() - 0.5) * side * 0.12 * glitch : 0;
        const wob = still ? 0 : Math.sin(r * 0.55 + t * 0.006) * side * 0.014 * mid + tear;

        art.forEach((layer, ch) => ctx.drawImage(layer, 0, r * sh, 512, sh, x0 + wob + (ch - 1) * off, y0 + r * rh, zoom, rh + 1));
      }
    }

    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgb(8 6 14 / ${Math.max(0.12, 0.45 - punch * 0.3)})`;
    ctx.fillRect(0, 0, side, side);
    const step = Math.max(3, Math.round(side / 170));

    ctx.fillStyle = 'rgb(0 0 0 / 0.22)';
    for (let y = 0; y < side; y += step) ctx.fillRect(0, y, side, step / 2);
    const roll = ((t * 0.00012) % 1.2) * side - side * 0.1;

    ctx.fillStyle = 'rgb(255 255 255 / 0.04)';
    ctx.fillRect(0, roll, side, side * 0.08);
    ctx.globalCompositeOperation = 'lighter';
    const half = BARS / 2;
    const bw = side / BARS;

    for (let j = 0; j < BARS; j++) {
      const i = j < half ? half - 1 - j : j - half;
      const v = bars[i] ?? 0;
      const h = side * (0.01 + v ** 1.4 * 0.34 * (1 + punch * 0.3));

      ctx.fillStyle = v > 0.7 ? ACCENT : hsl(h0 + (h1 - h0) * (i / half), 95, 60, 0.85);
      ctx.fillRect(j * bw + bw * 0.2, side - h, bw * 0.6, h);
    }

    ctx.globalCompositeOperation = 'source-over';
  };

  const bloom = (bass: number) => {
    if (!ctx) return;
    const c = side / 2;
    const [h0] = hues;

    ctx.fillStyle = 'rgb(12 11 16)';
    ctx.fillRect(0, 0, side, side);

    if (soft) {
      const s = side * (1.1 + punch * 0.12);

      ctx.globalAlpha = 0.3 + bass * 0.35 + punch * 0.2;
      ctx.drawImage(soft, c - s / 2, c - s / 2, s, s);
      ctx.globalAlpha = 1;
    }

    const w = side * 0.7 * (1 + punch * 0.035 + bass * 0.015);

    ctx.save();
    ctx.shadowColor = hsl(h0, 90, 55, 0.35 + punch * 0.45);
    ctx.shadowBlur = side * (0.05 + punch * 0.09);
    ctx.beginPath();
    ctx.roundRect(c - w / 2, c - w / 2, w, w, side * 0.018);
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(c - w / 2, c - w / 2, w, w, side * 0.018);
    ctx.clip();
    if (base) ctx.drawImage(base, c - w / 2, c - w / 2, w, w);
    ctx.restore();
  };

  const halo = (dt: number) => {
    if (!ctx) return;
    const c = side / 2;
    const [h0] = hues;
    const r = side * 0.29 * (1 + punch * 0.03);
    const half = BARS / 2;
    const r0 = r + side * 0.035;
    const pts = 144;

    ctx.fillStyle = 'rgb(12 11 16)';
    ctx.fillRect(0, 0, side, side);
    ctx.translate(c, c);
    ctx.save();
    ctx.rotate(spin * 0.05);
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.clip();
    if (base) ctx.drawImage(base, -r, -r, r * 2, r * 2);
    ctx.restore();
    ctx.beginPath();

    for (let k = 0; k <= pts; k++) {
      const j = Math.floor((k % pts) / (pts / BARS));
      const i = j < half ? j : BARS - 1 - j;
      const a = (k / pts) * TAU - TAU / 4;
      const rr = r0 + (bars[i] ?? 0) ** 1.6 * side * 0.07 + punch * side * 0.008;

      if (k) ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }

    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgb(255 255 255 / 0.85)';
    ctx.lineWidth = Math.max(1, side * 0.0022);
    ctx.stroke();

    for (let i = rings.length - 1; i >= 0; i--) {
      const g = rings[i];

      if (!g) continue;

      g.r += g.v * dt * 0.35;
      g.life -= dt * 1.4;

      if (g.life <= 0) {
        rings.splice(i, 1);
        continue;
      }

      ctx.strokeStyle = `rgb(255 255 255 / ${g.life * 0.35})`;
      ctx.lineWidth = Math.max(1, side * 0.0015);
      ctx.beginPath();
      ctx.arc(0, 0, g.r + side * 0.04, 0, TAU);
      ctx.stroke();
    }

    sparks.length = 0;
    ctx.fillStyle = ACCENT;
    ctx.beginPath();
    ctx.arc(Math.cos(spin * 0.6) * (r0 + side * 0.09), Math.sin(spin * 0.6) * (r0 + side * 0.09), side * 0.006, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = hsl(h0, 90, 70);
    ctx.beginPath();
    ctx.arc(Math.cos(spin * 0.6 + Math.PI) * (r0 + side * 0.09), Math.sin(spin * 0.6 + Math.PI) * (r0 + side * 0.09), side * 0.004, 0, TAU);
    ctx.fill();
    ctx.globalAlpha = 1;
  };

  const dots = (t: number, bass: number) => {
    if (!ctx) return;
    const [h0] = hues;
    const span = side * 0.84;
    const cell = span / dotsN;
    const o = (side - span) / 2 + cell / 2;
    const wave = ((t - last) / 1000) * side * 0.9;
    const band = side * 0.06;

    ctx.fillStyle = 'rgb(12 11 16)';
    ctx.fillRect(0, 0, side, side);

    for (let y = 0; y < dotsN; y++) {
      for (let x = 0; x < dotsN; x++) {
        const px = o + x * cell;
        const py = o + y * cell;
        const d = Math.hypot(px - side / 2, py - side / 2);
        const crest = still ? 0 : Math.exp(-(((d - wave) / band) ** 2)) * Math.min(1, punch * 3);
        const v = lum[y * dotsN + x] ?? 0.5;
        const rad = cell * 0.5 * (0.12 + v * 0.8) * (0.8 + bass * 0.3 + crest * 0.6);

        ctx.fillStyle = crest > 0.3 ? hsl(h0, 95, 70) : `rgb(255 255 255 / ${0.35 + v * 0.6})`;
        ctx.beginPath();
        ctx.arc(px, py, Math.max(0.5, Math.min(cell * 0.55, rad)), 0, TAU);
        ctx.fill();
      }
    }

    sparks.length = 0;
    rings.length = 0;
  };

  const inside = (r: number) => Math.min(1, (side * 0.46 - r) / (side * 0.08));

  const draw = (t: number) => {
    if (!active) {
      frame = 0;

      return;
    }

    frame = requestAnimationFrame(draw);
    paint(t);
  };

  const paint = (t: number) => {
    if (!ctx || t - drawn < gap) return;
    painted = true;
    const dt = Math.min(0.05, (t - drawn) / 1000);

    drawn = t;
    if (!side) return;
    const lv = read();
    const bass = Math.min(1, lv.bass);
    const mid = Math.min(1, lv.mid);
    const high = Math.min(1, lv.high);
    const flux = bass - prevBass;

    prevBass = bass;

    if (flux > 0.045 && bass > 0.3 && bass > avg * 1.04 && t - last > 150) {
      last = t;
      kick(Math.max(0.25, Math.min(1, (bass - avg) * 2.5 + flux * 3)), quiet > 0.85);
    }

    avg += (bass - avg) * dt * 1.5;
    quiet = bass < 0.3 ? Math.min(1, quiet + dt / 1.2) : Math.max(0, quiet - dt * 3);
    punch *= Math.exp(-dt * 7);
    flash *= Math.exp(-dt * 4.5);
    shake *= Math.exp(-dt * 11);
    glitch *= Math.exp(-dt * 8);
    spin += dt * (0.12 + mid * 0.7);

    const [h0, h1] = hues;
    const c = side / 2;
    const jolt = still ? 0 : shake * side * 0.022;
    const jx = (Math.random() - 0.5) * jolt;
    const jy = (Math.random() - 0.5) * jolt;

    smoothBars(lv, dt);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;

    if (mode !== 'disc') {
      if (mode === 'vhs') vhs(t, bass, mid, jx, jy);
      else if (mode === 'glow') bloom(bass);
      else if (mode === 'halo') halo(dt);
      else dots(t, bass);
      post();

      return;
    }

    radius = side * 0.265 * (1 + punch * 0.08 + Math.sin(t / 900) * 0.006);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = `rgb(8 6 14 / ${still ? 1 : 0.34})`;
    ctx.fillRect(0, 0, side, side);
    ctx.translate(c + jx, c + jy);

    const glow = ctx.createRadialGradient(0, 0, radius * 0.7, 0, 0, side * 0.72);

    glow.addColorStop(0, hsl(h0, 90, 50, 0.1 + bass * 0.2 + punch * 0.12));
    glow.addColorStop(0.45, hsl(h1, 90, 40, 0.03 + mid * 0.08));
    glow.addColorStop(1, 'transparent');
    ctx.fillStyle = glow;
    ctx.fillRect(-c, -c, side, side);
    ctx.globalCompositeOperation = 'lighter';

    for (let i = rings.length - 1; i >= 0; i--) {
      const g = rings[i];

      if (!g) continue;

      g.r += g.v * dt;
      g.v *= Math.exp(-dt * 1.6);
      g.life -= dt * 1.15;
      const room = inside(g.r + g.w);

      if (g.life <= 0 || room <= 0) {
        rings.splice(i, 1);
        continue;
      }

      ctx.globalAlpha = g.life * g.life * room;
      ctx.strokeStyle = g.color;
      ctx.lineWidth = g.w * g.life;
      ctx.beginPath();
      ctx.arc(0, 0, g.r, 0, TAU);
      ctx.stroke();
    }

    const half = BARS / 2;
    const r0 = radius + side * 0.022;

    ctx.lineCap = 'round';
    ctx.lineWidth = ((TAU * r0) / BARS) * 0.5;

    for (let j = 0; j < BARS; j++) {
      const i = j < half ? j : BARS - 1 - j;
      const v = bars[i] ?? 0;
      const a = j * (TAU / BARS) - TAU / 4 + spin * 0.25;
      const len = Math.min(side * 0.43 - r0, side * (0.008 + v ** 1.5 * 0.19 * (1 + punch * 0.35)));
      const cos = Math.cos(a);
      const sin = Math.sin(a);

      ctx.globalAlpha = 0.55 + v * 0.45;
      ctx.strokeStyle = hsl(h0 + (h1 - h0) * (i / half), 95, 55 + v * 25);
      ctx.beginPath();
      ctx.moveTo(cos * r0, sin * r0);
      ctx.lineTo(cos * (r0 + len), sin * (r0 + len));
      ctx.stroke();

      if (v > 0.62) {
        ctx.fillStyle = ACCENT;
        ctx.beginPath();
        ctx.arc(cos * (r0 + len + side * 0.012), sin * (r0 + len + side * 0.012), side * 0.0035, 0, TAU);
        ctx.fill();
      }
    }

    if (!still && Math.random() < high * dt * 40) {
      const a = Math.random() * TAU;
      const rr = radius + side * (0.05 + Math.random() * 0.18);

      sparks.push({
        x: Math.cos(a) * rr,
        y: Math.sin(a) * rr,
        vx: -Math.sin(a) * side * 0.25,
        vy: Math.cos(a) * side * 0.25,
        life: 1,
        max: 0.4,
        size: side * 0.003,
        color: '#fff',
      });
    }

    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i];

      if (!s) continue;

      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vx *= Math.exp(-dt * 1.9);
      s.vy *= Math.exp(-dt * 1.9);
      s.life -= dt / s.max;
      const room = inside(Math.hypot(s.x, s.y));

      if (s.life <= 0 || room <= 0) {
        sparks.splice(i, 1);
        continue;
      }

      ctx.globalAlpha = s.life * room;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.size * (0.4 + s.life);
      ctx.beginPath();
      ctx.moveTo(s.x - s.vx * 0.045, s.y - s.vy * 0.045);
      ctx.lineTo(s.x, s.y);
      ctx.stroke();
    }

    ctx.globalAlpha = 1;
    ctx.save();
    ctx.rotate(spin * 0.18);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.clip();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#000';
    ctx.fillRect(-radius, -radius, radius * 2, radius * 2);

    const [red, green, blue] = art;

    if (red && green && blue) {
      const off = still ? 0 : punch * side * 0.016 + glitch * side * 0.012;
      const d = radius * 2;

      ctx.globalCompositeOperation = 'lighter';
      ctx.drawImage(red, -radius - off, -radius, d, d);
      ctx.drawImage(green, -radius, -radius + off * 0.4, d, d);
      ctx.drawImage(blue, -radius + off, -radius, d, d);
    }

    ctx.globalCompositeOperation = 'source-over';
    const shade = ctx.createRadialGradient(0, 0, radius * 0.55, 0, 0, radius);

    shade.addColorStop(0, 'transparent');
    shade.addColorStop(1, 'rgb(0 0 0 / 0.5)');
    ctx.fillStyle = shade;
    ctx.fillRect(-radius, -radius, radius * 2, radius * 2);
    ctx.fillStyle = 'rgb(8 6 14 / 0.92)';
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.075, 0, TAU);
    ctx.fill();
    ctx.restore();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.25 + punch * 0.75;
    ctx.strokeStyle = hsl(h0, 95, 70);
    ctx.lineWidth = side * 0.004;
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, TAU);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    post();
  };

  frame = requestAnimationFrame(draw);

  return {
    setArt: (src) => {
      art = [0, 1, 2].map((ch) => tint(src, 512, ch));
      base = copy(src, 512);
      soft = [24, 48, 96, 192].reduce<HTMLCanvasElement>((c, n) => copy(c, n), copy(src, 12));

      try {
        const d = copy(src, dotsN).getContext('2d')?.getImageData(0, 0, dotsN, dotsN).data;

        if (d) for (let i = 0; i < lum.length; i++) lum[i] = ((d[i * 4] ?? 0) * 0.3 + (d[i * 4 + 1] ?? 0) * 0.59 + (d[i * 4 + 2] ?? 0) * 0.11) / 255;
      } catch {
        lum.fill(0.5);
      }

      hues = palette(src);
      redraw();
    },
    clearArt: () => {
      art = [];
      base = soft = null;
      lum.fill(0.5);
      hues = [275, 180];
      redraw();
    },
    setActive: (on) => {
      active = on;
      drawn = -Infinity;

      if (!on) {
        cancelAnimationFrame(frame);
        frame = 0;
        if (!painted) redraw();
      } else if (!frame) frame = requestAnimationFrame(draw);
    },
    burst: () => {
      fit();
      radius = side * 0.265;
      if (side) kick(1, true);
    },
    destroy: () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
    },
  };
}
