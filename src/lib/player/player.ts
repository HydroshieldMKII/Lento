import { createStore } from 'zustand/vanilla';
import { invoke } from '@tauri-apps/api/core';
import { playOrder, reorder, timeline, urlOf, type Cfg, type Playlist, type PlayState, type Repeat, type Status, type Track } from '../api';
import { pick } from '../prefs';

export type Saved = { source: Track[]; fromLen: number; order: number[]; current: number; origin?: Playlist | null };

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
];

const slim = (m: Track['Media']) => {
  const x = m?.[0];

  return (
    x && [
      {
        audioCodec: x.audioCodec,
        audioChannels: x.audioChannels,
        bitrate: x.bitrate,
        Part: x.Part?.slice(0, 1).map((p) => ({
          key: p.key,
          Stream: p.Stream?.filter((s) => s.streamType === 2).map((s) => ({ streamType: s.streamType, bitDepth: s.bitDepth })),
        })),
      },
    ]
  );
};

type Pending = { index: number; at: number; quiet?: boolean };

export type PlayerState = {
  source: Track[];
  from: Track[];
  order: number[];
  current: number | null;
  origin: Playlist | null;
  status: Status;
  shuffle: boolean;
  repeat: Repeat;
  pending: Pending | null;
  start: (pos: number, at?: number) => Promise<void>;
  play: (list: Track[], index: number, shuffled: boolean, origin?: Playlist | null) => Promise<void>;
  playRoute: (tracks: () => Promise<Track[]>, origin?: Playlist | null) => Promise<'played' | 'empty' | 'stale'>;
  saved: () => Saved | null;
  resume: (q: Saved, at: number) => void;
  seek: (at: number) => Promise<void> | false;
  skip: (secs: number) => void;
  prev: () => Promise<void> | false | undefined;
  next: () => Promise<void> | undefined;
  requeue: () => void;
  setDevice: (id: string | null) => void;
  setShuffle: (on: boolean) => void;
  enqueue: (tracks: Track[], next: boolean) => string | null;
  dequeue: (pos: number) => boolean;
  move: (from: number, to: number) => void;
  setPaused: (paused: boolean) => void;
  clear: () => void;
  poll: () => Promise<void>;
};

export type PlayerStore = ReturnType<typeof createPlayerStore>;

type Queued = Pick<PlayerState, 'source' | 'order'>;
let memo: (Queued & { queue: Track[] }) | null = null;

export function queueOf(s: Queued) {
  if (memo?.source !== s.source || memo.order !== s.order) memo = { source: s.source, order: s.order, queue: s.order.flatMap((i) => s.source[i] ?? []) };

  return memo.queue;
}

export function trackOf(s: Queued & Pick<PlayerState, 'current'>) {
  return s.current == null ? null : (queueOf(s)[s.current] ?? null);
}

export function hasNext(s: Queued & Pick<PlayerState, 'current' | 'repeat'>) {
  return s.current != null && (s.current + 1 < queueOf(s).length || s.repeat === 'all');
}

const startOf = (n: number, shuffle: boolean) => (shuffle ? Math.floor(Math.random() * n) : 0);

export function createPlayerStore(getCfg: () => Cfg | null) {
  let sent = false;
  let asked = 0;
  let stopped = 0;
  let counted = false;
  let told: { t: Track; state: PlayState; ms: number; at: number } | null = null;
  let cmds = 0;

  const tell = (t: Track, state: PlayState, ms: number) => {
    const cfg = getCfg();

    if (cfg && !counted) timeline(cfg, t, state, ms).catch(() => {});
    told = state === 'stopped' ? null : { t, state, ms, at: Date.now() };
  };

  const ended = () => {
    if (told) tell(told.t, 'stopped', told.ms);
    counted = false;
  };

  return createStore<PlayerState>()((set, get) => {
    const urls = (cfg: Cfg) => queueOf(get()).map((t) => urlOf(cfg, t));
    const patchStatus = (patch: Partial<Status>) => set((s) => ({ status: { ...s.status, ...patch } }));

    return {
      source: [],
      from: [],
      order: [],
      current: null,
      origin: null,
      status: { index: null, position: 0, rate: 0, paused: false, error: null, busy: false, ended: false },
      shuffle: false,
      repeat: 'off',
      pending: null,

      start: async (pos, at = 0) => {
        const cfg = getCfg();

        if (!cfg) return;
        ++asked;
        if (pos !== get().current || at === 0) ended();
        set((s) => ({ current: pos, status: { ...s.status, position: at }, pending: { index: pos, at } }));
        ++cmds;
        const list = sent ? null : urls(cfg);

        sent = true;
        await invoke('play', { urls: list, index: pos, at });
      },

      play: async (list, index, shuffled, origin = null) => {
        if (!getCfg()) return;
        ++asked;
        set({ shuffle: shuffled, source: list, from: list, order: playOrder(list.length, index, shuffled), current: null, origin });
        sent = false;
        await get().start(shuffled ? 0 : index);
        get().setPaused(false);
      },

      playRoute: async (tracks, origin = null) => {
        const n = ++asked;
        let list: Track[];

        try {
          list = await tracks();
        } catch (e) {
          if (n !== asked) return 'stale';
          throw e;
        }

        if (n !== asked) return 'stale';
        if (!list.length) return 'empty';
        const { shuffle } = get();

        await get().play(list, startOf(list.length, shuffle), shuffle, origin);

        return 'played';
      },

      saved: () => {
        const s = get();

        return s.current == null
          ? null
          : {
              source: s.source.map((t) => ({ ...pick(t, fields), Media: slim(t.Media) })),
              fromLen: s.from.length,
              order: s.order,
              current: s.current,
              origin: s.origin && pick(s.origin, ['ratingKey', 'title', 'smart', 'composite']),
            };
      },

      resume: (q, at) => {
        set((s) => ({
          source: q.source,
          from: q.source.slice(0, q.fromLen),
          order: q.order,
          current: q.current,
          origin: q.origin ?? null,
          status: { ...s.status, position: at },
        }));

        const d = trackOf(get())?.duration;

        counted = Boolean(d && at > (d / 1000) * 0.9);
        get().setPaused(true);
      },

      seek: (at) => {
        const { current, start } = get();

        return current != null && start(current, at);
      },

      skip: (secs) => {
        const s = get();
        const to = s.status.position + secs;
        const track = trackOf(s);

        if (track?.duration && to >= track.duration / 1000) {
          if (s.repeat === 'one') void s.seek(0);
          else void s.next();
        } else void s.seek(Math.max(0, to));
      },

      prev: () => {
        const s = get();

        if (s.current == null) return;
        if (s.status.position > 3 || s.current === 0) return s.seek(0);

        return s.start(s.current - 1);
      },

      next: () => {
        const s = get();

        if (!hasNext(s) || s.current == null) return;
        const wrapped = s.current + 1 >= queueOf(s).length;

        return s.start(wrapped ? 0 : s.current + 1);
      },

      requeue: () => {
        const cfg = getCfg();
        const { current, pending, status } = get();

        if (!cfg || current == null) return;
        const at = pending?.at ?? status.position;

        set({ pending: { index: current, at, quiet: pending ? pending.quiet : true } });
        sent = true;
        ++cmds;
        invoke('queue', { urls: urls(cfg), index: current, at }).catch(() => {});
      },

      setDevice: (id) => {
        const { current, pending, status } = get();

        if (current != null) {
          set({ pending: { index: current, at: pending?.at ?? status.position, quiet: pending ? pending.quiet : true } });
          ++cmds;
        }

        invoke('set_output_device', { id }).catch(() => {});
      },

      setShuffle: (on) => {
        set({ shuffle: on });
        const { current, order, from } = get();

        if (!getCfg() || current == null) return;
        set(reorder(order, current, from.length, on));
        get().requeue();
      },

      enqueue: (tracks, next) => {
        if (!getCfg()) return null;
        const { current, source, order, shuffle } = get();

        if (current == null) {
          get()
            .play(tracks, startOf(tracks.length, shuffle), shuffle)
            .catch(() => {});

          return null;
        }

        const added = tracks.map((_, k) => source.length + k);
        const at = next ? current + 1 : order.length;

        set({ source: [...source, ...tracks], order: [...order.slice(0, at), ...added, ...order.slice(at)] });
        get().requeue();

        return next ? 'Plays next' : 'Added to queue';
      },

      dequeue: (pos) => {
        const { current, order } = get();

        if (current == null || pos === current) return false;
        set({ order: order.filter((_, k) => k !== pos), current: pos < current ? current - 1 : current });
        get().requeue();

        return true;
      },

      move: (from, to) => {
        const { current, order } = get();
        const last = order.length - 1;

        if (current == null || from === to || from < 0 || to < 0 || from > last || to > last) return;
        const next = [...order];

        next.splice(to, 0, ...next.splice(from, 1));
        const at = from === current ? to : from < current && to >= current ? current - 1 : from > current && to <= current ? current + 1 : current;

        set({ order: next, current: at });
        get().requeue();
      },

      setPaused: (paused) => {
        const { current, status } = get();

        if (!paused && !sent && current != null) {
          get()
            .start(current, status.position)
            .catch(() => {});
        }

        ++cmds;
        patchStatus({ paused });
        invoke('pause', { paused }).catch(() => {});
      },

      clear: () => {
        ++asked;
        ++cmds;
        invoke('stop').catch(() => {});
        ended();

        set((s) => ({
          source: [],
          from: [],
          order: [],
          current: null,
          origin: null,
          pending: null,
          status: { ...s.status, index: null, position: 0, rate: 0, error: null, busy: false, ended: false },
        }));

        sent = false;
      },

      poll: async () => {
        if (get().current == null || !sent) return;
        const issued = cmds;
        const s = await invoke<Status>('status');

        if (issued !== cmds) return;
        const { pending, current, status } = get();

        if (pending && (s.busy || (!s.error && s.index == null && !s.ended))) return;
        if (s.index == null && !s.ended && current != null && !s.error && ++stopped < 3) return;
        stopped = 0;
        const replay = !pending && s.index === current && s.position + 5 < status.position;
        const moved = s.index !== current || replay;

        if (moved) ended();
        const changed = (Object.keys(s) as (keyof Status)[]).some((k) => s[k] !== status[k]);

        set({ pending: null, ...(moved && { current: s.index }), ...(moved && s.index == null && { origin: null }), ...(changed && { status: s }) });
        const t = trackOf(get());
        const state = s.paused ? 'paused' : 'playing';

        if (!t || s.index == null) ended();
        else if (told?.state !== state || (state === 'playing' && Date.now() - told.at >= 10_000)) tell(t, state, s.position * 1000);
        else told.ms = s.position * 1000;
      },
    };
  });
}
