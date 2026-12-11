import { useEffect } from 'react';

export function useNoContextMenu() {
  useEffect(() => {
    if (import.meta.env.DEV) return;

    const block = (e: MouseEvent) => {
      if (!(e.target instanceof Element && e.target.closest('input:not([type=range], [type=checkbox]), textarea, .signin-url'))) e.preventDefault();
    };

    addEventListener('contextmenu', block);

    return () => removeEventListener('contextmenu', block);
  }, []);
}
