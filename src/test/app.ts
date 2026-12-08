import { createElement } from 'react';
import { render, screen, within } from '@testing-library/react';
import App from '../App';
import { createPlayerStore, type PlayerStore } from '../lib/player/player';

export const cfg = { url: 'http://plex', token: 't' };

export let player: PlayerStore;

export function mount() {
  player = createPlayerStore(() => cfg);

  return render(createElement(App, { store: player }));
}

export async function start(storage: Record<string, string> = {}) {
  localStorage.clear();
  localStorage.setItem('cfg', JSON.stringify(cfg));
  for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
  const r = mount();

  await screen.findByText('Mix');

  return r;
}

export const row = (title: string) => within(document.getElementById('content')!).getByText(title).closest('button')!;
export const nav = (name: string) => screen.getAllByRole('button', { name }).find((b) => b.classList.contains('nav'))!;
