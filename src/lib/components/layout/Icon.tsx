export type Shape =
  | { d: string }
  | { cx: number; cy: number; r: number }
  | { x: number | string; y: number | string; width: number | string; height: number | string; rx: number | string };

const marks = {
  play: [{ d: 'M8 5.3v13.4a1 1 0 0 0 1.5.86l11-6.7a1 1 0 0 0 0-1.72l-11-6.7A1 1 0 0 0 8 5.3z' }],
  more: [
    { cx: 5, cy: 12, r: 1.8 },
    { cx: 12, cy: 12, r: 1.8 },
    { cx: 19, cy: 12, r: 1.8 },
  ],
  close: [{ d: 'M18 6 6 18M6 6l12 12' }],
  check: [{ d: 'M20 6 9 17l-5-5' }],
  note: [{ d: 'M9 18V5l12-2v13' }, { cx: 6, cy: 18, r: 3 }, { cx: 18, cy: 16, r: 3 }],
  clock: [{ cx: 12, cy: 12, r: 9 }, { d: 'M12 7v5l3 2' }],
  up: [{ d: 'm6 15 6-6 6 6' }],
  down: [{ d: 'm6 9 6 6 6-6' }],
  shrink: [{ d: 'M9 3v6H3M15 3v6h6M9 21v-6H3M15 21v-6h6' }],
  back: [{ d: 'M15 18l-6-6 6-6' }],
  shuffle: [{ d: 'M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5' }],
  prev: [{ x: 5, y: 5, width: 2.2, height: 14, rx: 1 }, { d: 'M19 5.8v12.4a1 1 0 0 1-1.5.9L8.6 12.9a1 1 0 0 1 0-1.8l8.9-6.2a1 1 0 0 1 1.5.9z' }],
  next: [{ x: 16.8, y: 5, width: 2.2, height: 14, rx: 1 }, { d: 'M5 5.8v12.4a1 1 0 0 0 1.5.9l8.9-6.2a1 1 0 0 0 0-1.8L6.5 4.9A1 1 0 0 0 5 5.8z' }],
  pause: [
    { x: 6, y: 4.5, width: 4, height: 15, rx: 1.2 },
    { x: 14, y: 4.5, width: 4, height: 15, rx: 1.2 },
  ],
  repeat: [{ d: 'm17 2 4 4-4 4' }, { d: 'M3 11v-1a4 4 0 0 1 4-4h14' }, { d: 'm7 22-4-4 4-4' }, { d: 'M21 13v1a4 4 0 0 1-4 4H3' }],
  queue: [{ d: 'M3 6h13M3 12h13M3 18h9' }, { d: 'M17 14v6l4-3z' }],
  muted: [{ d: 'M11 5 6 9H3v6h3l5 4z' }, { d: 'm16 9 6 6M22 9l-6 6' }],
  volume: [{ d: 'M11 5 6 9H3v6h3l5 4z' }, { d: 'M15.5 8.5a5 5 0 0 1 0 7' }, { d: 'M18.5 5.5a9 9 0 0 1 0 13' }],
  gear: [
    { cx: 12, cy: 12, r: 3 },
    {
      d: 'M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
    },
  ],
} satisfies Record<string, Shape[]>;

const solid = new Set<string>(['play', 'more', 'prev', 'next', 'pause']);

type Props = { name?: keyof typeof marks; shapes?: Shape[]; className?: string };

export default function Icon({ name, shapes, className }: Props) {
  const drawn = shapes ?? (name ? marks[name] : []);
  const classes = [name && solid.has(name) && 'solid', className].filter(Boolean).join(' ');

  return (
    <svg className={classes || undefined} viewBox="0 0 24 24" aria-hidden="true">
      {drawn.map((s, i) => ('d' in s ? <path key={i} d={s.d} /> : 'r' in s ? <circle key={i} cx={s.cx} cy={s.cy} r={s.r} /> : <rect key={i} {...s} />))}
    </svg>
  );
}
