export type MenuItem = { label: string; run: () => void; danger?: boolean };

export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export const afterRender = () => new Promise<void>((done) => setTimeout(done));

export const refocus = (id: string) =>
  afterRender().then(() => {
    if (document.activeElement !== document.body) return;
    const b = document.getElementById(id) as HTMLButtonElement | null;
    (b && !b.disabled ? b : document.getElementById('heading'))?.focus();
  });
