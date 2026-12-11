import { invoke } from '@tauri-apps/api/core';
import { vi } from 'vitest';
import type { Status } from '../lib/api';

export const track = (k: string, more: object = {}) => ({
  ratingKey: k,
  title: `Song ${k}`,
  grandparentTitle: 'Band',
  grandparentRatingKey: 'ar1',
  parentTitle: 'Record',
  parentRatingKey: 'al1',
  duration: 200_000,
  addedAt: 1_700_000_000,
  parentThumb: `/thumb/${k}`,
  Media: [{ audioCodec: 'flac', Part: [{ key: `/library/parts/${k}/file.flac`, Stream: [{ streamType: 4, key: `/lyrics/${k}`, codec: 'lrc' }] }] }],
  ...more,
});

const meta = (Metadata: object[]) => ({ MediaContainer: { Metadata } });

export const tracks = [track('1', { playlistItemID: 11 }), track('2', { playlistItemID: 12 }), track('3', { playlistItemID: 13 })];
export const playlists = [
  { ratingKey: 'p1', title: 'Mix', leafCount: 3, duration: 600_000, composite: '/comp/p1', lastViewedAt: 5 },
  { ratingKey: 'p2', title: 'Smart', smart: true, leafCount: 0 },
];
export const artists = [{ ratingKey: 'ar1', title: 'Band', thumb: '/a/1' }];
export const albums = [{ ratingKey: 'al1', title: 'Record', parentTitle: 'Band', parentRatingKey: 'ar1', parentThumb: '/a/1', year: 2001, thumb: '/b/1' }];

export const calls: { cmd: string; args: Record<string, unknown> }[] = [];
export const state: { status: Status; fail: RegExp | null; hold: { path: RegExp; until: Promise<unknown> } | null } = {
  status: { index: null, position: 0, rate: 0, paused: false, error: null, busy: false, ended: false },
  fail: null,
  hold: null,
};

export function reply(path: string, method = 'GET'): unknown {
  if (state.fail?.test(path)) throw new Error('the server answered 500');
  if (method !== 'GET') return null;
  if (path === '/') return { MediaContainer: { machineIdentifier: 'm1' } };
  if (path.startsWith('/playlists?playlistType')) return meta(playlists);
  if (/^\/playlists\/p\d\/items/.test(path)) return meta(path.includes('p2') ? [] : tracks);
  if (path === '/library/sections') return { MediaContainer: { Directory: [{ type: 'artist', key: '1' }] } };
  if (path.includes('type=8')) return meta(artists);
  if (path.includes('type=9')) return meta(albums);
  if (path.includes('type=10')) return meta(tracks);
  if (path.startsWith('/status/sessions/history')) return meta([{ ratingKey: '2', type: 'track', viewedAt: 9 }]);
  if (path === '/library/metadata/ar1') return meta(artists);
  if (path === '/library/metadata/ar1/children') return meta(albums);
  if (path === '/library/metadata/ar1/allLeaves') return meta(tracks);
  if (path === '/library/metadata/al1') return meta(albums);
  if (path === '/library/metadata/al1/children') return meta(tracks);
  if (/^\/library\/metadata\/\d$/.test(path)) return meta(tracks.slice(Number(path.at(-1)) - 1, Number(path.at(-1))));
  if (path.startsWith('/library/metadata/')) return meta(tracks);
  if (path.startsWith('/lyrics/')) return '[00:01.00]first line\n[00:05.00]second line';

  if (path.startsWith('/hubs/search')) {
    return {
      MediaContainer: {
        Hub: [
          { type: 'artist', Directory: artists },
          { type: 'album', Metadata: albums },
          { type: 'track', Metadata: tracks },
        ],
      },
    };
  }

  return null;
}

export function serve() {
  calls.length = 0;
  state.fail = null;
  state.hold = null;
  state.status = { index: null, position: 0, rate: 0, paused: false, error: null, busy: false, ended: false };

  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    const a = (args ?? {}) as Record<string, unknown>;

    calls.push({ cmd, args: a });
    if (cmd === 'plex' && state.hold?.path.test(a.url as string)) await state.hold.until;
    if (cmd === 'plex') return reply((a.url as string).replace('http://plex', ''), typeof a.method === 'string' ? a.method : 'GET');
    if (cmd === 'status') return state.status;
    if (cmd === 'audio_info') return { output: null, hardware: [], rate_matching: [] };

    return null;
  });
}

export const sent = (cmd: string) => calls.filter((c) => c.cmd === cmd);
export const plexCalls = (method?: string) => sent('plex').filter((c) => !method || c.args.method === method);
