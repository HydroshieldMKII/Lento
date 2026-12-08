import { useState, type SubmitEvent } from 'react';
import type { Playlist, Track } from '../../api';
import type { Ask } from '../../app/store';
import Dialog from './Dialog';

type Props = {
  ask: Ask;
  onclose: () => void;
  onadd: (p: Playlist | null, tracks: Track[], name: string) => void;
  onrename: (p: Playlist, name: string) => void;
  ondelete: (p: Playlist) => void;
};

export default function PlaylistDialogs({ ask, onclose, onadd, onrename, ondelete }: Props) {
  const [name, setName] = useState(ask.kind === 'rename' ? ask.p.title : '');

  const actions = (submit: string) => (
    <div className="form-actions">
      <button type="button" className="btn ghost" onClick={onclose}>
        Cancel
      </button>
      <button type="submit" className="btn filled">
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
      <Dialog title="Add to playlist" onclose={onclose}>
        {!lists && <p className="dialog-note">Loading playlists…</p>}
        {lists && lists.length > 0 && (
          <div className="dialog-list">
            {lists.map((p) => (
              <button key={p.ratingKey} type="button" className="dialog-item" title={p.title} onClick={() => onadd(p, tracks, name)}>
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
      <Dialog title="Rename playlist" onclose={onclose}>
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
    <Dialog title="Delete playlist" onclose={onclose}>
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
