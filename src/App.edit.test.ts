import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nav, row, start } from './test/app';
import { plexCalls, sent, serve, state, tracks } from './test/plex';

beforeEach(() => serve());
afterEach(() => vi.unstubAllEnvs());

const openMix = async () => {
  await start();
  fireEvent.click(row('Mix'));
  await screen.findByText('Song 1');
};

const menuItem = (name: string) => screen.getByRole('menuitem', { name });

describe('App editing', () => {
  it('queues a track from its menu, and goes to its artist and album', async () => {
    await openMix();
    fireEvent.contextMenu(row('Song 1'));
    fireEvent.click(menuItem('Play next'));
    expect(sent('play').length).toBe(1);
    fireEvent.contextMenu(row('Song 2'));
    fireEvent.click(menuItem('Add to queue'));
    await screen.findByText('Added to queue');
    expect(sent('queue').length).toBe(1);
    fireEvent.contextMenu(row('Song 1'));
    fireEvent.click(menuItem('Play next'));
    await screen.findByText('Plays next');
    fireEvent.contextMenu(row('Song 1'));
    fireEvent.click(menuItem('Go to album'));
    await screen.findByText('2001 · 3 tracks · 10 min');
    fireEvent.click(screen.getAllByRole('button', { name: /More options for Song 1/ })[0]!);
    fireEvent.click(menuItem('Go to artist'));
    await screen.findByRole('heading', { name: 'Popular' });
  });

  it('adds a track to a playlist and creates a new one', async () => {
    await openMix();
    fireEvent.contextMenu(row('Song 1'));
    fireEvent.click(menuItem('Add to playlist…'));
    fireEvent.click(await screen.findByRole('button', { name: 'Mix' }));
    await screen.findByText('Added to Mix');
    expect(plexCalls('PUT').at(-1)?.args.url).toContain('/playlists/p1/items?uri=server%3A%2F%2Fm1');
    fireEvent.contextMenu(row('Song 2'));
    fireEvent.click(menuItem('Add to playlist…'));
    fireEvent.input(await screen.findByLabelText('New playlist'), { target: { value: 'Fresh' } });
    fireEvent.submit(screen.getByLabelText('New playlist').closest('form')!);
    await screen.findByText('Created Fresh');
    expect(plexCalls('POST').at(-1)?.args.url).toContain('title=Fresh');
  });

  it('adds a whole album to a new playlist, from its card and from its page', async () => {
    await start();
    fireEvent.click(nav('Albums'));
    await screen.findByText('Record');
    fireEvent.click(screen.getByRole('button', { name: 'More options for Record' }));
    fireEvent.click(menuItem('Add to playlist…'));
    fireEvent.input(await screen.findByLabelText('New playlist'), { target: { value: 'Whole' } });
    fireEvent.submit(screen.getByLabelText('New playlist').closest('form')!);
    await screen.findByText('Created Whole');
    expect(plexCalls('POST').at(-1)?.args.url).toContain(encodeURIComponent(`/library/metadata/${tracks.map((t) => t.ratingKey).join(',')}`));
    fireEvent.click(row('Record'));
    fireEvent.click(await screen.findByRole('button', { name: 'Album options' }));
    state.fail = /al1\/children/;
    fireEvent.click(menuItem('Add to playlist…'));
    await screen.findByText('Could not load Record');
  });

  it('removes a track from the playlist and reports a failure', async () => {
    await openMix();
    fireEvent.contextMenu(row('Song 3'));
    fireEvent.click(menuItem('Remove from this playlist'));
    await screen.findByText('Removed from Mix');
    expect(plexCalls('DELETE').at(-1)?.args.url).toContain('/playlists/p1/items/13');
    state.fail = /items\/12/;
    fireEvent.contextMenu(row('Song 2'));
    fireEvent.click(menuItem('Remove from this playlist'));
    await screen.findByText(/Could not remove the track/);
  });

  it('renames and deletes a playlist from its options', async () => {
    await openMix();
    fireEvent.click(screen.getByRole('button', { name: 'Playlist options' }));
    fireEvent.click(menuItem('Rename…'));
    const name = await screen.findByLabelText('Name');

    fireEvent.input(name, { target: { value: 'Renamed' } });
    fireEvent.submit(name.closest('form')!);
    await screen.findByText('Renamed to Renamed');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Renamed');
    fireEvent.click(screen.getByRole('button', { name: 'Playlist options' }));
    fireEvent.click(menuItem('Delete…'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Deleted Renamed');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Playlists'));
  });

  it('renames and deletes from a playlist card menu, which has no Play item', async () => {
    await start();
    fireEvent.contextMenu(row('Mix'));
    expect(screen.queryByRole('menuitem', { name: 'Play' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'More options for Mix' }));
    fireEvent.click(menuItem('Rename…'));
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    fireEvent.contextMenu(row('Mix'));
    fireEvent.click(menuItem('Delete…'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Deleted Mix');
  });

  it('plays a card from its play button, and opens an empty playlist instead', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Play Mix' }));
    await waitFor(() => expect(sent('play').length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: 'Play Smart' }));
    await screen.findByText('This smart playlist is empty');
    state.fail = /p1\/items/;
    fireEvent.click(screen.getByRole('button', { name: /Back to/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Play Mix' }));
    await screen.findByText('Could not play Mix');
  });

  it('edits settings: shows the format toggle, audio details and saves', async () => {
    vi.stubEnv('VITE_BUILD', 'abc1234 · 2026-12-08');
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('heading', { name: 'Audio' });
    expect(screen.getByText('Build abc1234 · 2026-12-08')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show audio format' }));
    expect(localStorage.getItem('fmt')).toBe('0');
    fireEvent.change(screen.getByRole('combobox', { name: 'Theme' }), { target: { value: 'dark' } });
    expect([document.documentElement.dataset.theme, localStorage.getItem('theme')]).toEqual(['dark', 'dark']);
    fireEvent.change(screen.getByRole('combobox', { name: 'Theme' }), { target: { value: 'auto' } });
    expect(document.documentElement.dataset.theme).toBeUndefined();
    state.fail = /^\/$/;
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByRole('alert');
    state.fail = null;
    fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 't2' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByText('Connection successful');
    expect((JSON.parse(localStorage.getItem('cfg')!) as { token: string }).token).toBe('t2');
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
});
