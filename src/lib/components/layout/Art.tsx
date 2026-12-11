import { ms } from '../../ui';
import { memo, useEffect, useRef, useState, type CSSProperties } from 'react';
import { coverSrc } from '../../api';
import { useShared } from '../../app/context';
import Icon from './Icon';

const SLOW = 8000;
const RETRY = 5000;

type Props = { path?: string | undefined; px: 104 | 328 | 480 | 640; id?: string; fade?: number };

function Art({ path, px, id, fade = ms('--medium', 200) }: Props) {
  const { served } = useShared();
  const src = path && served ? coverSrc(served, path, px) : null;
  const [leaving, setLeaving] = useState<string | null>(null);
  const [broken, setBroken] = useState<string[]>([]);
  const [current, setCurrent] = useState(src);
  const [loaded, setLoaded] = useState<string | null>(null);
  const retried = useRef(new Set<string>());

  if (current !== src) {
    setCurrent(src);
    setBroken((b) => b.filter((x) => x === current));
    setLeaving(fade ? (current === loaded ? current : leaving) : null);
  }

  useEffect(() => {
    if (!leaving) return;
    const id = setTimeout(() => setLeaving(null), !src ? fade : loaded === src ? fade * 2 : SLOW);

    return () => clearTimeout(id);
  }, [leaving, src, fade, loaded]);

  useEffect(() => {
    const again = broken.filter((s) => !retried.current.has(s));

    if (!again.length) return;

    const id = setTimeout(() => {
      again.forEach((s) => retried.current.add(s));
      setBroken((b) => b.filter((s) => !again.includes(s)));
    }, RETRY);

    return () => clearTimeout(id);
  }, [broken]);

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
            if (!fade || !el?.complete || src !== s) return;
            if (leaving) requestAnimationFrame(() => el.classList.add('shown'));
            else el.classList.add('shown');
          }}
          className={fade > 0 ? (s === leaving && missing ? 'fading out' : 'fading') : undefined}
          style={style}
          onLoad={(e) => {
            if (fade) e.currentTarget.classList.add('shown');
            setLoaded(s);
          }}
          onError={() => setBroken((b) => [...b, s])}
        />
      ))}
    </span>
  );
}

export default memo(Art);
