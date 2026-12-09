import { useEffect, useState } from 'react';

export function useLinger(on: boolean, ms: number) {
  const [kept, setKept] = useState(on);

  if (on && !kept) setKept(true);

  useEffect(() => {
    if (on) return;
    const id = setTimeout(() => setKept(false), ms);

    return () => clearTimeout(id);
  }, [on, ms]);

  return kept;
}
