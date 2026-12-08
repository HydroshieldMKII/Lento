import { listen } from '@tauri-apps/api/event';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App.svelte';
import { player } from './lib/player/player.svelte';
import { row, start } from './test/app';
import { sent, serve, state } from './test/plex';

beforeEach(() => serve());

const bar = () => within(screen.getByRole('contentinfo', { name: 'Player' }));
const playing = async () => {
  await start();
  await fireEvent.click(row('Mix'));
  await screen.findByText('Song 1');
  await fireEvent.click(row('Song 1'));
  state.status = { index: 0, position: 12, rate: 96000, paused: false, error: null, busy: false, ended: false };
  await waitFor(() => expect(bar().getByText('Song 1')).toBeTruthy(), { timeout: 2000 });
};

describe('App player', () => {
  it('brings the last track back paused at its position after a restart', async () => {
    await playing();
    state.status = { ...state.status, position: 60 };
    await waitFor(() => expect(localStorage.getItem('at')).toBe('60'), { timeout: 2000 });
    cleanup();
    player.clear();
    state.status = { index: null, position: 0, rate: 0, paused: false, error: null, busy: false, ended: false };
    render(App);
    await waitFor(() => expect(bar().getByText('Song 1')).toBeTruthy());
    await fireEvent.click(bar().getByRole('button', { name: 'Play' }));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 0, at: 60 });
    expect(sent('play').at(-1)?.args.urls).toHaveLength(3);
  });

  it('shows the playing track with its format, and drives the controls', async () => {
    await playing();
    await waitFor(() => expect(bar().getByText('FLAC · 96 kHz')).toBeTruthy());
    await fireEvent.click(bar().getByRole('button', { name: 'Pause' }));
    expect(sent('pause').at(-1)?.args).toEqual({ paused: true });
    await fireEvent.click(bar().getByRole('button', { name: 'Next' }));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 1 });
    await fireEvent.click(bar().getByRole('button', { name: 'Previous' }));
    await fireEvent.click(bar().getByRole('button', { name: 'Shuffle' }));
    expect(player.shuffle).toBe(true);
    await fireEvent.click(bar().getByRole('button', { name: 'Repeat: off' }));
    await waitFor(() => expect(sent('repeat').at(-1)?.args).toEqual({ mode: 'all' }));
    await fireEvent.click(bar().getByRole('button', { name: 'Mute' }));
    await waitFor(() => expect(sent('volume').at(-1)?.args).toEqual({ volume: 0 }));
    await fireEvent.input(bar().getByRole('slider', { name: 'Volume' }), { target: { value: '40' } });
    await waitFor(() => expect(sent('volume').at(-1)?.args).toEqual({ volume: 0.4 }));
    const seek = bar().getByRole('slider', { name: 'Seek' });
    await fireEvent.input(seek, { target: { value: '30' } });
    await fireEvent.change(seek, { target: { value: '30' } });
    expect(sent('play').at(-1)?.args).toMatchObject({ at: 30 });
  });

  it('opens the queue and Now Playing with lyrics, and closes them', async () => {
    await playing();
    await fireEvent.click(bar().getByRole('button', { name: 'Queue' }));
    const queue = await screen.findByRole('complementary', { name: 'Queue' });
    await fireEvent.contextMenu(within(queue).getByText('Song 2').closest('button')!);
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from queue' }));
    await screen.findByText('Removed from queue');
    await fireEvent.click(within(queue).getByText('Song 3').closest('button')!);
    await fireEvent.click(within(queue).getByRole('button', { name: 'Close queue' }));
    await fireEvent.click(bar().getByRole('button', { name: 'Open now playing' }));
    const np = await screen.findByRole('region', { name: 'Now playing' });
    await fireEvent.click(within(np).getByRole('button', { name: 'Lyrics' }));
    await within(np).findByText('first line');
    await fireEvent.click(within(np).getByRole('button', { name: 'second line' }));
    expect(sent('play').at(-1)?.args).toMatchObject({ at: 5 });
    await fireEvent.click(within(np).getByRole('button', { name: 'Queue' }));
    await fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Now playing' })).toBeNull());
  });

  it('answers keyboard shortcuts', async () => {
    await playing();
    const presses = sent('pause').length;
    await fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
    expect(sent('pause').length).toBe(presses + 1);
    await fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    await fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    await fireEvent.keyDown(document.body, { key: 'ArrowRight', ctrlKey: true });
    await fireEvent.keyDown(document.body, { key: 'ArrowLeft', ctrlKey: true });
    await fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(document.body.classList.contains('keys')).toBe(true);
    await fireEvent.pointerDown(window);
    expect(document.body.classList.contains('keys')).toBe(false);
    await fireEvent.click(bar().getByRole('button', { name: 'Queue' }));
    await fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Queue' })).toBeNull());
    await fireEvent.keyDown(document.body, { key: '/' });
    await screen.findByRole('searchbox', { name: 'Search artists, albums and tracks' });
  });

  it('follows the OS media controls', async () => {
    await playing();
    const handler = vi.mocked(listen).mock.calls.at(-1)![1] as (e: { payload: [string, number] }) => void;
    for (const a of ['pause', 'play', 'toggle', 'next', 'previous', 'seek', 'skip'] as const) handler({ payload: [a, 5] });
    expect(sent('pause').length).toBeGreaterThan(2);
    await waitFor(() => expect(sent('media_state').length).toBeGreaterThan(0));
    expect(sent('media_track').at(-1)?.args).toMatchObject({ title: 'Song 1', artist: 'Band', album: 'Record' });
  });

  it('shows an engine error and clears the player', async () => {
    await playing();
    state.status = { index: null, position: 0, rate: 0, paused: false, error: 'download failed', busy: false, ended: true };
    await waitFor(() => expect(bar().getByText('download failed')).toBeTruthy(), { timeout: 2000 });
  });
});
