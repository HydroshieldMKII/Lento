import { invoke } from '@tauri-apps/api/core';
import { autorun, reaction } from 'mobx';
import { observer } from 'mobx-react-lite';
import { useEffect, useMemo, useState } from 'react';
import { sortTracks, type CardSort, type Cfg } from './lib/api';
import { Actions } from './lib/app/actions';
import { SharedContext } from './lib/app/context';
import { Editor } from './lib/app/editor';
import { keys } from './lib/app/keys';
import { Nav } from './lib/app/nav';
import { Notice } from './lib/app/notice';
import { saved, savedSort, type Grid } from './lib/app/prefs';
import PlaylistDialogs from './lib/components/dialogs/PlaylistDialogs';
import Header from './lib/components/layout/Header';
import Menu from './lib/components/layout/Menu';
import Sidebar from './lib/components/layout/Sidebar';
import Content from './lib/components/library/Content';
import NowPlaying from './lib/components/player/NowPlaying';
import PlayerBar from './lib/components/player/PlayerBar';
import Queue from './lib/components/player/Queue';
import { mediaControls } from './lib/player/media';
import { persistPlayer, restorePlayer } from './lib/player/persist';
import { player } from './lib/player/player';

function createApp() {
  const nav = new Nav(saved('cfg', null));
  const notice = new Notice();
  const editor = new Editor(nav, notice);
  const actions = new Actions(nav, notice, editor);
  restorePlayer(player, () => nav.cfg);
  return { nav, notice, editor, actions };
}

function formatOf(show: boolean) {
  if (!show || !player.track || !player.status.rate) return '';
  const codec = (player.track.Media?.[0]?.audioCodec ?? '').toUpperCase();
  return `${codec} · ${player.status.rate / 1000} kHz`;
}

const PlayerArea = observer(function PlayerArea({ nav, actions, showFormat }: { nav: Nav; actions: Actions; showFormat: boolean }) {
  const { track, current, status } = player;
  const format = formatOf(showFormat);
  return (
    <>
      {nav.queueOpen && !nav.nowOpen && track && current != null && (
        <Queue
          track={track}
          queue={player.queue}
          current={current}
          onjump={(i) => void actions.jump(i)}
          onclose={nav.closeQueue}
          onmenu={actions.queueMenu}
          onartist={actions.toArtist}
          onalbum={actions.toAlbum}
        />
      )}
      {nav.nowOpen && track && current != null && (
        <NowPlaying
          track={track}
          queue={player.queue}
          current={current}
          onjump={(i) => void actions.jump(i)}
          onclose={nav.closeNow}
          onmenu={actions.queueMenu}
          onartist={actions.toArtist}
          onalbum={actions.toAlbum}
          position={status.position}
          onseek={(at) => void player.seek(at)}
          format={format}
        />
      )}
      <PlayerBar
        track={track}
        hasNext={player.hasNext}
        paused={status.paused}
        position={status.position}
        error={status.error}
        format={format}
        shuffle={player.shuffle}
        repeat={player.repeat}
        buffering={player.pending != null && !player.pending.quiet}
        queueOpen={nav.queueOpen}
        onqueue={nav.toggleQueue}
        onpause={player.setPaused}
        onprev={() => void player.prev()}
        onnext={() => void player.next()}
        onseek={(at) => void player.seek(at)}
        onshuffle={player.setShuffle}
        onrepeat={(r) => (player.repeat = r)}
        onnow={nav.openNow}
        onartist={actions.toArtist}
        onalbum={actions.toAlbum}
      />
    </>
  );
});

function useAppEffects(nav: Nav, setServed: (c: Cfg) => void, setScrolled: (on: boolean) => void) {
  useEffect(() => {
    const stops = [
      persistPlayer(player),
      mediaControls(player, () => nav.cfg),
      autorun(() => document.body.classList.toggle('np-open', nav.nowOpen && Boolean(player.track) && player.current != null)),
      autorun(() => document.body.classList.toggle('paused', player.status.paused || player.current == null)),
      autorun(() => {
        if (!nav.nowOpen) nav.held = null;
      }),
      autorun(() => {
        if (player.track) return;
        if (nav.nowOpen) nav.closeNow();
        if (nav.queueOpen) nav.queueOpen = false;
      }),
      reaction(
        () => nav.cfg,
        (c) => {
          if (!c) return;
          invoke('set_server', { url: c.url, token: c.token }).then(
            () => setServed(c),
            () => {},
          );
        },
        { fireImmediately: true },
      ),
    ];
    return () => stops.forEach((stop) => stop());
  }, [nav, setServed]);

  useEffect(() => {
    invoke('stop').catch(() => {});
    nav.headingEl.focus();
    void nav.open({ view: 'playlists' });
    if (!nav.cfg) void nav.showPage('settings');
    const seen = new IntersectionObserver(
      ([e]) => {
        if (e) setScrolled(!e.isIntersecting);
      },
      { root: nav.mainEl, rootMargin: '-48px 0px 0px 0px' },
    );
    seen.observe(nav.headingEl);
    const id = setInterval(() => player.poll().catch(() => {}), 500);
    return () => {
      clearInterval(id);
      seen.disconnect();
    };
  }, [nav, setScrolled]);
}

function useWindowKeys(nav: Nav, blocked: () => boolean) {
  useEffect(() => {
    const k = keys(nav, blocked);
    addEventListener('keydown', k.onkeydown);
    addEventListener('focusin', k.onfocusin);
    addEventListener('pointerdown', k.onpointerdown);
    addEventListener('mouseup', k.onmouseup);
    addEventListener('contextmenu', k.oncontextmenu);
    return () => {
      removeEventListener('keydown', k.onkeydown);
      removeEventListener('focusin', k.onfocusin);
      removeEventListener('pointerdown', k.onpointerdown);
      removeEventListener('mouseup', k.onmouseup);
      removeEventListener('contextmenu', k.oncontextmenu);
    };
  }, [nav, blocked]);
}

function useCardSort() {
  const [cardSort, setCardSort] = useState<Record<Grid, CardSort>>(() => ({
    grid: savedSort('grid', 'recent'),
    artists: savedSort('artists', 'title'),
    albums: savedSort('albums', 'title'),
  }));
  const setSort = (k: Grid, v: CardSort) => {
    setCardSort((s) => ({ ...s, [k]: v }));
    localStorage.setItem(`sort:${k}`, v);
  };
  return [cardSort, setSort] as const;
}

function App() {
  const [{ nav, notice, editor, actions }] = useState(createApp);
  const [served, setServed] = useState<Cfg | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [cardSort, setSort] = useCardSort();
  const [showFormat, setShowFormat] = useState(() => localStorage.getItem('fmt') !== '0');
  const [blocked] = useState(() => () => Boolean(actions.menu) || Boolean(editor.ask));

  useAppEffects(nav, setServed, setScrolled);
  useWindowKeys(nav, blocked);
  useEffect(() => localStorage.setItem('fmt', showFormat ? '1' : '0'), [showFormat]);

  const result = nav.result;
  const shown = useMemo(() => (result?.kind === 'tracks' ? sortTracks(result.items, nav.sort) : []), [result, nav.sort]);
  const menuOpen = Boolean(actions.menu);
  const shared = useMemo(() => ({ cfg: nav.cfg, served, menuOpen }), [nav.cfg, served, menuOpen]);
  const openSettings = () => void nav.showPage('settings');
  const heading = nav.page === 'settings' ? 'Settings' : nav.heading;

  return (
    <SharedContext value={shared}>
      <Sidebar
        root={'search' in nav.route ? 'search' : nav.root}
        settings={nav.page === 'settings'}
        inert={nav.nowOpen}
        onnav={nav.nav}
        onsettings={openSettings}
      />
      <main
        inert={nav.nowOpen}
        ref={(el) => {
          if (el) nav.attach({ main: el });
        }}
      >
        <div className={scrolled ? 'topbar shown' : 'topbar'} aria-hidden="true">
          {heading}
        </div>
        <Header nav={nav} actions={actions} cardSort={cardSort} onsort={setSort} shown={shown} />
        <div id="content" aria-busy={nav.page === 'library' && nav.loading}>
          <Content nav={nav} actions={actions} cardSort={cardSort} shown={shown} showFormat={showFormat} onformat={setShowFormat} openSettings={openSettings} />
        </div>
      </main>
      <PlayerArea nav={nav} actions={actions} showFormat={showFormat} />
      {actions.menu && <Menu {...actions.menu} onclose={actions.closeMenu} />}
      {editor.ask && (
        <PlaylistDialogs
          ask={editor.ask}
          onclose={editor.cancel}
          onadd={(p, t, name) => void editor.addTo(p, t, name)}
          onrename={(p, name) => void editor.rename(p, name)}
          ondelete={(p) => void editor.remove(p)}
        />
      )}
      <div className={notice.text ? 'notice shown' : 'notice'} role="status">
        {notice.text}
      </div>
    </SharedContext>
  );
}

export default observer(App);
