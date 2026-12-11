type Action = { label: string; kind: 'filled' | 'outline'; run: () => void };
type Props = { line: string; detail?: string; actions?: Action[]; status?: boolean };

export default function StateView({ line, detail, actions = [], status = false }: Props) {
  return (
    <div className="state" role={status ? 'status' : undefined}>
      <p className="line">{line}</p>
      {detail && <p className="detail">{detail}</p>}
      {actions.length > 0 && (
        <div className="actions">
          {actions.map((a) => (
            <button key={a.label} type="button" className={`btn ${a.kind}`} onClick={a.run}>
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
