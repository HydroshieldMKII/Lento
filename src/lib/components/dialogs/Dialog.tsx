import { useEffect, useRef, type ReactNode } from 'react';

type Props = { title: string; onclose: () => void; children: ReactNode };

export default function Dialog({ title, onclose, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;

    ref.current?.showModal();
    ref.current?.querySelector('input')?.select();

    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  return (
    <dialog className="dialog" ref={ref} aria-labelledby="dialog-title" onClose={onclose}>
      <h2 id="dialog-title">{title}</h2>
      {children}
    </dialog>
  );
}
