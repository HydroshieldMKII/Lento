import { useEffect, useRef, type MouseEvent, type ReactNode } from 'react';

type Props = { title: string; onclose: () => void; children: ReactNode; closing?: boolean };

export default function Dialog({ title, onclose, children, closing = false }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOn = useRef<EventTarget | null>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;

    ref.current?.showModal();
    ref.current?.querySelector('input')?.select();

    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const outside = (e: MouseEvent<HTMLDialogElement>) => {
    const r = e.currentTarget.getBoundingClientRect();

    if (
      e.target === e.currentTarget &&
      pressedOn.current === e.currentTarget &&
      r.width > 0 &&
      (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    ) {
      onclose();
    }
  };

  return (
    <dialog
      className={closing ? 'dialog closing' : 'dialog'}
      ref={ref}
      aria-labelledby="dialog-title"
      inert={closing}
      onCancel={(e) => {
        e.preventDefault();
        onclose();
      }}
      onClose={onclose}
      onPointerDown={(e) => (pressedOn.current = e.target)}
      onClick={outside}
    >
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}
