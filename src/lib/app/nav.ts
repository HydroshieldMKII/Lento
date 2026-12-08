import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import type { Loaded, Route } from '../api';
import { libraryKey, libraryQuery, viewOf } from './library';
import { useApp, useAppStore } from './provider';
import { AnchorContext, anchorOf, scrollToAnchor } from './scroll';
import { titleOf } from './store';

export function useLibrary() {
  const route = useApp((s) => s.route);
  const cfg = useApp((s) => s.cfg);

  return viewOf(useQuery(libraryQuery(route, cfg)), route);
}

export type Navigation = ReturnType<typeof useNavigation>;

export function useNavigation(mainRef: RefObject<HTMLElement | null>, headingRef: RefObject<HTMLHeadingElement | null>, loading: boolean) {
  const app = useAppStore();
  const client = useQueryClient();
  const navId = useApp((s) => s.navId);
  const navKind = useApp((s) => s.navKind);
  const searchRef = useRef<HTMLInputElement>(null);
  const anchorRef = useContext(AnchorContext);
  const restoreAnchor = useRef(0);
  const focusFor = useRef<number | null>(null);

  const navigation = useMemo(() => {
    const focusTop = () => {
      const { page, route } = app.getState();

      (page === 'library' && 'search' in route ? searchRef.current : headingRef.current)?.focus();
    };

    const here = () => {
      const { held, gridQuery, route } = app.getState();
      const anchor = held ?? (mainRef.current ? anchorOf(mainRef.current, gridQuery, anchorRef?.current ?? null) : 0);

      return { anchor, title: client.getQueryData<Loaded>(libraryKey(route))?.title ?? titleOf(route) };
    };

    return {
      headingRef,
      searchRef,
      focusTop,
      go: (route: Route) => app.getState().go(route, here()),
      back: () => void (restoreAnchor.current = app.getState().back(here())?.anchor ?? 0),
      forward: () => void (restoreAnchor.current = app.getState().forward(here())?.anchor ?? 0),
      openNow: () => app.getState().openNow(here().anchor),
    };
  }, [app, client, mainRef, headingRef, anchorRef]);

  useLayoutEffect(() => {
    const main = mainRef.current;

    if (navKind === 'restore') {
      if (main) scrollToAnchor(main, restoreAnchor.current, anchorRef?.current ?? null);
      if (!app.getState().nowOpen) headingRef.current?.focus({ preventScroll: true });
    } else if (navKind === 'page') navigation.focusTop();
    else if (main) main.scrollTop = 0;
    focusFor.current = navKind === 'open' ? navId : null;
  }, [navId, navKind, app, mainRef, headingRef, navigation, anchorRef]);

  useEffect(() => {
    if (focusFor.current !== navId || loading) return;
    focusFor.current = null;
    if (app.getState().page === 'library') navigation.focusTop();
  }, [navId, loading, app, navigation]);

  return navigation;
}
