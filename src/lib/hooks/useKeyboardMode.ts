import { useEffect } from 'react';

export function useKeyboardMode() {
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (!['Tab', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) || e.ctrlKey || e.metaKey) return;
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
