import { fireEvent, render, screen, waitFor } from '@testing-library/svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.svelte';
import { cfg, nav, row, start } from './test/app';
import { plexCalls, sent, serve, state } from './test/plex';

beforeEach(() => serve());
afterEach(() => vi.unstubAllEnvs());

describe('App navigation', () => {
  it('asks for a server first, then shows the playlists', async () => {
    localStorage.clear();
    render(App);
    await screen.findByRole('heading', { name: 'Plex server' });
    await fireEvent.input(screen.getByLabelText('Server URL'), { target: { value: 'http://plex' } });
    await fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 't' } });
    await fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByText('Mix');
    expect(JSON.parse(localStorage.getItem('cfg')!)).toEqual(cfg);
    expect(sent('set_server').at(-1)?.args).toEqual({ url: 'http://plex', token: 't' });
  });

  it('shows the connect state from the library when no server is set', async () => {
    localStorage.clear();
    render(App);
    await screen.findByRole('heading', { name: 'Plex server' });
    await fireEvent.click(nav('Artists'));
    await screen.findByText('Connect to your Plex server');
    await fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    await screen.findByRole('heading', { name: 'Plex server' });
  });

  it('opens a playlist, plays a row, goes back and forward', async () => {
    await start();
    await fireEvent.click(row('Mix'));
    await screen.findByText('Song 1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Mix');
    await fireEvent.click(row('Song 2'));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 1, at: 0 });
    await fireEvent.click(screen.getByRole('button', { name: /Back to Playlists/ }));
    await screen.findByText('Mix');
    await fireEvent.mouseUp(window, { button: 4 });
    await screen.findByText('Song 1');
    await fireEvent.mouseUp(window, { button: 3 });
    await screen.findByText('Mix');
  });

  it('plays everything and shuffles from a playlist header', async () => {
    await start();
    await fireEvent.click(row('Mix'));
    await screen.findByText('Song 1');
    await fireEvent.click(document.getElementById('play-all')!);
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 0 });
    await fireEvent.click(document.getElementById('shuffle-all')!);
    expect(sent('play').length).toBe(2);
  });

  it('sorts a track list by its columns', async () => {
    await start();
    await fireEvent.click(row('Mix'));
    await screen.findByText('Song 1');
    await fireEvent.click(screen.getByRole('button', { name: 'Title' }));
    await fireEvent.click(screen.getByRole('button', { name: /Title, sorted ascending/ }));
    expect(screen.getByRole('button', { name: /Title, sorted descending/ })).toBeTruthy();
    await fireEvent.click(screen.getByRole('button', { name: 'List order' }));
  });

  it('walks artists, an artist page, its release and the album artist link', async () => {
    await start();
    await fireEvent.click(nav('Artists'));
    await screen.findByText('Band');
    await fireEvent.click(row('Band'));
    await screen.findByRole('heading', { name: 'Popular' });
    expect(screen.getByRole('heading', { name: 'Releases' })).toBeTruthy();
    await fireEvent.click(
      screen
        .getAllByText('Record')
        .find((e) => e.closest('.card'))!
        .closest('button')!,
    );
    await screen.findByText('2001 · 3 tracks · 10 min');
    await fireEvent.click(screen.getByRole('button', { name: 'Band' }));
    await screen.findByRole('heading', { name: 'Popular' });
  });

  it('lists albums, recent tracks and history', async () => {
    await start();
    await fireEvent.click(nav('Albums'));
    await screen.findByText('Band · 2001');
    await fireEvent.click(nav('Recently added'));
    await screen.findByText('Song 3');
    await fireEvent.click(nav('History'));
    await screen.findByText('Song 2');
    expect(screen.queryByText('Song 1')).toBeNull();
  });

  it('sorts and filters a card grid', async () => {
    await start();
    const select = screen.getByRole('combobox', { name: 'Sort playlists' });
    await fireEvent.change(select, { target: { value: 'title' } });
    expect(localStorage.getItem('sort:grid')).toBe('title');
    const filter = screen.getByRole('searchbox', { name: 'Filter playlists' });
    await fireEvent.input(filter, { target: { value: 'zzz' } });
    await screen.findByText('No playlists match “zzz”');
    await fireEvent.keyDown(filter, { key: 'Escape' });
    await screen.findByText('Mix');
  });

  it('searches the library', async () => {
    await start();
    await fireEvent.click(nav('Search'));
    const field = await screen.findByRole('searchbox', { name: 'Search artists, albums and tracks' });
    await fireEvent.input(field, { target: { value: 'band' } });
    await screen.findByText('Song 1', {}, { timeout: 2000 });
    expect(screen.getByRole('heading', { name: 'Artists' })).toBeTruthy();
    await fireEvent.click(row('Song 3'));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 2 });
    await fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('Song 1')).toBeNull());
  });

  it('shows a load error with a retry, and an empty smart playlist', async () => {
    state.fail = /playlists\?playlistType/;
    localStorage.clear();
    localStorage.setItem('cfg', JSON.stringify(cfg));
    render(App);
    await screen.findByText('Could not load this view');
    state.fail = null;
    await fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await fireEvent.click(await screen.findByText('Smart'));
    await screen.findByText('This smart playlist is empty');
    expect(plexCalls().length).toBeGreaterThan(2);
  });

  it('keeps the native context menu only in text fields', async () => {
    vi.stubEnv('DEV', false);
    await start();
    expect(await fireEvent.contextMenu(document.querySelector('main')!)).toBe(false);
    expect(await fireEvent.contextMenu(screen.getByRole('searchbox'))).toBe(true);
    expect(await fireEvent.contextMenu(screen.getAllByRole('slider')[0]!)).toBe(false);
  });

  it('closes an open card menu on a wheel outside it', async () => {
    await start();
    await fireEvent.click(screen.getByRole('button', { name: 'More options for Mix' }));
    await fireEvent.wheel(screen.getByRole('menu'));
    expect(screen.getByRole('menu')).toBeTruthy();
    await fireEvent.wheel(document.querySelector('main')!);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
