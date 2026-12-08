import { useEffect, useRef } from 'react';

export function useKeyboardMode() {
  const keyFocus = useRef(false);

  useEffect(() => {
    let tabbed = false;

    const keydown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return;
      tabbed = true;
      document.body.classList.add('keys');
    };

    const focusin = () => {
      keyFocus.current = tabbed;
      tabbed = false;
    };

    const pointerdown = () => {
      tabbed = false;
      document.body.classList.remove('keys');
    };

    addEventListener('keydown', keydown);
    addEventListener('focusin', focusin);
    addEventListener('pointerdown', pointerdown);

    return () => {
      removeEventListener('keydown', keydown);
      removeEventListener('focusin', focusin);
      removeEventListener('pointerdown', pointerdown);
      document.body.classList.remove('keys');
    };
  }, []);

  return keyFocus;
}
