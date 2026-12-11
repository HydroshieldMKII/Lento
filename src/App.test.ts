import { createElement } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { cfg, nav, row, start } from './test/app';
import { plexCalls, sent, serve, state } from './test/plex';

beforeEach(() => serve());
afterEach(() => vi.unstubAllEnvs());

describe('App navigation', () => {
  it('asks for a server first, then shows the playlists', async () => {
    localStorage.clear();
    render(createElement(App));
    await screen.findByRole('heading', { name: 'Plex server' });
    fireEvent.input(screen.getByLabelText('Server URL'), { target: { value: 'http://plex' } });
    fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 't' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByText('Connection successful');
    fireEvent.click(nav('Playlists'));
    await screen.findByText('Mix');
    expect(JSON.parse(localStorage.getItem('cfg')!)).toEqual(cfg);
    expect(sent('set_server').at(-1)?.args).toEqual({ url: 'http://plex', token: 't' });
  });

  it('shows the connect state from the library when no server is set', async () => {
    localStorage.clear();
    render(createElement(App));
    await screen.findByRole('heading', { name: 'Plex server' });
    expect(screen.queryByText('Enter its address and your token to start.')).toBeNull();
    fireEvent.click(nav('Artists'));
    await screen.findByText('Connect to your Plex server');
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));
    await screen.findByRole('heading', { name: 'Plex server' });
  });

  it('opens a playlist, plays a row, goes back and forward', async () => {
    await start();
    fireEvent.click(row('Mix'));
    await screen.findByText('Song 1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Mix');
    fireEvent.click(row('Song 2'));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 1, at: 0 });
    fireEvent.click(screen.getByRole('button', { name: /Back to Playlists/ }));
    await waitFor(() => row('Mix'));
    fireEvent.mouseUp(window, { button: 4 });
    await screen.findByText('Song 1');
    fireEvent.mouseUp(window, { button: 3 });
    await waitFor(() => row('Mix'));
  });

  it('plays everything and shuffles from a playlist header', async () => {
    await start();
    fireEvent.click(row('Mix'));
    await screen.findByText('Song 1');
    fireEvent.click(document.getElementById('play-all')!);
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 0 });
    fireEvent.click(document.getElementById('shuffle-all')!);
    expect(sent('play').length).toBe(2);
  });

  it('sorts a track list by its columns', async () => {
    await start();
    fireEvent.click(row('Mix'));
    await screen.findByText('Song 1');
    fireEvent.click(screen.getByRole('button', { name: 'Title' }));
    fireEvent.click(screen.getByRole('button', { name: /Title, sorted ascending/ }));
    expect(screen.getByRole('button', { name: /Title, sorted descending/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'List order' }));
  });

  it('walks artists, an artist page, its release and the album artist link', async () => {
    await start();
    fireEvent.click(nav('Artists'));
    await screen.findByText('Band');
    fireEvent.click(row('Band'));
    await screen.findByRole('heading', { name: 'Popular' });
    expect(screen.getByRole('heading', { name: 'Releases' })).toBeTruthy();
    fireEvent.click(row('Song 2'));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 1 });
    fireEvent.contextMenu(row('Song 1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to queue' }));
    await screen.findByText('Added to queue');
    fireEvent.click(screen.getByRole('button', { name: 'Play Record' }));
    await waitFor(() => expect(sent('play').length).toBe(2));

    fireEvent.click(
      screen
        .getAllByText('Record')
        .find((e) => e.closest('.card'))!
        .closest('button')!,
    );

    await screen.findByText('2001 · 3 tracks · 10 min');
    fireEvent.click(screen.getAllByRole('button', { name: 'Band' })[0]!);
    await screen.findByRole('heading', { name: 'Popular' });
  });

  it('lists albums, recent tracks and history', async () => {
    await start();
    fireEvent.click(nav('Albums'));
    await screen.findByText('Band · 2001');
    fireEvent.click(nav('Recently added'));
    await screen.findByText('Song 3');
    fireEvent.click(nav('History'));
    await screen.findByText('Song 2');
    expect(screen.queryByText('Song 1')).toBeNull();
  });

  it('sorts and filters a card grid', async () => {
    await start();
    const select = screen.getByRole('combobox', { name: 'Sort playlists' });

    fireEvent.change(select, { target: { value: 'title' } });
    expect(localStorage.getItem('sort:grid')).toBe('title');
    const filter = screen.getByRole('searchbox', { name: 'Filter playlists' });

    fireEvent.input(filter, { target: { value: 'zzz' } });
    await screen.findByText('No playlists match “zzz”');
    fireEvent.keyDown(filter, { key: 'Escape' });
    await screen.findByText('Mix');
  });

  it('searches the library', async () => {
    await start();
    fireEvent.click(nav('Search'));
    const field = await screen.findByRole('searchbox', { name: 'Search artists, albums and tracks' });

    fireEvent.input(field, { target: { value: 'band' } });
    await screen.findByText('Song 1', {}, { timeout: 2000 });
    expect(screen.getByRole('heading', { name: 'Artists' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More options for Record' })).toBeTruthy();
    fireEvent.click(row('Song 3'));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 2 });
    fireEvent.contextMenu(row('Song 1'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Add to queue' }));
    await screen.findByText('Added to queue');
    fireEvent.click(screen.getByRole('button', { name: 'Play Band' }));
    await waitFor(() => expect(sent('play').length).toBe(2));
    fireEvent.click(screen.getByRole('button', { name: 'Play Record' }));
    await waitFor(() => expect(sent('play').length).toBe(3));
    fireEvent.keyDown(field, { key: 'Escape' });
    await waitFor(() => expect(document.getElementById('content')!.textContent).not.toContain('Song 1'));
  });

  it('guides an empty search, shows loading, failure with retry, and no results', async () => {
    await start();
    fireEvent.click(nav('Search'));
    const field = await screen.findByRole('searchbox', { name: 'Search artists, albums and tracks' });

    expect(screen.getByText('Search your library')).toBeTruthy();
    expect(document.getElementById('summary')).toBeNull();
    state.fail = /hubs\/search/;
    fireEvent.input(field, { target: { value: 'band' } });
    expect(document.querySelector('#content .skeleton')).toBeTruthy();
    await screen.findByText('Search failed', {}, { timeout: 2000 });
    state.fail = null;

    let release = () => {};

    state.hold = { path: /hubs\/search/, until: new Promise<void>((done) => (release = done)) };
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByText('Search failed')).toBeNull());
    release();
    await screen.findByText('Song 1', {}, { timeout: 2000 });
  });

  it('opens an artist and an album from the search results', async () => {
    await start();

    const card = (title: string) =>
      screen
        .getAllByText(title)
        .find((e) => e.closest('.card'))!
        .closest('button')!;

    for (const [title, shown] of [
      ['Band', 'Popular'],
      ['Record', '2001 · 3 tracks · 10 min'],
    ] as const) {
      fireEvent.click(nav('Search'));
      fireEvent.input(await screen.findByRole('searchbox', { name: 'Search artists, albums and tracks' }), { target: { value: 'band' } });
      await screen.findByText('Song 1', {}, { timeout: 2000 });
      fireEvent.click(card(title));
      await screen.findByText(shown);
    }
  });

  it('marks Search in the sidebar for a result opened from a search started with /', async () => {
    await start();
    fireEvent.keyDown(document.body, { key: '/' });
    fireEvent.input(await screen.findByRole('searchbox', { name: 'Search artists, albums and tracks' }), { target: { value: 'band' } });
    await screen.findByText('Song 1', {}, { timeout: 2000 });

    fireEvent.click(
      screen
        .getAllByText('Band')
        .find((e) => e.closest('.card'))!
        .closest('button')!,
    );

    await screen.findByText('Popular');
    expect(nav('Search').getAttribute('aria-current')).toBe('true');
    expect(nav('Playlists').getAttribute('aria-current')).toBeNull();
  });

  it('shows a load error with a retry, and an empty smart playlist', async () => {
    state.fail = /playlists\?playlistType/;
    localStorage.clear();
    localStorage.setItem('cfg', JSON.stringify(cfg));
    render(createElement(App));
    await screen.findByText('Could not load this view');
    state.fail = null;

    let release = () => {};

    state.hold = { path: /playlists\?playlistType/, until: new Promise<void>((done) => (release = done)) };
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(document.querySelector('#content .skeleton')).toBeTruthy());
    expect(screen.queryByText('Could not load this view')).toBeNull();
    release();
    fireEvent.click(await screen.findByText('Smart'));
    await screen.findByText('This smart playlist is empty');
    expect(plexCalls().length).toBeGreaterThan(2);
  });

  it('keeps the native context menu only in text fields', async () => {
    vi.stubEnv('DEV', false);
    await start();
    expect(fireEvent.contextMenu(document.querySelector('main')!)).toBe(false);
    expect(fireEvent.contextMenu(screen.getByRole('searchbox'))).toBe(true);
    expect(fireEvent.contextMenu(screen.getAllByRole('slider')[0]!)).toBe(false);
  });

  it('closes a menu when its opener is pressed again, and opens one menu at a time', async () => {
    await start();
    const more = (name: string) => screen.getByRole('button', { name: `More options for ${name}` });

    fireEvent.click(more('Mix'));
    expect(more('Mix').getAttribute('aria-expanded')).toBe('true');
    fireEvent.pointerDown(more('Mix'));
    fireEvent.click(more('Mix'));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(more('Mix').getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more('Mix'));
    fireEvent.pointerDown(more('Smart'));
    fireEvent.click(more('Smart'));
    expect(screen.getAllByRole('menu')).toHaveLength(1);
    expect(more('Mix').getAttribute('aria-expanded')).toBe('false');
    expect(more('Smart').getAttribute('aria-expanded')).toBe('true');
  });

  it('closes an open card menu on a wheel outside it', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'More options for Mix' }));
    fireEvent.wheel(screen.getByRole('menu'));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.wheel(document.querySelector('main')!);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
