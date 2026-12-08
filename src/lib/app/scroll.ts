import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';

export type Anchor = { anchor: () => number; scrollTo: (i: number) => void };

export const AnchorContext = createContext<RefObject<Anchor | null> | null>(null);

export function useScrollAnchor(registration: Anchor | null) {
  const slotRef = useContext(AnchorContext);

  useLayoutEffect(() => {
    if (!slotRef || !registration) return;
    slotRef.current = registration;

    return () => {
      if (slotRef.current === registration) slotRef.current = null;
    };
  }, [slotRef, registration]);
}

export function anchorOf(main: HTMLElement, gridQuery: string, list: Anchor | null) {
  if (!main.scrollTop) return 0;
  if (gridQuery.trim()) return -1;

  return list?.anchor() ?? 0;
}

export function scrollToAnchor(main: HTMLElement, anchor: number, list: Anchor | null) {
  if (anchor > 0 && list) list.scrollTo(anchor);
  else main.scrollTop = 0;
}
