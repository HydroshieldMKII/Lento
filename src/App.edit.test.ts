import { fireEvent, screen, waitFor } from '@testing-library/svelte';
import { beforeEach, describe, expect, it } from 'vitest';
import { row, start } from './test/app';
import { plexCalls, sent, serve, state } from './test/plex';

beforeEach(() => serve());

const openMix = async () => {
  await start();
  await fireEvent.click(row('Mix'));
  await screen.findByText('Song 1');
};
const menuItem = (name: string) => screen.getByRole('menuitem', { name });

describe('App editing', () => {
  it('queues a track from its menu, and goes to its artist and album', async () => {
    await openMix();
    await fireEvent.contextMenu(row('Song 1'));
    await fireEvent.click(menuItem('Play next'));
    expect(sent('play').length).toBe(1);
    await fireEvent.contextMenu(row('Song 2'));
    await fireEvent.click(menuItem('Add to queue'));
    await screen.findByText('Added to queue');
    expect(sent('queue').length).toBe(1);
    await fireEvent.contextMenu(row('Song 1'));
    await fireEvent.click(menuItem('Play next'));
    await screen.findByText('Plays next');
    await fireEvent.contextMenu(row('Song 1'));
    await fireEvent.click(menuItem('Go to album'));
    await screen.findByText('2001 · 3 tracks · 10 min');
    await fireEvent.click(screen.getAllByRole('button', { name: /More options for Song 1/ })[0]!);
    await fireEvent.click(menuItem('Go to artist'));
    await screen.findByRole('heading', { name: 'Popular' });
  });

  it('adds a track to a playlist and creates a new one', async () => {
    await openMix();
    await fireEvent.contextMenu(row('Song 1'));
    await fireEvent.click(menuItem('Add to playlist…'));
    await fireEvent.click(await screen.findByRole('button', { name: 'Mix' }));
    await screen.findByText('Added to Mix');
    expect(plexCalls('PUT').at(-1)?.args.url).toContain('/playlists/p1/items?uri=server%3A%2F%2Fm1');
    await fireEvent.contextMenu(row('Song 2'));
    await fireEvent.click(menuItem('Add to playlist…'));
    await fireEvent.input(await screen.findByLabelText('New playlist'), { target: { value: 'Fresh' } });
    await fireEvent.submit(screen.getByLabelText('New playlist').closest('form')!);
    await screen.findByText('Created Fresh');
    expect(plexCalls('POST').at(-1)?.args.url).toContain('title=Fresh');
  });

  it('removes a track from the playlist and reports a failure', async () => {
    await openMix();
    await fireEvent.contextMenu(row('Song 3'));
    await fireEvent.click(menuItem('Remove from this playlist'));
    await screen.findByText('Removed from Mix');
    expect(plexCalls('DELETE').at(-1)?.args.url).toContain('/playlists/p1/items/13');
    state.fail = /items\/12/;
    await fireEvent.contextMenu(row('Song 2'));
    await fireEvent.click(menuItem('Remove from this playlist'));
    await screen.findByText(/Could not remove the track/);
  });

  it('renames and deletes a playlist from its options', async () => {
    await openMix();
    await fireEvent.click(screen.getByRole('button', { name: 'Playlist options' }));
    await fireEvent.click(menuItem('Rename…'));
    const name = await screen.findByLabelText('Name');
    await fireEvent.input(name, { target: { value: 'Renamed' } });
    await fireEvent.submit(name.closest('form')!);
    await screen.findByText('Renamed to Renamed');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Renamed');
    await fireEvent.click(screen.getByRole('button', { name: 'Playlist options' }));
    await fireEvent.click(menuItem('Delete…'));
    await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Deleted Renamed');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Playlists'));
  });

  it('plays, renames and deletes from a playlist card menu', async () => {
    await start();
    await fireEvent.contextMenu(row('Mix'));
    await fireEvent.click(menuItem('Play'));
    await waitFor(() => expect(sent('play').length).toBe(1));
    await fireEvent.click(screen.getByRole('button', { name: 'More options for Mix' }));
    await fireEvent.click(menuItem('Rename…'));
    await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await fireEvent.contextMenu(row('Mix'));
    await fireEvent.click(menuItem('Delete…'));
    await fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Deleted Mix');
  });

  it('plays a card from its play button, and opens an empty playlist instead', async () => {
    await start();
    await fireEvent.click(screen.getByRole('button', { name: 'Play Mix' }));
    await waitFor(() => expect(sent('play').length).toBe(1));
    await fireEvent.click(screen.getByRole('button', { name: 'Play Smart' }));
    await screen.findByText('This smart playlist is empty');
    state.fail = /p1\/items/;
    await fireEvent.click(screen.getByRole('button', { name: /Back to/ }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Play Mix' }));
    await screen.findByText('Could not play Mix');
  });

  it('edits settings: shows the format toggle, audio details and saves', async () => {
    await start();
    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('heading', { name: 'Audio' });
    await fireEvent.click(screen.getByRole('checkbox', { name: 'Show audio format' }));
    expect(localStorage.getItem('fmt')).toBe('0');
    state.fail = /^\/$/;
    await fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByRole('alert');
    state.fail = null;
    await fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 't2' } });
    await fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByText('Mix');
    expect((JSON.parse(localStorage.getItem('cfg')!) as { token: string }).token).toBe('t2');
    await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    await screen.findByText('Mix');
  });
});
