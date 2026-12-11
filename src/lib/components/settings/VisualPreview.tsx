import { coverSrc, trackArt } from '../../api';
import { useShared } from '../../app/context';
import { usePlayer } from '../../app/provider';
import { useVisible } from '../../hooks/useVisible';
import { trackOf } from '../../player/player';
import { demoLevels, type Detail, type PulseMode } from '../../pulse';
import Pulse from '../player/Pulse';

const demo = () => demoLevels(performance.now());

export default function VisualPreview({ mode, detail }: { mode: PulseMode; detail: Detail }) {
  const { served } = useShared();
  const track = usePlayer(trackOf);
  const art = track && trackArt(track);
  const visible = useVisible();

  return (
    <div className="visual-preview">
      <Pulse key={mode + detail} src={served && art ? coverSrc(served, art, 320) : undefined} levels={demo} mode={mode} detail={detail} active={visible} />
    </div>
  );
}
