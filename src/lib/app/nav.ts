import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react';
import type { Loaded, Route } from '../api';
import { libraryKey, libraryQuery, viewOf } from './library';
import { useApp, useAppStore } from './provider';
import { AnchorContext, anchorOf, forgetAnchor, scrollToAnchor } from './scroll';
import { titleOf, type Root, type Snap } from './store';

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
  const restoreAnchor = useRef<Pick<Snap, 'anchor' | 'px'> | null>(null);
  const focusFor = useRef<number | null>(null);

  const navigation = useMemo(() => {
    const focusTop = () => {
      const { page, route } = app.getState();

      (page === 'library' && 'search' in route ? searchRef.current : headingRef.current)?.focus();
    };

    const here = () => {
      const { held, route } = app.getState();
      const anchor = held ?? (mainRef.current ? anchorOf(mainRef.current, anchorRef?.current ?? null) : 0);

      return {
        anchor,
        px: held == null ? (mainRef.current?.scrollTop ?? 0) : 0,
        title: client.getQueryData<Loaded>(libraryKey(route))?.title ?? titleOf(route),
      };
    };

    return {
      headingRef,
      searchRef,
      focusTop,
      go: (route: Route) => app.getState().go(route, here()),
      back: () => void (restoreAnchor.current = app.getState().back(here()) ?? null),
      forward: () => void (restoreAnchor.current = app.getState().forward(here()) ?? null),
      nav: (k: Root) => void (restoreAnchor.current = { anchor: app.getState().nav(k, here().anchor) }),
      openNow: () => app.getState().openNow(here().anchor),
    };
  }, [app, client, mainRef, headingRef, anchorRef]);

  useEffect(
    () =>
      app.subscribe((s, p) => {
        if (s.navId !== p.navId || s.sort !== p.sort || s.gridQuery !== p.gridQuery) forgetAnchor(anchorRef);
      }),
    [app, anchorRef],
  );

  useLayoutEffect(() => {
    const main = mainRef.current;

    if (navKind === 'restore') {
      const to = restoreAnchor.current;

      if (main) scrollToAnchor(main, to?.anchor ?? 0, anchorRef, to?.px);
      const { nowOpen, route } = app.getState();

      if (!nowOpen) ('search' in route ? searchRef.current : headingRef.current)?.focus({ preventScroll: true });
    } else {
      forgetAnchor(anchorRef);
      if (navKind === 'page') navigation.focusTop();
      else if (main) main.scrollTop = 0;
    }

    focusFor.current = navKind === 'open' ? navId : null;
  }, [navId, navKind, app, mainRef, headingRef, navigation, anchorRef]);

  useEffect(() => {
    if (focusFor.current !== navId || loading) return;
    focusFor.current = null;
    if (app.getState().page === 'library') navigation.focusTop();
  }, [navId, loading, app, navigation]);

  return navigation;
}
