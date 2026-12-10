import { invoke } from '@tauri-apps/api/core';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { sortTracks, type CardSort, type Cfg } from '../../api';
import { createActions } from '../../app/actions';
import { SharedContext } from '../../app/context';
import { useLibrary, useNavigation } from '../../app/nav';
import { useApp, useAppStore, usePlayerStore } from '../../app/provider';
import type { AppStore } from '../../app/store';
import { useKeyboardMode } from '../../hooks/useKeyboardMode';
import { useMouseBackForward } from '../../hooks/useMouseBackForward';
import { useNoContextMenu } from '../../hooks/useNoContextMenu';
import { useShortcuts } from '../../hooks/useShortcuts';
import { usePlayerSync } from '../../player/sync';
import { readPref, writePref, type Grid } from '../../prefs';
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
  const [showFormat, setShowFormat] = useState(() => readPref('fmt'));
  const page = useApp((state) => state.page);
  const route = useApp((state) => state.route);
  const root = useApp((state) => state.root);
  const sort = useApp((state) => state.sort);
  const nowOpen = useApp((state) => state.nowOpen);
  const menu = useApp((state) => state.menu);
  const ask = useApp((state) => state.ask);
  const notice = useApp((state) => state.notice);
  const theme = useApp((state) => state.theme);
  const [toast, setToast] = useState('');

  if (notice && notice !== toast) setToast(notice);

  useMountEffects(app, main, heading, setScrolled);
  usePlayerSync();
  useKeyboardMode();
  useShortcuts(nav);
  useMouseBackForward(nav);
  useNoContextMenu();
  useEffect(() => writePref('fmt', showFormat), [showFormat]);

  useLayoutEffect(() => {
    if (theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = theme;
  }, [theme]);

  const result = library.result;

  useEffect(() => {
    if (document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  }, [result]);

  const shown = useMemo(() => (result?.kind === 'tracks' ? sortTracks(result.items, sort) : []), [result, sort]);
  const openSettings = () => app.getState().showPage('settings');
  const { editor } = actions;

  return (
    <SharedContext value={shared}>
      <Sidebar
        root={'search' in route ? 'search' : root}
        settings={page === 'settings'}
        inert={nowOpen}
        onnav={app.getState().nav}
        onsettings={openSettings}
        onopen={nav.go}
      />
      <main inert={nowOpen} ref={main}>
        <div className={scrolled ? 'topbar shown' : 'topbar'} aria-hidden="true">
          {page === 'settings' ? 'Settings' : library.heading}
        </div>
        <Header nav={nav} actions={actions} cardSort={cardSort} onsort={setSort} shown={shown} />
        <div id="content" aria-busy={page === 'library' && library.loading}>
          <Content nav={nav} actions={actions} cardSort={cardSort} shown={shown} showFormat={showFormat} onformat={setShowFormat} openSettings={openSettings} />
        </div>
      </main>
      <PlayerArea nav={nav} actions={actions} showFormat={showFormat} />
      {menu && <Menu {...menu} onclose={actions.closeMenu} />}
      {ask && (
        <PlaylistDialogs
          ask={ask}
          onclose={editor.cancel}
          onadd={(playlist, tracks, name) => void editor.addTo(playlist, tracks, name)}
          onrename={(playlist, name) => void editor.rename(playlist, name)}
          ondelete={(playlist) => void editor.remove(playlist)}
        />
      )}
      <div className={notice ? 'notice shown' : 'notice'} role="status" onTransitionEnd={() => notice || setToast('')}>
        {toast}
      </div>
    </SharedContext>
  );
}
