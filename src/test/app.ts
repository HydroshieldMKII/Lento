import { render, screen, within } from '@testing-library/svelte';
import App from '../App.svelte';
import { player } from '../lib/player/player.svelte';

export const cfg = { url: 'http://plex', token: 't' };

export async function start(storage: Record<string, string> = {}) {
  localStorage.clear();
  localStorage.setItem('cfg', JSON.stringify(cfg));
  for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
  player.clear();
  player.repeat = 'off';
  player.shuffle = false;
  const r = render(App);
  await screen.findByText('Mix');
  return r;
}

export const row = (title: string) => within(document.getElementById('content')!).getByText(title).closest('button')!;
export const nav = (name: string) => screen.getAllByRole('button', { name }).find((b) => b.classList.contains('nav'))!;
