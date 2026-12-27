import { invoke } from '@tauri-apps/api/core';
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { byline, time, trackArt, type Repeat, type Track } from '../../api';
import { MOD, ms } from '../../ui';
import Art from '../layout/Art';
import Icon from '../layout/Icon';
import { useApp, useAppStore } from '../../app/provider';
import TrackLink from './TrackLink';

type Props = {
  track: Track | null;
  hasNext: boolean;
  paused: boolean;
  position: number;
  error: string | null;
  format: string;
  shuffle: boolean;
  repeat: Repeat;
  buffering: boolean;
  queueOpen: boolean;
  nowRef: RefObject<HTMLButtonElement | null>;
  queueRef: RefObject<HTMLButtonElement | null>;
  headingRef: RefObject<HTMLElement | null>;
  onqueue: () => void;
  onpause: (paused: boolean) => void;
  onprev: () => void;
  onnext: () => void;
  onseek: (at: number) => void;
  onshuffle: (on: boolean) => void;
  onrepeat: (mode: Repeat) => void;
  onnow: () => void;
  onartist?: (t: Track) => void;
  onalbum?: (t: Track) => void;
};

const nextRepeat: Record<Repeat, Repeat> = { off: 'all', all: 'one', one: 'off' };
const pct = (value: number, max: number) => ({ '--p': `${max > 0 ? (value / max) * 100 : 0}%` }) as CSSProperties;
const THUMB = 12;

function SeekBar({ position, length, disabled, onseek }: { position: number; length: number; disabled: boolean; onseek: (at: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const down = useRef(false);
  const grab = useRef<{ x: number; secs: number } | null>(null);

  const commit = (at: number) => {
    setDrag(null);
    onseek(at);
  };

  const shown = drag ?? position;

  const release = useEffectEvent((x: number) => {
    if (!down.current) return;
    const still = grab.current && Math.abs(x - grab.current.x) < 3;

    down.current = false;
    grab.current = null;
    if (still) setDrag(null);
    else if (drag !== null) commit(drag);
  });

  useEffect(() => {
    const up = (e: PointerEvent) => release(e.clientX);

    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);

    return () => {
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
  }, []);

  return (
    <>
      <span id="pos">{time(shown)}</span>
      <input
        id="seek"
        type="range"
        min="0"
        max={length}
        step="1"
        value={shown}
        aria-label="Seek"
        title="Seek (← →)"
        aria-valuetext={`${time(shown)} of ${time(length)}`}
        disabled={disabled}
        style={pct(shown, length)}
        onPointerDown={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const run = r.width - THUMB;
          const off = e.clientX - (r.left + THUMB / 2 + (length > 0 ? shown / length : 0) * run);

          down.current = true;
          grab.current = run > 0 && Math.abs(off) <= THUMB / 2 + 2 ? { x: e.clientX, secs: (off * length) / run } : null;
        }}
        onChange={(e) => {
          const at = Math.min(length, Math.max(0, Math.round(Number(e.target.value) - (grab.current?.secs ?? 0))));

          if (down.current) setDrag(at);
          else commit(at);
        }}
        onBlur={() => drag !== null && commit(drag)}
      />
      <span id="dur">{time(length)}</span>
    </>
  );
}

export default function PlayerBar(props: Props) {
  const { track, hasNext, paused: isPaused, error, format, shuffle, repeat, buffering, queueOpen } = props;
  const { nowRef, queueRef, headingRef, onqueue, onpause, onprev, onnext, onseek, onshuffle, onrepeat, onnow, onartist, onalbum } = props;

  const volume = useApp((s) => s.volume);
  const muted = useApp((s) => s.muted);
  const fullscreen = useApp((s) => s.fullscreen);
  const { setVolume, toggleMute, setFullscreen } = useAppStore().getState();
  const [ring, setRing] = useState(false);

  const length = track ? Math.floor((track.duration ?? 0) / 1000) : 0;
  const paused = !track || isPaused;
  const title = track ? (track.title ?? '') : error || 'Not playing';
  const level = muted ? 0 : volume;
  const wheel = useRef(0);

  const toggleRef = useRef<HTMLButtonElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!hasNext && document.activeElement === nextRef.current) toggleRef.current?.focus();
  }, [hasNext]);

  useEffect(() => {
    if (!track && document.activeElement === document.body) headingRef.current?.focus({ preventScroll: true });
  }, [track, headingRef]);

  useEffect(() => {
    if (!buffering) return;
    const id = setTimeout(() => setRing(true), 2000);

    return () => {
      clearTimeout(id);
      setRing(false);
    };
  }, [buffering]);

  useEffect(() => {
    invoke('volume', { volume: muted ? 0 : (volume / 100) ** 2 }).catch(() => {});
  }, [volume, muted]);

  return (
    <footer aria-label="Player">
      <div className="now">
        <button type="button" className="art-btn" aria-label="Open now playing" title="Now playing" disabled={!track} onClick={onnow}>
          <Art id="player-art" path={track ? trackArt(track) : undefined} px={104} fade={ms('--slow', 300)} />
        </button>
        <div className="meta swap" key={track?.ratingKey ?? 'none'}>
          <span className="t" id="title" title={title}>
            {title}
          </span>
          {track && (onartist ?? onalbum) ? (
            <span className="a links" title={byline(track)}>
              <TrackLink text={track.grandparentTitle} track={track} go={track.grandparentRatingKey ? onartist : undefined} />
              {track.grandparentTitle && track.parentTitle && <span className="sep">&nbsp;·&nbsp;</span>}
              <TrackLink text={track.parentTitle} track={track} go={track.parentRatingKey ? onalbum : undefined} />
            </span>
          ) : (
            <span className="a" title={track ? byline(track) : ''}>
              {track ? byline(track) : ''}
            </span>
          )}
          {format && (
            <span className="fmt" id="fmt">
              {format}
            </span>
          )}
        </div>
      </div>
      <div className="center">
        <div className="controls">
          <button
            type="button"
            className="icon-btn mode"
            id="shuffle"
            aria-label="Shuffle"
            aria-pressed={shuffle}
            title={`Shuffle: ${shuffle ? 'on' : 'off'}`}
            onClick={() => onshuffle(!shuffle)}
          >
            <Icon name="shuffle" />
          </button>
          <button type="button" className="icon-btn" id="prev" aria-label="Previous" title={`Previous (${MOD}+←)`} disabled={!track} onClick={onprev}>
            <Icon name="prev" />
          </button>
          <button
            type="button"
            id="toggle"
            ref={toggleRef}
            aria-label={paused ? 'Play' : 'Pause'}
            title={`${paused ? 'Play' : 'Pause'} (Space)`}
            aria-busy={buffering}
            className={ring && buffering ? 'busy' : undefined}
            disabled={!track}
            onClick={() => onpause(!isPaused)}
          >
            {paused ? <Icon name="play" /> : <Icon name="pause" />}
          </button>
          <button
            type="button"
            className="icon-btn"
            id="next"
            ref={nextRef}
            aria-label="Next"
            title={`Next (${MOD}+→)`}
            disabled={!track || !hasNext}
            onClick={onnext}
          >
            <Icon name="next" />
          </button>
          <button
            type="button"
            className="icon-btn mode"
            id="repeat"
            aria-label={`Repeat: ${repeat}`}
            aria-pressed={repeat !== 'off'}
            title={`Repeat: ${repeat}`}
            onClick={() => onrepeat(nextRepeat[repeat])}
          >
            <Icon name="repeat" />
            {repeat === 'one' && (
              <span className="one" aria-hidden="true">
                1
              </span>
            )}
          </button>
        </div>
        <div className="seekrow">
          <SeekBar key={track?.ratingKey} position={track ? props.position : 0} length={length} disabled={!track} onseek={onseek} />
        </div>
      </div>
      <div className="right">
        <button type="button" className="icon-btn" id="np-open" ref={nowRef} aria-label="Now playing" title="Now playing" disabled={!track} onClick={onnow}>
          <Icon name="up" />
        </button>
        <button
          type="button"
          className="icon-btn"
          id="queue-btn"
          ref={queueRef}
          aria-label="Queue"
          title="Queue"
          aria-pressed={queueOpen}
          disabled={!track}
          onClick={onqueue}
        >
          <Icon name="queue" />
        </button>
        {fullscreen && (
          <button type="button" className="icon-btn" aria-label="Exit fullscreen" title="Exit fullscreen (F11)" onClick={() => setFullscreen(false)}>
            <Icon name="shrink" />
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          id="mute"
          aria-label={level === 0 ? 'Unmute' : 'Mute'}
          title={level === 0 ? 'Unmute (M)' : 'Mute (M)'}
          onClick={toggleMute}
        >
          {level === 0 ? <Icon name="muted" /> : <Icon name="volume" />}
        </button>
        <input
          id="vol"
          type="range"
          min="0"
          max="100"
          value={level}
          aria-label="Volume"
          title={`Volume ${level}% (${MOD}+↑/↓)`}
          style={pct(level, 100)}
          onChange={(e) => setVolume(Number(e.target.value))}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) < 1) return;
            wheel.current += e.deltaY;
            if (Math.abs(wheel.current) < 50) return;
            if (!(muted && wheel.current > 0)) setVolume(level - Math.sign(wheel.current) * 5);
            wheel.current = 0;
          }}
        />
      </div>
    </footer>
  );
}
