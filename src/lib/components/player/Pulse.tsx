import { useEffect, useRef } from 'react';
import { createPulse, type Detail, type Levels, type PulseFx, type PulseMode } from '../../pulse';
import { reduced } from '../../ui';

type Props = {
  src?: string | undefined;
  levels: () => Levels;
  mode: PulseMode;
  detail: Detail;
  active: boolean;
};

export default function Pulse({ src, levels, mode, detail, active }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const read = useRef(levels);
  const fx = useRef<PulseFx | null>(null);
  const first = useRef({ mode, detail });

  useEffect(() => {
    read.current = levels;
  }, [levels]);

  useEffect(() => {
    const el = canvas.current;

    if (!el) return;
    const p = createPulse(el, () => read.current(), reduced(), first.current.mode, first.current.detail);

    fx.current = p;
    p.burst();

    return () => p.destroy();
  }, []);

  useEffect(() => {
    fx.current?.setActive(active);
  }, [active]);

  useEffect(() => {
    if (!src) {
      fx.current?.clearArt();

      return;
    }

    let stale = false;

    const load = (cors: boolean): Promise<void> => {
      const img = new Image();

      if (cors) img.crossOrigin = 'anonymous';
      img.src = src;

      return img.decode().then(
        () => {
          if (!stale) fx.current?.setArt(img);
        },
        () => {
          if (cors) return load(false);
          if (!stale) fx.current?.clearArt();
        },
      );
    };

    void load(true);

    return () => {
      stale = true;
    };
  }, [src]);

  return <canvas className="pulse" ref={canvas} aria-hidden="true" />;
}
