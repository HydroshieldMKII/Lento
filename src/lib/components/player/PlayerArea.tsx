import { useEffect, useLayoutEffect, useRef } from 'react';
import { khz } from '../../api';
import type { Actions } from '../../app/actions';
import type { Navigation } from '../../app/nav';
import { useApp, useAppStore, usePlayer, usePlayerStore } from '../../app/provider';
import type { AppStore } from '../../app/store';
import { useBodyClass } from '../../hooks/useBodyClass';
import { useLinger } from '../../hooks/useLinger';
import { hasNext, queueOf, trackOf } from '../../player/player';
import { ms, returnFocus } from '../../ui';
import NowPlaying from './NowPlaying';
import PlayerBar from './PlayerBar';
import Queue from './Queue';

function useTrackEffects(app: AppStore) {
  const hasTrack = usePlayer((state) => trackOf(state) != null);
  const hasCurrent = usePlayer((state) => state.current != null);
  const idle = usePlayer((state) => state.status.paused || state.current == null);
  const nowOpen = useApp((state) => state.nowOpen);
  const queueOpen = useApp((state) => state.queueOpen);

  useBodyClass('np-open', nowOpen && hasTrack && hasCurrent);
  useBodyClass('paused', idle);

  useEffect(() => {
    if (hasTrack) return;
    if (nowOpen) app.getState().closeNow();
    if (queueOpen) app.getState().closeQueue();
  }, [app, hasTrack, nowOpen, queueOpen]);
}

export default function PlayerArea({ nav, actions }: { nav: Navigation; actions: Actions }) {
  const showFormat = useApp((state) => state.fmt);
  const store = usePlayerStore();
  const app = useAppStore();
  const track = usePlayer(trackOf);
  const queue = usePlayer(queueOf);
  const current = usePlayer((state) => state.current);
  const status = usePlayer((state) => state.status);
  const shuffle = usePlayer((state) => state.shuffle);
  const repeat = usePlayer((state) => state.repeat);
  const pending = usePlayer((state) => state.pending);
  const next = usePlayer(hasNext);
  const nowOpen = useApp((state) => state.nowOpen);
  const nowRestored = useApp((state) => state.nowRestored);
  const queueOpen = useApp((state) => state.queueOpen);
  const nowRef = useRef<HTMLButtonElement>(null);
  const queueRef = useRef<HTMLButtonElement>(null);
  const shown = useRef({ now: false, queue: false });
  const ready = track != null && current != null;
  const nowShown = nowOpen && ready;
  const queueShown = queueOpen && !nowOpen && ready;
  const nowKept = useLinger(nowShown, ms('--medium', 200));
  const queueKept = useLinger(queueShown, ms('--quick', 120));

  useTrackEffects(app);

  const nowOpener = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    if (!nowShown) return;
    const active = document.activeElement;

    nowOpener.current = active instanceof HTMLButtonElement && active.closest('footer') ? active : nowRef.current;
  }, [nowShown]);

  useEffect(() => {
    const was = shown.current;

    shown.current = { now: nowShown, queue: queueShown };
    if (was.now && !nowShown) returnFocus(nowOpener, nav.headingRef);
    else if (was.queue && !queueShown) returnFocus(queueRef, nav.headingRef);
  }, [nowShown, queueShown, nav.headingRef]);

  const player = store.getState();
  const { closeQueue, toggleQueue } = app.getState();
  const codec = (track?.Media?.[0]?.audioCodec ?? '').toUpperCase();
  const format = showFormat && track && status.rate ? [codec, khz(status.rate)].filter(Boolean).join(' · ') : '';

  return (
    <>
      {queueKept && ready && (
        <Queue
          closing={!queueShown}
          track={track}
          queue={queue}
          current={current}
          onjump={actions.jump}
          onclose={closeQueue}
          onmenu={actions.queueMenu}
          onmove={actions.move}
          onartist={actions.toArtist}
          onalbum={actions.toAlbum}
        />
      )}
      {nowKept && ready && (
        <NowPlaying
          closing={!nowShown}
          track={track}
          queue={queue}
          current={current}
          onjump={actions.jump}
          onclose={nav.back}
          onmenu={actions.queueMenu}
          onmove={actions.move}
          onartist={actions.toArtist}
          onalbum={actions.toAlbum}
          position={status.position}
          onseek={(at) => void player.seek(at)}
          format={format}
          still={nowRestored}
        />
      )}
      <PlayerBar
        track={track}
        hasNext={next}
        paused={status.paused}
        position={status.position}
        error={status.error}
        format={format}
        shuffle={shuffle}
        repeat={repeat}
        buffering={pending != null && !pending.quiet}
        queueOpen={queueOpen}
        nowRef={nowRef}
        queueRef={queueRef}
        headingRef={nav.headingRef}
        onqueue={toggleQueue}
        onpause={player.setPaused}
        onprev={() => void player.prev()}
        onnext={() => void player.next()}
        onseek={(at) => void player.seek(at)}
        onshuffle={player.setShuffle}
        onrepeat={(mode) => store.setState({ repeat: mode })}
        onnow={nav.openNow}
        onartist={actions.toArtist}
        onalbum={actions.toAlbum}
      />
    </>
  );
}
