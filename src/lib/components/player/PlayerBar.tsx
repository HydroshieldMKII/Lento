import { invoke } from '@tauri-apps/api/core';
import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from 'react';
import { byline, time, trackArt, type Repeat, type Track } from '../../api';
import Art from '../layout/Art';
import Icon from '../layout/Icon';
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

function savedVolume() {
  const stored = Number(localStorage.getItem('volume') ?? 100);
  return Number.isFinite(stored) ? Math.min(100, Math.max(0, stored)) : 100;
}

export default function PlayerBar(props: Props) {
  const { track, hasNext, paused: isPaused, error, format, shuffle, repeat, buffering, queueOpen } = props;
  const { onqueue, onpause, onprev, onnext, onseek, onshuffle, onrepeat, onnow, onartist, onalbum } = props;

  const [drag, setDrag] = useState<number | null>(null);
  const [dragFor, setDragFor] = useState(track?.ratingKey);
  if (dragFor !== track?.ratingKey) {
    setDragFor(track?.ratingKey);
    setDrag(null);
  }

  const [volume, setVolume] = useState(savedVolume);
  const [muted, setMuted] = useState(false);
  const [ring, setRing] = useState(false);
  if (!buffering && ring) setRing(false);

  const length = track ? Math.floor((track.duration ?? 0) / 1000) : 0;
  const position = !track ? 0 : (drag ?? props.position);
  const paused = !track || isPaused;
  const title = track ? (track.title ?? '') : error || 'Not playing';
  const level = muted ? 0 : volume;

  useEffect(() => {
    if (!hasNext && document.activeElement?.id === 'next') document.getElementById('toggle')?.focus();
  }, [hasNext]);

  useEffect(() => {
    if (!track && document.activeElement === document.body) document.getElementById('heading')?.focus({ preventScroll: true });
  }, [track]);

  useEffect(() => {
    if (!buffering) return;
    const id = setTimeout(() => setRing(true), 2000);
    return () => clearTimeout(id);
  }, [buffering]);

  useEffect(() => {
    localStorage.setItem('volume', String(volume));
    invoke('volume', { volume: muted ? 0 : volume / 100 }).catch(() => {});
  }, [volume, muted]);

  const seekRef = useRef<HTMLInputElement>(null);
  const commitSeek = useEffectEvent((at: number) => {
    setDrag(null);
    onseek(at);
  });
  useEffect(() => {
    const el = seekRef.current;
    if (!el) return;
    const commit = () => commitSeek(Number(el.value));
    el.addEventListener('change', commit);
    return () => el.removeEventListener('change', commit);
  }, []);

  const release = () => setTimeout(() => setDrag(null));

  return (
    <footer aria-label="Player">
      <div className="now">
        <button type="button" className="art-btn" aria-label="Open now playing" title="Now playing" disabled={!track} onClick={onnow}>
          <Art id="player-art" path={track ? trackArt(track) : undefined} px={104} fade={200} />
        </button>
        <div className="meta">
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
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
            </svg>
          </button>
          <button type="button" className="icon-btn" id="prev" aria-label="Previous" title="Previous (Ctrl+←)" disabled={!track} onClick={onprev}>
            <svg className="solid" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="5" y="5" width="2.2" height="14" rx="1" />
              <path d="M19 5.8v12.4a1 1 0 0 1-1.5.9L8.6 12.9a1 1 0 0 1 0-1.8l8.9-6.2a1 1 0 0 1 1.5.9z" />
            </svg>
          </button>
          <button
            type="button"
            id="toggle"
            aria-label={paused ? 'Play' : 'Pause'}
            title={`${paused ? 'Play' : 'Pause'} (Space)`}
            aria-busy={buffering}
            className={ring ? 'busy' : undefined}
            disabled={!track}
            onClick={() => onpause(!isPaused)}
          >
            {paused ? (
              <Icon name="play" />
            ) : (
              <svg className="solid" viewBox="0 0 24 24" aria-hidden="true">
                <rect x="6" y="4.5" width="4" height="15" rx="1.2" />
                <rect x="14" y="4.5" width="4" height="15" rx="1.2" />
              </svg>
            )}
          </button>
          <button type="button" className="icon-btn" id="next" aria-label="Next" title="Next (Ctrl+→)" disabled={!track || !hasNext} onClick={onnext}>
            <svg className="solid" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="16.8" y="5" width="2.2" height="14" rx="1" />
              <path d="M5 5.8v12.4a1 1 0 0 0 1.5.9l8.9-6.2a1 1 0 0 0 0-1.8L6.5 4.9A1 1 0 0 0 5 5.8z" />
            </svg>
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
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m17 2 4 4-4 4" />
              <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
              <path d="m7 22-4-4 4-4" />
              <path d="M21 13v1a4 4 0 0 1-4 4H3" />
            </svg>
            {repeat === 'one' && (
              <span className="one" aria-hidden="true">
                1
              </span>
            )}
          </button>
        </div>
        <div className="seekrow">
          <span id="pos">{time(position)}</span>
          <input
            id="seek"
            ref={seekRef}
            type="range"
            min="0"
            max={length}
            step="1"
            value={position}
            aria-label="Seek"
            aria-valuetext={`${time(position)} of ${time(length)}`}
            disabled={!track}
            style={pct(position, length)}
            onChange={(e) => setDrag(Number(e.target.value))}
            onPointerUp={release}
            onPointerCancel={release}
          />
          <span id="dur">{time(length)}</span>
        </div>
      </div>
      <div className="right">
        <button type="button" className="icon-btn" id="np-open" aria-label="Now playing" title="Now playing" disabled={!track} onClick={onnow}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 15 6-6 6 6" />
          </svg>
        </button>
        <button type="button" className="icon-btn" id="queue-btn" aria-label="Queue" title="Queue" aria-pressed={queueOpen} disabled={!track} onClick={onqueue}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h13M3 12h13M3 18h9" />
            <path d="M17 14v6l4-3z" />
          </svg>
        </button>
        <button
          type="button"
          className="icon-btn"
          id="mute"
          aria-label={muted ? 'Unmute' : 'Mute'}
          title={muted ? 'Unmute' : 'Mute'}
          onClick={() => setMuted(!muted)}
        >
          {muted ? (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 5 6 9H3v6h3l5 4z" />
              <path d="m16 9 6 6M22 9l-6 6" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M11 5 6 9H3v6h3l5 4z" />
              <path d="M15.5 8.5a5 5 0 0 1 0 7" />
              <path d="M18.5 5.5a9 9 0 0 1 0 13" />
            </svg>
          )}
        </button>
        <input
          id="vol"
          type="range"
          min="0"
          max="100"
          value={level}
          aria-label="Volume"
          style={pct(level, 100)}
          onChange={(e) => {
            setVolume(Number(e.target.value));
            setMuted(false);
          }}
        />
      </div>
    </footer>
  );
}
