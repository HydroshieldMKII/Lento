import { api, forgetLyrics, forgetServer, tracksOf, type Cfg, type Playlist, type Route, type Track } from '../api';
import type { MenuItem } from '../ui';
import { player } from '../player/player';
import type { Editor } from './editor';
import { titleOf, type Nav } from './nav';
import type { Notice } from './notice';
import { saved } from './prefs';
import { observableRef } from 'mobx';
import { observable } from '../store';

export type TrackRoute = Exclude<Route, { view: unknown } | { search: string }>;

export class Actions {
  played: Record<string, number> = saved('played', {});
  menu: { x: number; y: number; items: MenuItem[] } | null = null;
  plMore = false;

  private nav: Nav;
  private notice: Notice;
  private editor: Editor;

  constructor(nav: Nav, notice: Notice, editor: Editor) {
    this.nav = nav;
    this.notice = notice;
    this.editor = editor;
    observable(this, { played: observableRef, menu: observableRef });
  }

  toArtist = (t: Track) => {
    if (t.grandparentRatingKey) void this.nav.go({ artist: t.grandparentRatingKey, title: t.grandparentTitle });
  };
  toAlbum = (t: Track) => {
    if (t.parentRatingKey) void this.nav.go({ album: t.parentRatingKey, title: t.parentTitle });
  };

  markPlayed = (key: string) => {
    this.played = { ...this.played, [key]: Date.now() };
    localStorage.setItem('played', JSON.stringify(this.played));
  };

  play = (list: Track[], index: number, shuffled: boolean) => {
    if (this.nav.pl) this.markPlayed(this.nav.pl.ratingKey);
    return player.play(list, index, shuffled);
  };

  playRoute = async (r: TrackRoute) => {
    const c = this.nav.cfg;
    if (!c) return;
    try {
      const did = await player.playRoute(() => tracksOf(c, r));
      if (did === 'played' && 'playlist' in r) this.markPlayed(r.playlist.ratingKey);
      if (did !== 'empty') return;
    } catch {
      this.notice.show(`Could not play ${titleOf(r)}`, 8000);
    }
    void this.nav.go(r);
  };

  enqueue = (tracks: Track[], asNext: boolean) => {
    const did = player.enqueue(tracks, asNext);
    if (did) this.notice.show(did);
  };

  dequeue = (pos: number) => player.dequeue(pos) && this.notice.show('Removed from queue');
  jump = (i: number) =>
    player.start(i).then(
      () => player.setPaused(false),
      () => {},
    );
  queueMenu = (i: number, x: number, y: number) => {
    const t = player.queue[i];
    if (t) this.trackMenu(t, x, y, null, i);
  };

  trackMenu = (t: Track, x: number, y: number, list: Playlist | null = null, pos: number | null = null) => {
    this.plMore = false;
    const inList = list && !list.smart && t.playlistItemID != null ? list : null;
    this.menu = {
      x,
      y,
      items: [
        { label: 'Play next', run: () => this.enqueue([t], true) },
        { label: 'Add to queue', run: () => this.enqueue([t], false) },
        { label: 'Add to playlist…', run: () => void this.editor.askAdd([t]) },
        ...(t.grandparentRatingKey && !this.nav.showing({ artist: t.grandparentRatingKey }) ? [{ label: 'Go to artist', run: () => this.toArtist(t) }] : []),
        ...(t.parentRatingKey && !this.nav.showing({ album: t.parentRatingKey }) ? [{ label: 'Go to album', run: () => this.toAlbum(t) }] : []),
        ...(inList ? [{ label: 'Remove from this playlist', danger: true, run: () => this.editor.removeTrack(inList, t) }] : []),
        ...(pos != null && pos !== player.current ? [{ label: 'Remove from queue', run: () => this.dequeue(pos) }] : []),
      ],
    };
  };

  closeMenu = () => (this.menu = null);

  playlistOptions = (p: Playlist, x: number, y: number) => {
    this.playlistMenu(p, x, y);
    this.plMore = true;
  };

  playlistMenu = (p: Playlist, x: number, y: number) => {
    this.plMore = false;
    this.menu = {
      x,
      y,
      items: [
        { label: 'Play', run: () => void this.playRoute({ playlist: p }) },
        { label: 'Rename…', run: () => (this.editor.ask = { kind: 'rename', p }) },
        { label: 'Delete…', danger: true, run: () => (this.editor.ask = { kind: 'delete', p }) },
      ],
    };
  };

  save = async (c: Cfg): Promise<string | null> => {
    try {
      if (!(await api(c, '/'))?.MediaContainer) return 'that address is not a Plex server';
    } catch (e) {
      return String(e);
    }
    const nav = this.nav;
    const left = nav.page !== 'settings';
    const old = nav.cfg;
    if (old?.url !== c.url || old.token !== c.token) player.clear();
    nav.cfg = c;
    forgetLyrics();
    forgetServer();
    nav.cache.clear();
    localStorage.setItem('cfg', JSON.stringify(c));
    if (left) void nav.open(nav.route);
    else nav.home();
    return null;
  };
}
