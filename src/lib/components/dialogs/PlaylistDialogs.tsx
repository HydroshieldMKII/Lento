import { useState, type KeyboardEvent, type SubmitEvent } from 'react';
import type { Playlist, Track } from '../../api';
import type { Ask } from '../../app/store';
import Dialog from './Dialog';

type Props = {
  ask: Ask;
  closing?: boolean;
  onclose: () => void;
  onadd: (p: Playlist | null, tracks: Track[], name: string) => void;
  onrename: (p: Playlist, name: string) => void;
  ondelete: (p: Playlist) => void;
};

const STEP: Record<string, (i: number, n: number) => number> = {
  ArrowDown: (i, n) => Math.min(n - 1, i + 1),
  ArrowUp: (i) => Math.max(0, i - 1),
  Home: () => 0,
  End: (_, n) => n - 1,
};

function move(e: KeyboardEvent<HTMLDivElement>) {
  const step = STEP[e.key];

  if (!step) return;
  const all = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('.dialog-item')];

  all[step(all.indexOf(e.target as HTMLButtonElement), all.length)]?.focus();
  e.preventDefault();
}

export default function PlaylistDialogs({ ask, closing = false, onclose, onadd, onrename, ondelete }: Props) {
  const [name, setName] = useState(ask.kind === 'rename' ? ask.p.title : '');
  const [stop, setStop] = useState(0);

  const actions = (submit: string) => (
    <div className="form-actions">
      <button type="button" className="btn ghost" onClick={onclose}>
        Cancel
      </button>
      <button type="submit" className="btn filled" disabled={!name.trim() || (ask.kind === 'add' && !ask.lists)}>
        {submit}
      </button>
    </div>
  );

  if (ask.kind === 'add') {
    const { tracks, lists } = ask;

    const create = (e: SubmitEvent) => {
      e.preventDefault();
      onadd(null, tracks, name);
    };

    return (
      <Dialog title="Add to playlist" onclose={onclose} closing={closing}>
        {!lists && (
          <div className="dialog-list loading">
            <p className="dialog-note">Loading playlists…</p>
          </div>
        )}
        {ask.failed && <p className="dialog-note">Could not load your playlists.</p>}
        {lists && lists.length > 0 && (
          <div className="dialog-list" onKeyDown={move}>
            {lists.map((p, i) => (
              <button
                key={p.ratingKey}
                type="button"
                className="dialog-item"
                tabIndex={i === stop ? 0 : -1}
                onFocus={() => setStop(i)}
                title={p.title}
                onClick={() => onadd(p, tracks, name)}
              >
                {p.title}
              </button>
            ))}
          </div>
        )}
        <form className="dialog-form" onSubmit={create}>
          <label>
            New playlist
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" required />
          </label>
          {actions('Create')}
        </form>
      </Dialog>
    );
  }

  const p = ask.p;

  if (ask.kind === 'rename') {
    const save = (e: SubmitEvent) => {
      e.preventDefault();
      onrename(p, name);
    };

    return (
      <Dialog title="Rename playlist" onclose={onclose} closing={closing}>
        <form className="dialog-form" onSubmit={save}>
          <label>
            Name
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </label>
          {actions('Save')}
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog title="Delete playlist" onclose={onclose} closing={closing}>
      <p className="dialog-note">Delete “{p.title}” from your Plex server? Its tracks stay in the library.</p>
      <div className="form-actions">
        <button type="button" className="btn ghost" onClick={onclose}>
          Cancel
        </button>
        <button type="button" className="btn filled danger" onClick={() => ondelete(p)}>
          Delete
        </button>
      </div>
    </Dialog>
  );
}
