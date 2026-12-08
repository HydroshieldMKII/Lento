import type { Track } from '../../api';

type Props = { text: string | undefined; track: Track; go: ((t: Track) => void) | undefined };

export default function TrackLink({ text, track, go }: Props) {
  if (!go) return <span>{text ?? ''}</span>;

  return (
    <button type="button" className="link" onClick={() => go(track)}>
      {text ?? ''}
    </button>
  );
}
