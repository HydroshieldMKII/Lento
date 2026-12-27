import { invoke } from '@tauri-apps/api/core';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { routeKey, sortTracks, type CardSort, type Cfg } from '../../api';
import { createActions } from '../../app/actions';
import { SharedContext } from '../../app/context';
import { useLibrary, useNavigation } from '../../app/nav';
import { useApp, useAppStore, usePlayerStore } from '../../app/provider';
import type { AppStore } from '../../app/store';
import { useFullscreen } from '../../hooks/useFullscreen';
import { useKeyboardMode } from '../../hooks/useKeyboardMode';
import { useLinger } from '../../hooks/useLinger';
import { useMouseBackForward } from '../../hooks/useMouseBackForward';
import { useNoContextMenu } from '../../hooks/useNoContextMenu';
import { useShortcuts } from '../../hooks/useShortcuts';
import { usePlayerSync } from '../../player/sync';
import { readPref, writePref, type Grid } from '../../prefs';
import { easing, ms } from '../../ui';
import PlaylistDialogs from '../dialogs/PlaylistDialogs';
import Content from '../library/Content';
import PlayerArea from '../player/PlayerArea';
import Header from './Header';
import Menu from './Menu';
import Sidebar from './Sidebar';

function useServed() {
  const cfg = useApp((state) => state.cfg);
  const [served, setServed] = useState<Cfg | null>(null);

  useEffect(() => {
    if (!cfg) return;
    let stale = false;

    invoke('set_server', { url: cfg.url, token: cfg.token }).then(
      () => !stale && setServed(cfg),
      () => {},
    );

    return () => {
      stale = true;
    };
  }, [cfg]);

  return useMemo(() => ({ cfg, served }), [cfg, served]);
}

function useMountEffects(
  app: AppStore,
  main: RefObject<HTMLElement | null>,
  heading: RefObject<HTMLHeadingElement | null>,
  setScrolled: (on: boolean) => void,
) {
  useEffect(() => {
    heading.current?.focus();
    if (!app.getState().cfg) app.getState().showPage('settings');

    const seen = new IntersectionObserver(
      ([entry]) => {
        if (entry) setScrolled(!entry.isIntersecting);
      },
      { root: main.current, rootMargin: '-48px 0px 0px 0px' },
    );

    if (heading.current) seen.observe(heading.current);

    return () => seen.disconnect();
  }, [app, main, heading, setScrolled]);
}

function useCardSort() {
  const [cardSort, setCardSort] = useState<Record<Grid, CardSort>>(() => ({
    grid: readPref('sort:grid'),
    artists: readPref('sort:artists'),
    albums: readPref('sort:albums'),
  }));

  const setSort = (grid: Grid, sort: CardSort) => {
    setCardSort((previous) => ({ ...previous, [grid]: sort }));
    writePref(`sort:${grid}`, sort);
  };

  return [cardSort, setSort] as const;
}

export default function Shell() {
  const store = usePlayerStore();
  const app = useAppStore();
  const client = useQueryClient();
  const main = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const library = useLibrary();
  const nav = useNavigation(main, heading, library.loading);
  const actions = useMemo(() => createActions(app, store, client, nav.go), [app, store, client, nav.go]);
  const shared = useServed();
  const [scrolled, setScrolled] = useState(false);
  const [cardSort, setSort] = useCardSort();
  const page = useApp((state) => state.page);
  const route = useApp((state) => state.route);
  const root = useApp((state) => state.root);
  const trail = useApp((state) => state.trail);
  const sort = useApp((state) => state.sort);
  const nowOpen = useApp((state) => state.nowOpen);
  const menu = useApp((state) => state.menu);
  const ask = useApp((state) => state.ask);
  const notice = useApp((state) => state.notice);
  const theme = useApp((state) => state.theme);
  const undo = useApp((state) => state.undo);
  const [toast, setToast] = useState('');
  const [shownUndo, setShownUndo] = useState<(() => void) | null>(null);

  const undoRef = useCallback(
    (el: HTMLButtonElement | null) => () => {
      if (el?.contains(document.activeElement)) heading.current?.focus({ preventScroll: true });
    },
    [],
  );

  const [shownAsk, setShownAsk] = useState(ask);
  const [asked, setAsked] = useState({ open: ask != null, n: 0 });
  const askKept = useLinger(ask != null, ms('--quick', 120));

  if (ask && ask !== shownAsk) setShownAsk(ask);
  if ((ask != null) !== asked.open) setAsked({ open: ask != null, n: asked.n + (ask ? 1 : 0) });

  if (notice && (notice !== toast || (undo && undo !== shownUndo))) {
    setToast(notice);
    setShownUndo(undo ? () => undo : null);
  }

  useMountEffects(app, main, heading, setScrolled);
  usePlayerSync();
  useFullscreen();
  useKeyboardMode();
  useShortcuts(nav);
  useMouseBackForward(nav);
  useNoContextMenu();

  const viewKey = page === 'settings' ? 'settings' : routeKey(route);
  const firstView = useRef(viewKey);

  useLayoutEffect(() => {
    if (firstView.current === viewKey) return;
    firstView.current = '';
    const bar = main.current?.querySelector<HTMLElement>(':scope > .topbar');

    if (main.current?.scrollTop === 0 && bar) {
      bar.style.transition = 'none';
      setScrolled(false);
      requestAnimationFrame(() => requestAnimationFrame(() => bar.style.removeProperty('transition')));
    }

    main.current?.querySelector(':scope > header')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms('--medium', 200), easing: easing('--ease') });
  }, [viewKey]);

  useLayoutEffect(() => {
    const root = document.documentElement;

    root.classList.add('theming');
    if (theme === 'auto') delete root.dataset.theme;
    else root.dataset.theme = theme;
    const id = requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theming')));

    return () => cancelAnimationFrame(id);
  }, [theme]);

  const result = library.result;

  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [result]);

  const shown = useMemo(() => (result?.kind === 'tracks' ? sortTracks(result.items, sort) : []), [result, sort]);
  const openSettings = () => app.getState().showPage('settings');
  const section = [route, ...trail.map((s) => s.route).reverse()].find((r) => 'view' in r || 'search' in r);
  const { editor } = actions;

  return (
    <SharedContext value={shared}>
      <Sidebar
        root={section ? ('search' in section ? 'search' : section.view) : root}
        settings={page === 'settings'}
        inert={nowOpen}
        onnav={nav.nav}
        onsettings={openSettings}
        onopen={nav.go}
      />
      <main inert={nowOpen} ref={main}>
        <div className={scrolled ? 'topbar shown' : 'topbar'} aria-hidden="true">
          {page === 'settings' ? 'Settings' : library.heading}
        </div>
        <Header nav={nav} actions={actions} cardSort={cardSort} onsort={setSort} shown={shown} />
        <div id="content" aria-busy={page === 'library' && library.loading}>
          <Content nav={nav} actions={actions} cardSort={cardSort} shown={shown} openSettings={openSettings} />
        </div>
      </main>
      <PlayerArea nav={nav} actions={actions} />
      {menu && <Menu {...menu} onclose={actions.closeMenu} />}
      {askKept && shownAsk && (
        <PlaylistDialogs
          key={asked.n}
          ask={shownAsk}
          closing={!ask}
          onclose={editor.cancel}
          onadd={(playlist, tracks, name) => void editor.addTo(playlist, tracks, name)}
          onrename={(playlist, name) => void editor.rename(playlist, name)}
          ondelete={(playlist) => void editor.remove(playlist)}
        />
      )}
      <div
        className={notice ? 'notice shown' : 'notice'}
        role="status"
        onPointerEnter={() => app.getState().keepNotice(true)}
        onPointerLeave={(e) => {
          if (!e.currentTarget.contains(document.activeElement)) app.getState().keepNotice(false);
        }}
        onFocus={() => app.getState().keepNotice(true)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) app.getState().keepNotice(false);
        }}
        onTransitionEnd={(e) => {
          if (e.target !== e.currentTarget || notice) return;
          setToast('');
          setShownUndo(null);
        }}
      >
        {toast}
        {shownUndo && (
          <button
            type="button"
            className="btn ghost"
            ref={undoRef}
            disabled={!undo}
            onClick={() => {
              heading.current?.focus({ preventScroll: true });
              app.setState({ notice: '', undo: null });
              shownUndo();
            }}
          >
            Undo
          </button>
        )}
      </div>
    </SharedContext>
  );
}
