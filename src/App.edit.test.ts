import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { cfg, nav, row, start } from './test/app';
import { createAppStore } from './lib/app/store';
import { createEditor } from './lib/app/editor';
import { createPlayerStore } from './lib/player/player';
import { plexCalls, sent, serve, state, tracks } from './test/plex';

beforeEach(() => serve());
afterEach(() => vi.unstubAllEnvs());

const openMix = async () => {
  await start();
  fireEvent.click(row('Mix'));
  await screen.findByText('Song 1');
};

const removeOutsideTheList = async () => {
  const player = createPlayerStore(() => cfg);
  const store = createAppStore(cfg, player);
  const editor = createEditor(store, player, new QueryClient());

  await editor.removeTrack({ ratingKey: 'p1', title: 'Mix' }, { ratingKey: '1', title: 'Song 1', playlistItemID: 11 });

  return store;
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

  it('opens Add to playlist at once while an album loads, and says when the playlists cannot load', async () => {
    await start();
    fireEvent.click(nav('Albums'));
    await screen.findByText('Record');

    let release = () => {};

    state.hold = { path: /al1\/children/, until: new Promise<void>((done) => (release = done)) };
    fireEvent.click(screen.getByRole('button', { name: 'More options for Record' }));
    fireEvent.click(menuItem('Add to playlist…'));
    const create = await screen.findByRole<HTMLButtonElement>('button', { name: 'Create' });

    fireEvent.input(screen.getByLabelText('New playlist'), { target: { value: 'Soon' } });
    expect(create.disabled).toBe(true);
    release();
    await waitFor(() => expect(create.disabled).toBe(false));
    fireEvent.input(screen.getByLabelText('New playlist'), { target: { value: '   ' } });
    expect(create.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
    state.hold = null;
    state.fail = /playlists\?playlistType/;
    fireEvent.click(screen.getByRole('button', { name: 'More options for Record' }));
    fireEvent.click(menuItem('Add to playlist…'));
    await screen.findByText('Could not load your playlists.');
  });

  it('drops the Undo of a removal once another server is signed in', async () => {
    const store = await removeOutsideTheList();
    const undo = store.getState().undo!;

    store.setState({ cfg: { url: 'http://other', token: 't' } });
    undo();
    await new Promise((r) => setTimeout(r, 20));
    expect(plexCalls().filter((c) => String(c.args.url).startsWith('http://other'))).toEqual([]);
  });

  it('puts a removed track back at the end when its old place in the list is unknown', async () => {
    const store = await removeOutsideTheList();

    store.getState().undo!();
    await waitFor(() => expect(plexCalls('PUT')).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 20));

    expect(plexCalls('PUT').map((c) => String(c.args.url))).toEqual([expect.stringMatching(/\/playlists\/p1\/items\?uri=/)]);
  });

  it('removes a track from the playlist and reports a failure', async () => {
    await openMix();
    fireEvent.contextMenu(row('Song 3'));
    state.hold = { path: /playlists\/p1\/items$/, until: new Promise(() => {}) };
    fireEvent.click(menuItem('Remove from this playlist'));
    await screen.findByText('Removed from Mix');
    expect(screen.queryByText('Song 3')).toBeNull();
    state.hold = null;
    expect(plexCalls('DELETE').at(-1)?.args.url).toContain('/playlists/p1/items/13');
    const undo = screen.getByRole('button', { name: 'Undo' });

    fireEvent.click(undo);
    fireEvent.transitionEnd(undo);
    expect(document.querySelector('.notice')!.textContent).toContain('Removed from Mix');
    await screen.findByText('Put back in Mix');
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();

    expect(plexCalls('PUT').map((c) => (c.args.url as string).replace('http://plex', ''))).toEqual([
      expect.stringMatching(/^\/playlists\/p1\/items\?uri=/),
      '/playlists/p1/items/13/move?after=12',
    ]);

    state.fail = /items\/12/;
    fireEvent.contextMenu(row('Song 2'));
    fireEvent.click(menuItem('Remove from this playlist'));
    await screen.findByText(/Could not remove the track/);
  });

  it('holds the Undo notice while it has keyboard focus, and hands focus to the heading when it goes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    onTestFinished(() => void vi.useRealTimers());
    await openMix();
    fireEvent.contextMenu(row('Song 3'));
    fireEvent.click(menuItem('Remove from this playlist'));
    const undo = await screen.findByRole('button', { name: 'Undo' });

    fireEvent.focus(undo);
    undo.focus();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(document.querySelector('.notice.shown')).toBeTruthy();
    expect(document.activeElement).toBe(undo);
    fireEvent.click(undo);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  const removeTwoHoldingTheFirst = async () => {
    await openMix();

    let release = () => {};

    state.hold = { path: /playlists\/p1\/items\/12/, until: new Promise<void>((done) => (release = done)) };

    for (const song of ['Song 2', 'Song 3']) {
      fireEvent.contextMenu(row(song));
      fireEvent.click(menuItem('Remove from this playlist'));
    }

    const undo = await screen.findByRole('button', { name: 'Undo' });

    undo.focus();

    return { undo, release };
  };

  it('keeps focus on Undo when the next notice brings its own Undo', async () => {
    const { undo, release } = await removeTwoHoldingTheFirst();

    release();
    await waitFor(() => expect(plexCalls('DELETE')).toHaveLength(2));
    await new Promise((done) => setTimeout(done, 50));
    expect(document.activeElement).toBe(undo);
  });

  it('hands focus to the heading when a new notice replaces a focused Undo', async () => {
    const { release } = await removeTwoHoldingTheFirst();

    state.fail = /items\/12/;
    release();
    await screen.findByText(/Could not remove the track/);
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  });

  it('animates a dialog out on Escape and closes it on a backdrop click', async () => {
    await openMix();
    fireEvent.click(screen.getByRole('button', { name: 'Playlist options' }));
    fireEvent.click(menuItem('Rename…'));
    const dialog = (await screen.findByLabelText('Name')).closest('dialog')!;

    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    expect(dialog.classList.contains('closing')).toBe(true);
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Playlist options' }));
    fireEvent.click(menuItem('Rename…'));
    const again = (await screen.findByLabelText('Name')).closest('dialog')!;

    vi.spyOn(again, 'getBoundingClientRect').mockReturnValue({ left: 100, right: 500, top: 100, bottom: 300, width: 400, height: 200 } as DOMRect);
    fireEvent.pointerDown(again);
    fireEvent.click(again, { clientX: 200, clientY: 200 });
    expect(again.classList.contains('closing')).toBe(false);
    fireEvent.pointerDown(within(again).getByLabelText('Name'));
    fireEvent.click(again, { clientX: 20, clientY: 20 });
    expect(again.classList.contains('closing')).toBe(false);
    fireEvent.pointerDown(again);
    fireEvent.click(again, { clientX: 20, clientY: 20 });
    expect(again.classList.contains('closing')).toBe(true);
  });

  it('opens a dialog right after another closes with its own name, not the one typed before', async () => {
    await openMix();
    fireEvent.click(screen.getByRole('button', { name: 'Playlist options' }));
    fireEvent.click(menuItem('Rename…'));
    const first = await screen.findByLabelText<HTMLInputElement>('Name');
    const title = first.value;

    fireEvent.input(first, { target: { value: 'Draft' } });
    fireEvent(first.closest('dialog')!, new Event('cancel', { cancelable: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Playlist options' }));
    fireEvent.click(menuItem('Rename…'));
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe(title);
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
    state.hold = { path: /playlists\?playlistType/, until: new Promise(() => {}) };
    fireEvent.contextMenu(row('Mix'));
    fireEvent.click(menuItem('Rename…'));
    fireEvent.input(await screen.findByLabelText('Name'), { target: { value: 'Moods' } });
    fireEvent.submit(screen.getByLabelText('Name').closest('form')!);
    await screen.findByText('Renamed to Moods');
    expect(screen.getByRole('button', { name: 'Play Moods' })).toBeTruthy();
    fireEvent.contextMenu(row('Moods'));
    fireEvent.click(menuItem('Delete…'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Deleted Moods');
    expect(screen.queryByRole('button', { name: 'Play Moods' })).toBeNull();
    state.hold = null;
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

  it('shows track quality in rows once turned on', async () => {
    await start();
    fireEvent.click(await screen.findByText('Mix'));
    await screen.findByText('Song 1');
    expect(screen.queryAllByText('FLAC')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Show quality in track lists' }));
    fireEvent.click(nav('Playlists'));
    fireEvent.click(await screen.findByText('Mix'));
    expect((await screen.findAllByText('FLAC')).length).toBeGreaterThan(0);
  });

  it('edits settings: shows the format toggle, audio details and saves', async () => {
    vi.stubEnv('VITE_BUILD', 'abc1234 · 2026-12-08');
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    await screen.findByRole('heading', { name: 'Audio' });
    expect(screen.getByText('Build abc1234 · 2026-12-08')).toBeTruthy();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show audio format' }));
    expect(localStorage.getItem('format')).toBe('1');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Show quality in track lists' }));
    expect(localStorage.getItem('quality')).toBe('1');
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
