export type Shape = { d: string } | { cx: number; cy: number; r: number };

const marks: Record<'play' | 'more' | 'close', Shape[]> = {
  play: [{ d: 'M8 5.3v13.4a1 1 0 0 0 1.5.86l11-6.7a1 1 0 0 0 0-1.72l-11-6.7A1 1 0 0 0 8 5.3z' }],
  more: [
    { cx: 5, cy: 12, r: 1.8 },
    { cx: 12, cy: 12, r: 1.8 },
    { cx: 19, cy: 12, r: 1.8 },
  ],
  close: [{ d: 'M18 6 6 18M6 6l12 12' }],
};

type Props = { name?: keyof typeof marks; shapes?: Shape[]; className?: string };

export default function Icon({ name, shapes, className }: Props) {
  const drawn = shapes ?? (name ? marks[name] : []);
  const classes = [name && name !== 'close' && 'solid', className].filter(Boolean).join(' ');
  return (
    <svg className={classes || undefined} viewBox="0 0 24 24" aria-hidden="true">
      {drawn.map((s, i) => ('d' in s ? <path key={i} d={s.d} /> : <circle key={i} cx={s.cx} cy={s.cy} r={s.r} />))}
    </svg>
  );
}
