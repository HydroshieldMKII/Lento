import { useEffect, useState, type CSSProperties } from 'react';
import { coverSrc } from '../../api';
import { useShared } from '../../app/context';
import { reduced } from '../../ui';

type Props = { path?: string | undefined; px: 104 | 328 | 480 | 640; id?: string; fade?: number };

const still = reduced();

export default function Art({ path, px, id, fade = 0 }: Props) {
  const { served } = useShared();
  const src = path && served ? coverSrc(served, path, px) : null;
  const [current, setCurrent] = useState(src);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [broken, setBroken] = useState<string[]>([]);

  if (src !== current) {
    setLeaving(fade && !still ? current : null);
    setCurrent(src);
  }

  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => setLeaving(null), fade * 2);
    return () => clearTimeout(id);
  }, [leaving, fade]);

  const style = fade ? ({ '--fade': `${fade}ms` } as CSSProperties) : undefined;
  const layers = [leaving, current].filter((s): s is string => Boolean(s) && !broken.includes(s ?? ''));

  return (
    <span className="art" id={id}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M9 18V5l12-2v13" />
        <circle cx="6" cy="18" r="3" />
        <circle cx="18" cy="16" r="3" />
      </svg>
      {layers.map((s) => (
        <img
          key={s}
          alt=""
          loading="lazy"
          decoding="async"
          src={s}
          className={fade > 0 ? 'fading' : undefined}
          style={style}
          onLoad={(e) => {
            if (fade) e.currentTarget.classList.add('shown');
          }}
          onError={() => setBroken((b) => [...b, s])}
        />
      ))}
    </span>
  );
}
