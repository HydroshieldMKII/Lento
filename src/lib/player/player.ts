import { invoke } from '@tauri-apps/api/core';
import { playOrder, reorder, scrobble, urlOf, type Cfg, type Repeat, type Status, type Track } from '../api';
import { observableRef } from 'mobx';
import { pick } from '../app/prefs';
import { observable } from '../store';

export type Saved = { source: Track[]; fromLen: number; order: number[]; current: number };
const fields = [
  'ratingKey',
  'title',
  'grandparentTitle',
  'parentTitle',
  'duration',
  'addedAt',
  'thumb',
  'playlistItemID',
  'parentThumb',
  'grandparentRatingKey',
  'parentRatingKey',
  'ratingCount',
  'viewCount',
  'grandparentThumb',
  'Media',
];

export class Player {
  cfg: () => Cfg | null = () => null;
  source: Track[] = [];
  from: Track[] = [];
  order: number[] = [];
  current: number | null = null;
  status: Status = { index: null, position: 0, rate: 0, paused: false, error: null, busy: false, ended: false };
  shuffle = false;
  repeat: Repeat = 'off';
  pending: { index: number; at: number; quiet?: boolean } | null = null;
  #sent = false;
  #asked = 0;
  #stopped = 0;
  #scrobbled = false;
  #cmds = 0;

  constructor() {
    observable(this, { cfg: false, source: observableRef, from: observableRef, order: observableRef, pending: observableRef });
  }

  get queue() {
    return this.order.flatMap((i) => this.source[i] ?? []);
  }

  get track() {
    return this.current == null ? null : (this.queue[this.current] ?? null);
  }

  get hasNext() {
    return this.current != null && (this.current + 1 < this.queue.length || this.repeat === 'all');
  }

  #urls = (cfg: Cfg) => this.queue.map((t) => urlOf(cfg, t));

  start = async (pos: number, at = 0) => {
    const cfg = this.cfg();
    if (!cfg) return;
    if (pos !== this.current || at === 0) this.#scrobbled = false;
    this.current = pos;
    this.status.position = at;
    this.pending = { index: pos, at };
    ++this.#cmds;
    const urls = this.#sent ? null : this.#urls(cfg);
    this.#sent = true;
    await invoke('play', { urls, index: pos, at });
  };

  play = async (list: Track[], index: number, shuffled: boolean) => {
    if (!this.cfg()) return;
    ++this.#asked;
    this.shuffle = shuffled;
    this.source = this.from = list;
    this.order = playOrder(list.length, index, shuffled);
    this.current = null;
    this.#sent = false;
    await this.start(shuffled ? 0 : index);
    this.setPaused(false);
  };

  playRoute = async (tracks: () => Promise<Track[]>): Promise<'played' | 'empty' | 'stale'> => {
    const n = ++this.#asked;
    let list: Track[];
    try {
      list = await tracks();
    } catch (e) {
      if (n !== this.#asked) return 'stale';
      throw e;
    }
    if (n !== this.#asked) return 'stale';
    if (!list.length) return 'empty';
    await this.play(list, 0, false);
    return 'played';
  };

  saved = (): Saved | null =>
    this.current == null ? null : { source: this.source.map((t) => pick(t, fields)), fromLen: this.from.length, order: this.order, current: this.current };

  resume = (q: Saved, at: number) => {
    this.source = q.source;
    this.from = q.source.slice(0, q.fromLen);
    this.order = q.order;
    this.current = q.current;
    this.status.position = at;
    const d = this.track?.duration;
    this.#scrobbled = Boolean(d && at > (d / 1000) * 0.9);
    this.setPaused(true);
  };

  seek = (at: number) => this.current != null && this.start(this.current, at);
  skip = (secs: number) => {
    const to = this.status.position + secs;
    if (this.track?.duration && to >= this.track.duration / 1000) {
      if (this.repeat === 'one') void this.seek(0);
      else void this.next();
    } else void this.seek(Math.max(0, to));
  };
  prev = () => {
    if (this.current == null) return;
    if (this.status.position > 3 || this.current === 0) return this.seek(0);
    return this.start(this.current - 1);
  };
  next = () => {
    if (!this.hasNext || this.current == null) return;
    const wrapped = this.current + 1 >= this.queue.length;
    return this.start(wrapped ? 0 : this.current + 1);
  };

  requeue = () => {
    const cfg = this.cfg();
    if (!cfg || this.current == null) return;
    const at = this.pending?.at ?? this.status.position;
    this.pending = { index: this.current, at, quiet: this.pending ? this.pending.quiet : true };
    this.#sent = true;
    ++this.#cmds;
    invoke('queue', { urls: this.#urls(cfg), index: this.current, at }).catch(() => {});
  };

  setShuffle = (on: boolean) => {
    this.shuffle = on;
    if (!this.cfg() || this.current == null) return;
    ({ order: this.order, current: this.current } = reorder(this.order, this.current, this.from.length, on));
    this.requeue();
  };

  enqueue = (tracks: Track[], next: boolean) => {
    if (!this.cfg()) return null;
    if (this.current == null) {
      this.play(tracks, 0, this.shuffle).catch(() => {});
      return null;
    }
    const added = tracks.map((_, k) => this.source.length + k);
    const at = next ? this.current + 1 : this.order.length;
    this.source = [...this.source, ...tracks];
    this.order = [...this.order.slice(0, at), ...added, ...this.order.slice(at)];
    this.requeue();
    return next ? 'Plays next' : 'Added to queue';
  };

  dequeue = (pos: number) => {
    if (this.current == null || pos === this.current) return false;
    this.order = this.order.filter((_, k) => k !== pos);
    if (pos < this.current) this.current -= 1;
    this.requeue();
    return true;
  };

  setPaused = (p: boolean) => {
    if (!p && !this.#sent && this.current != null) this.start(this.current, this.status.position).catch(() => {});
    ++this.#cmds;
    this.status.paused = p;
    invoke('pause', { paused: p }).catch(() => {});
  };

  clear = () => {
    ++this.#asked;
    ++this.#cmds;
    invoke('stop').catch(() => {});
    this.source = this.from = [];
    this.order = [];
    this.current = null;
    this.pending = null;
    this.#sent = false;
  };

  poll = async () => {
    if (!this.#sent && this.current != null) return;
    const sent = this.#cmds;
    const s = await invoke<Status>('status');
    if (sent !== this.#cmds) return;
    if (this.pending && (s.busy || (!s.error && s.index == null && !s.ended))) return;
    if (s.index == null && !s.ended && this.current != null && !s.error && ++this.#stopped < 3) return;
    this.#stopped = 0;
    const replay = !this.pending && s.index === this.current && s.position + 5 < this.status.position;
    this.pending = null;
    if (s.index !== this.current || replay) {
      this.current = s.index;
      this.#scrobbled = false;
    }
    this.status = s;
    const cfg = this.cfg();
    const t = this.track;
    if (cfg && t?.duration && !this.#scrobbled && s.position > (t.duration / 1000) * 0.9) {
      this.#scrobbled = true;
      scrobble(cfg, t).catch(() => {});
    }
  };
}

export const player = new Player();
