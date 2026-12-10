import { memo, useEffect, useState, type CSSProperties } from 'react';
import { coverSrc } from '../../api';
import { useShared } from '../../app/context';
import { reduced } from '../../ui';
import Icon from './Icon';

type Props = { path?: string | undefined; px: 104 | 328 | 480 | 640; id?: string; fade?: number };

const still = reduced();

function Art({ path, px, id, fade = 0 }: Props) {
  const { served } = useShared();
  const src = path && served ? coverSrc(served, path, px) : null;
  const [leaving, setLeaving] = useState<string | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const [current, setCurrent] = useState(src);

  if (current !== src) {
    setCurrent(src);
    setBroken((b) => b.filter((x) => x === current));
    setLeaving(fade && !still ? current : null);
  }

  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => setLeaving(null), src ? fade * 2 : fade);

    return () => clearTimeout(id);
  }, [leaving, src, fade]);

  const missing = !src || broken.includes(src);
  const style = fade ? ({ '--fade': `${fade}ms` } as CSSProperties) : undefined;
  const layers = [leaving === src ? null : leaving, src].filter((s): s is string => Boolean(s) && !broken.includes(s ?? ''));

  return (
    <span className="art" id={id}>
      <Icon name="note" />
      {layers.map((s) => (
        <img
          key={s}
          alt=""
          draggable={false}
          loading="lazy"
          decoding="async"
          src={s}
          ref={(el) => {
            if (fade && el?.complete && src === s) el.classList.add('shown');
          }}
          className={fade > 0 ? (s === leaving && missing ? 'fading out' : 'fading') : undefined}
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

export default memo(Art);
