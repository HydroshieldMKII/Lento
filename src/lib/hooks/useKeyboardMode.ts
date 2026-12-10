import { useEffect } from 'react';

export function useKeyboardMode() {
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
      document.body.classList.add('keys');
    };

    const pointerdown = () => document.body.classList.remove('keys');

    addEventListener('keydown', keydown);
    addEventListener('pointerdown', pointerdown);

    return () => {
      removeEventListener('keydown', keydown);
      removeEventListener('pointerdown', pointerdown);
      document.body.classList.remove('keys');
    };
  }, []);
}
