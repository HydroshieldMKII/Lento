import { LABELS, type Route } from '../../api';
import { useApp, usePlayer } from '../../app/provider';
import Art from './Art';
import Icon, { type Shape } from './Icon';

type Root = keyof typeof LABELS;
type Props = { root: Root; settings: boolean; inert: boolean; onnav: (r: Root) => void; onsettings: () => void; onopen: (r: Route) => void };

const c = (cx: number, cy: number, r: number) => ({ cx, cy, r });
const list: Shape[] = [{ d: 'M21 15V6' }, c(18.5, 15.5, 2.5), { d: 'M12 12H3' }, { d: 'M16 6H3' }, { d: 'M12 18H3' }];

const items: [Root, Shape[]][] = [
  ['search', [c(11, 11, 7), { d: 'm20 20-3.5-3.5' }]],
  ['playlists', list],
  ['artists', [c(12, 8, 4), { d: 'M4 21a8 8 0 0 1 16 0' }]],
  ['albums', [c(12, 12, 9), c(12, 12, 2.5)]],
  ['recent', [{ d: 'M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z' }, { d: 'M19 16v4M17 18h4' }]],
  ['history', [c(12, 12, 9), { d: 'M12 7v5l3 2' }]],
];

export default function Sidebar({ root, settings, inert, onnav, onsettings, onopen }: Props) {
  const origin = usePlayer((s) => s.origin);
  const here = useApp((s) => ('playlist' in s.route ? s.route.playlist.ratingKey : null));
  const top = useApp((s) => !('playlist' in s.route || 'artist' in s.route || 'album' in s.route));

  return (
    <aside inert={inert}>
      <div className="brand">
        <svg className="brand-mark" viewBox="5 5 38 38" aria-hidden="true">
          <path d="M9 30.5A15 15 0 0 1 39 30.5" strokeWidth="5" />
          <circle cx="24" cy="30" r="4.6" />
        </svg>
        <span>Lento</span>
      </div>
      <nav aria-label="Library">
        {items.map(([key, icon]) => (
          <button
            key={key}
            type="button"
            className="nav"
            aria-label={LABELS[key]}
            title={key === 'search' ? 'Search (/)' : LABELS[key]}
            aria-current={settings || root !== key ? undefined : top ? 'page' : 'true'}
            onClick={() => onnav(key)}
          >
            <Icon shapes={icon} />
            <span className="label">{LABELS[key]}</span>
          </button>
        ))}
      </nav>
      {origin && (
        <nav className="origin" aria-label="Playing from">
          <span className="origin-label" aria-hidden="true">
            Playing from
          </span>
          <button
            type="button"
            className="nav"
            aria-label={`Playing from ${origin.title}`}
            title={origin.title}
            aria-current={!settings && here === origin.ratingKey ? 'page' : undefined}
            onClick={() => onopen({ playlist: origin })}
          >
            <Icon shapes={list} />
            <Art key={origin.ratingKey} path={origin.composite} px={104} />
            <span className="label">{origin.title}</span>
          </button>
        </nav>
      )}
      <div className="spacer"></div>
      <button
        type="button"
        className="nav"
        id="settings-btn"
        aria-label="Settings"
        title="Settings"
        aria-current={settings ? 'page' : undefined}
        onClick={onsettings}
      >
        <Icon name="gear" />
        <span className="label">Settings</span>
      </button>
    </aside>
  );
}
