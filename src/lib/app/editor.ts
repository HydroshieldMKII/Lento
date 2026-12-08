import {
  addToPlaylist,
  createPlaylist,
  deletePlaylist,
  loadPlaylists,
  removeFromPlaylist,
  renamePlaylist,
  routeKey,
  type Cfg,
  type Playlist,
  type Track,
} from '../api';
import type { Nav, Snap } from './nav';
import type { Notice } from './notice';
import { observableRef } from 'mobx';
import { observable } from '../store';

export type Ask = { kind: 'add'; tracks: Track[]; lists: Playlist[] | null } | { kind: 'rename' | 'delete'; p: Playlist };

export class Editor {
  ask: Ask | null = null;

  private nav: Nav;
  private notice: Notice;

  constructor(nav: Nav, notice: Notice) {
    this.nav = nav;
    this.notice = notice;
    observable(this, { ask: observableRef });
  }

  cancel = () => (this.ask = null);

  edit = async (what: string, run: (cfg: Cfg) => Promise<unknown>, done: string) => {
    const cfg = this.nav.cfg;
    if (!cfg) return false;
    try {
      await run(cfg);
      this.nav.cache.delete('view:playlists');
      this.notice.show(done);
      return true;
    } catch (e) {
      this.notice.show(`Could not ${what}: ${String(e)}`, 8000);
      return false;
    }
  };

  askAdd = async (tracks: Track[]) => {
    this.ask = { kind: 'add', tracks, lists: null };
    const asked = this.ask;
    const cfg = this.nav.cfg;
    const lists = cfg
      ? await loadPlaylists(cfg)
          .then((r) => (r.items as Playlist[]).filter((p) => !p.smart))
          .catch((): Playlist[] => [])
      : [];
    if (this.ask === asked) this.ask = { ...this.ask, lists };
  };

  addTo = async (p: Playlist | null, tracks: Track[], typed: string) => {
    const name = typed.trim();
    if (!p && !name) return;
    this.ask = null;
    const ok = p
      ? await this.edit('add to the playlist', (cfg) => addToPlaylist(cfg, p, tracks), `Added to ${p.title}`)
      : await this.edit('create the playlist', (cfg) => createPlaylist(cfg, name, tracks), `Created ${name}`);
    if (ok && (routeKey(this.nav.route) === 'view:playlists' || (p && this.nav.pl?.ratingKey === p.ratingKey))) void this.nav.refresh();
  };

  removeTrack = async (p: Playlist, t: Track) => {
    if (await this.edit('remove the track', (cfg) => removeFromPlaylist(cfg, p, t), `Removed from ${p.title}`)) void this.nav.refresh();
  };

  rename = async (p: Playlist, typed: string) => {
    const title = typed.trim();
    this.ask = null;
    if (!title || title === p.title) return;
    if (!(await this.edit('rename the playlist', (cfg) => renamePlaylist(cfg, p, title), `Renamed to ${title}`))) return;
    const renamed = { ...p, title };
    const renameIn = (l: Snap[]) =>
      l.map((s) => ('playlist' in s.route && s.route.playlist.ratingKey === p.ratingKey ? { ...s, route: { playlist: renamed }, title } : s));
    const nav = this.nav;
    nav.trail = renameIn(nav.trail);
    nav.ahead = renameIn(nav.ahead);
    if (nav.pl?.ratingKey === p.ratingKey) {
      nav.route = { playlist: renamed };
      nav.heading = title;
    } else void nav.refresh();
  };

  remove = async (p: Playlist) => {
    this.ask = null;
    if (!(await this.edit('delete the playlist', (cfg) => deletePlaylist(cfg, p), `Deleted ${p.title}`))) return;
    const nav = this.nav;
    if (nav.pl?.ratingKey === p.ratingKey) {
      nav.home();
      return;
    }
    const other = (s: Snap) => !('playlist' in s.route && s.route.playlist.ratingKey === p.ratingKey);
    nav.trail = nav.trail.filter(other);
    nav.ahead = nav.ahead.filter(other);
    void nav.refresh();
  };
}
