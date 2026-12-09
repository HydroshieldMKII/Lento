const rows = Array.from({ length: 8 }, (_, i) => i);

export default function Skeleton({ cards, round = false }: { cards: boolean; round?: boolean }) {
  if (cards) {
    return (
      <ul className="grid skeleton" aria-hidden="true">
        {rows.map((i) => (
          <li key={i}>
            <div className={round ? 'card round' : 'card'}>
              <span className="art skel"></span>
              <span className="skel bar" style={{ width: '70%' }}></span>
              <span className="skel bar" style={{ width: '35%' }}></span>
            </div>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <ol className="tracks skeleton" aria-hidden="true">
      {rows.map((i) => (
        <li key={i}>
          <div className="row">
            <span></span>
            <span className="art skel"></span>
            <span className="meta">
              <span className="skel bar" style={{ width: `${55 - i * 3}%` }}></span>
              <span className="skel bar" style={{ width: '30%' }}></span>
            </span>
            <span className="album">
              <span className="skel bar" style={{ width: '45%' }}></span>
            </span>
            <span></span>
          </div>
        </li>
      ))}
    </ol>
  );
}
