import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';

export type Anchor = { anchor: () => number; scrollTo: (i: number) => void };

export const AnchorContext = createContext<RefObject<Anchor | null> | null>(null);

export function useScrollAnchor(registration: Anchor | null) {
  const slotRef = useContext(AnchorContext);

  useLayoutEffect(() => {
    if (!slotRef || !registration) return;
    slotRef.current = registration;
    const due = waiting.get(slotRef);

    if (due != null) {
      waiting.delete(slotRef);
      registration.scrollTo(due);
    }

    return () => {
      if (slotRef.current === registration) slotRef.current = null;
    };
  }, [slotRef, registration]);
}

export function anchorOf(main: HTMLElement, list: Anchor | null) {
  if (!main.scrollTop) return 0;

  return list?.anchor() ?? 0;
}

const waiting = new WeakMap<object, number>();

export function scrollToAnchor(main: HTMLElement, anchor: number, slot: { current: Anchor | null } | null, px = 0) {
  const list = slot?.current ?? null;

  if (slot) waiting.delete(slot);
  if (anchor > 0 && list) list.scrollTo(anchor);
  else main.scrollTop = anchor === 0 ? px : 0;
  if (anchor > 0 && !list && slot) waiting.set(slot, anchor);
}

export function forgetAnchor(slot: object | null) {
  if (slot) waiting.delete(slot);
}
