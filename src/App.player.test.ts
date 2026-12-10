import { listen } from '@tauri-apps/api/event';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from './lib/app/store';
import { mount, player, row, start } from './test/app';
import { sent, serve, state } from './test/plex';

beforeEach(() => serve());

const bar = () => within(screen.getByRole('contentinfo', { name: 'Player' }));

const shown = () => screen.findByRole('region', { name: 'Now playing' });
const gone = () => waitFor(() => expect(screen.queryByRole('region', { name: 'Now playing' })).toBeNull());

const playing = async () => {
  await start();
  fireEvent.click(row('Mix'));
  await screen.findByText('Song 1');
  fireEvent.click(row('Song 1'));
  state.status = { index: 0, position: 12, rate: 96000, paused: false, error: null, busy: false, ended: false };
  await waitFor(() => expect(bar().getByText('Song 1')).toBeTruthy(), { timeout: 2000 });
};

describe('App player', () => {
  it('brings the last track back paused at its position after a restart', async () => {
    await playing();
    state.status = { ...state.status, position: 60 };
    await waitFor(() => expect(localStorage.getItem('at')).toBe('60'), { timeout: 2000 });
    cleanup();
    state.status = { index: null, position: 0, rate: 0, paused: false, error: null, busy: false, ended: false };
    mount();
    await waitFor(() => expect(bar().getByText('Song 1')).toBeTruthy());
    fireEvent.click(bar().getByRole('button', { name: 'Play' }));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 0, at: 60 });
    expect(sent('play').at(-1)?.args.urls).toHaveLength(3);
  });

  it('shows the rate alone when the codec is unknown', async () => {
    await start();
    await player.getState().play([{ ratingKey: 'x', title: 'T' }], 0, false);
    state.status = { index: 0, position: 0, rate: 44100, paused: false, error: null, busy: false, ended: false };
    await waitFor(() => expect(document.getElementById('fmt')?.textContent).toBe('44.1 kHz'), { timeout: 2000 });
  });

  it('shows the playing track with its format, and drives the controls', async () => {
    await playing();
    await waitFor(() => expect(bar().getByText('FLAC · 96 kHz')).toBeTruthy());
    fireEvent.click(bar().getByRole('button', { name: 'Pause' }));
    expect(sent('pause').at(-1)?.args).toEqual({ paused: true });
    fireEvent.click(bar().getByRole('button', { name: 'Next' }));
    expect(sent('play').at(-1)?.args).toMatchObject({ index: 1 });
    fireEvent.click(bar().getByRole('button', { name: 'Previous' }));
    fireEvent.click(bar().getByRole('button', { name: 'Shuffle' }));
    expect(player.getState().shuffle).toBe(true);
    fireEvent.click(bar().getByRole('button', { name: 'Repeat: off' }));
    await waitFor(() => expect(sent('repeat').at(-1)?.args).toEqual({ mode: 'all' }));
    fireEvent.click(bar().getByRole('button', { name: 'Mute' }));
    await waitFor(() => expect(sent('volume').at(-1)?.args).toEqual({ volume: 0 }));
    fireEvent.input(bar().getByRole('slider', { name: 'Volume' }), { target: { value: '40' } });
    await waitFor(() => expect((sent('volume').at(-1)?.args as { volume: number }).volume).toBeCloseTo(0.16));
    const seek = bar().getByRole('slider', { name: 'Seek' });

    fireEvent.input(seek, { target: { value: '30' } });
    fireEvent.change(seek, { target: { value: '30' } });
    expect(sent('play').at(-1)?.args).toMatchObject({ at: 30 });
  });

  it('changes volume and mute from the keyboard', async () => {
    await playing();
    const lastVolume = () => (sent('volume').at(-1)?.args as { volume: number }).volume;
    const slider = bar().getByRole<HTMLInputElement>('slider', { name: 'Volume' });

    fireEvent.input(slider, { target: { value: '40' } });
    fireEvent.keyDown(document.body, { key: 'ArrowUp', ctrlKey: true });
    await waitFor(() => expect(slider.value).toBe('45'));
    fireEvent.keyDown(document.body, { key: 'ArrowDown', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'ArrowDown', metaKey: true });
    await waitFor(() => expect(slider.value).toBe('35'));
    fireEvent.keyDown(document.body, { key: 'm' });
    await waitFor(() => expect(lastVolume()).toBe(0));
    fireEvent.keyDown(document.body, { key: 'M' });
    await waitFor(() => expect(lastVolume()).toBeCloseTo(0.35 ** 2));
    fireEvent.contextMenu(row('Song 1'));
    fireEvent.keyDown(screen.getAllByRole('menuitem')[0]!, { key: 'ArrowUp', ctrlKey: true });
    expect(slider.value).toBe('35');
    fireEvent.keyDown(document.body, { key: '/' });
    fireEvent.keyDown(await screen.findByRole('searchbox'), { key: 'm' });
    expect(lastVolume()).toBeCloseTo(0.35 ** 2);
    const app = createAppStore(null, player);

    app.getState().setVolume(103);
    expect(app.getState().volume).toBe(100);
    app.getState().setVolume(-3);
    expect(app.getState().volume).toBe(0);
  });

  it('seeks once to the final value when a drag ends', async () => {
    await playing();
    const seek = bar().getByRole('slider', { name: 'Seek' });
    const before = sent('play').length;

    fireEvent.pointerDown(seek);
    fireEvent.change(seek, { target: { value: '20' } });
    fireEvent.change(seek, { target: { value: '40' } });
    expect(sent('play')).toHaveLength(before);
    expect((seek as HTMLInputElement).value).toBe('40');
    fireEvent.pointerUp(seek);
    expect(sent('play')).toHaveLength(before + 1);
    expect(sent('play').at(-1)?.args).toMatchObject({ at: 40 });
  });

  it('keeps the grab point on the dot, and ignores a press on it that does not move', async () => {
    await playing();
    const seek = bar().getByRole<HTMLInputElement>('slider', { name: 'Seek' });
    const before = sent('play').length;

    await waitFor(() => expect(seek.value).toBe('12'));
    seek.getBoundingClientRect = () => ({ left: 0, width: 512 }) as DOMRect;
    fireEvent.pointerDown(seek, { clientX: 33 });
    fireEvent.change(seek, { target: { value: '11' } });
    expect(seek.value).toBe('12');
    fireEvent.pointerUp(seek, { clientX: 34 });
    expect(sent('play')).toHaveLength(before);
    fireEvent.pointerDown(seek, { clientX: 33 });
    fireEvent.change(seek, { target: { value: '50' } });
    fireEvent.pointerUp(seek, { clientX: 131 });
    expect(sent('play').at(-1)?.args).toMatchObject({ at: 51 });
  });

  it('drops a pending drag when the track changes', async () => {
    await playing();
    const seek = bar().getByRole('slider', { name: 'Seek' });

    fireEvent.pointerDown(seek);
    fireEvent.change(seek, { target: { value: '40' } });
    fireEvent.click(bar().getByRole('button', { name: 'Next' }));
    state.status = { ...state.status, index: 1, position: 3 };
    await waitFor(() => expect(bar().getByText('Song 2')).toBeTruthy(), { timeout: 2000 });
    await waitFor(() => expect(bar().getByRole<HTMLInputElement>('slider', { name: 'Seek' }).value).toBe('3'));
  });

  describe('queue reorder', () => {
    const open = async () => {
      await playing();
      fireEvent.click(bar().getByRole('button', { name: 'Queue' }));

      return within(await screen.findByRole('complementary', { name: 'Queue' }));
    };

    const urls = () => (sent('queue').at(-1)?.args as { urls: string[] }).urls;

    it('moves the focused row with Alt+ArrowDown', async () => {
      const queue = await open();

      fireEvent.keyDown(queue.getByText('Song 1').closest('button')!, { key: 'ArrowDown', altKey: true });
      expect(urls()[1]).toContain(player.getState().source[0]!.ratingKey);
      expect(player.getState().current).toBe(1);
    });

    it('moves a row from its menu', async () => {
      const queue = await open();

      fireEvent.contextMenu(queue.getByText('Song 1').closest('button')!);
      expect(screen.queryByRole('menuitem', { name: 'Move up' })).toBeNull();
      fireEvent.click(screen.getByRole('menuitem', { name: 'Move down' }));
      expect(player.getState().current).toBe(1);
      expect(sent('queue')).toHaveLength(1);
    });

    const dragged = async (buttons: number) => {
      const queue = await open();
      const second = queue.getByText('Song 2').closest('button')!;

      fireEvent.pointerDown(second, { button: 0, buttons: 1, clientY: 100 });
      fireEvent.pointerMove(second, { buttons, clientY: 160 });

      return { queue, second, plays: sent('play').length };
    };

    it('drags a row without playing it, and a click still plays', async () => {
      const { queue, second, plays } = await dragged(1);

      fireEvent.pointerUp(second, { clientY: 160 });
      fireEvent.click(second);
      expect(sent('queue')).toHaveLength(1);
      expect(sent('play')).toHaveLength(plays);
      fireEvent.click(queue.getByText('Song 3').closest('button')!);
      expect(sent('play')).toHaveLength(plays + 1);
    });

    it('finds the scroller once per drag and skips unchanged moves', async () => {
      const queue = await open();
      const second = queue.getByText('Song 2').closest('button')!;

      fireEvent.pointerDown(second, { button: 0, buttons: 1, clientY: 100 });
      fireEvent.pointerMove(second, { buttons: 1, clientY: 160 });
      const style = vi.spyOn(window, 'getComputedStyle');

      fireEvent.pointerMove(second, { buttons: 1, clientY: 161 });
      fireEvent.pointerMove(second, { buttons: 1, clientY: 162 });
      expect(style).not.toHaveBeenCalled();
      fireEvent.pointerUp(second, { clientY: 162 });
      expect(sent('queue')).toHaveLength(1);
      style.mockRestore();
    });

    it('ends a drag that lost its pointer release, and a click still plays', async () => {
      const { second, plays } = await dragged(0);

      fireEvent.click(second);
      expect(sent('queue')).toHaveLength(0);
      expect(sent('play')).toHaveLength(plays + 1);
    });
  });

  it('opens the queue and Now Playing with lyrics, and closes them', async () => {
    await playing();
    fireEvent.click(bar().getByRole('button', { name: 'Queue' }));
    const queue = await screen.findByRole('complementary', { name: 'Queue' });

    fireEvent.contextMenu(within(queue).getByText('Song 2').closest('button')!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove from queue' }));
    await screen.findByText('Removed from queue');
    fireEvent.click(within(queue).getByText('Song 3').closest('button')!);
    fireEvent.click(within(queue).getByRole('button', { name: 'Close queue' }));
    fireEvent.click(bar().getByRole('button', { name: 'Open now playing' }));
    const np = await screen.findByRole('region', { name: 'Now playing' });

    fireEvent.click(within(np).getByRole('button', { name: 'Lyrics' }));
    await within(np).findByText('first line');
    fireEvent.click(within(np).getByRole('button', { name: 'second line' }));
    expect(sent('play').at(-1)?.args).toMatchObject({ at: 5 });
    fireEvent.click(within(np).getByRole('button', { name: 'Queue' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.querySelector('.np-bg')?.classList.contains('closing')).toBe(true);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Now playing' })).toBeNull());
  });

  it('brings Now Playing back together with the page behind it, without its entrance animation', async () => {
    await playing();
    fireEvent.click(bar().getByRole('button', { name: 'Open now playing' }));
    const np = await screen.findByRole('region', { name: 'Now playing' });

    fireEvent.click(within(np).getByRole('button', { name: 'Record' }));
    await screen.findByText('2001 · 3 tracks · 10 min');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Now playing' })).toBeNull());
    fireEvent.mouseUp(window, { button: 3 });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Mix');
    expect(screen.getByRole('region', { name: 'Now playing' })).toBeTruthy();
    expect(document.querySelector('.np-bg')?.classList.contains('still')).toBe(true);
    fireEvent.mouseUp(window, { button: 3 });
    await gone();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Mix');
    fireEvent.mouseUp(window, { button: 4 });
    await shown();
    fireEvent.mouseUp(window, { button: 4 });
    await screen.findByText('2001 · 3 tracks · 10 min');
  });

  it('closes Now Playing with the mouse back button and reopens it with forward', async () => {
    await playing();
    fireEvent.click(bar().getByRole('button', { name: 'Open now playing' }));
    await shown();
    fireEvent.mouseUp(window, { button: 3 });
    await gone();
    await waitFor(() => expect(document.activeElement).toBe(bar().getByRole('button', { name: 'Now playing' })));
    expect(screen.getByRole('button', { name: 'Back to Playlists' })).toBeTruthy();
    fireEvent.mouseUp(window, { button: 4 });
    await shown();
  });

  it('reopens Now Playing with forward after Escape or the close button', async () => {
    await playing();
    fireEvent.click(bar().getByRole('button', { name: 'Open now playing' }));
    await shown();
    fireEvent.keyDown(window, { key: 'Escape' });
    await gone();
    fireEvent.mouseUp(window, { button: 4 });
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Close now playing' }));
    await gone();
    fireEvent.mouseUp(window, { button: 4 });
    await shown();
  });

  const closedFromPlaylists = async () => {
    await playing();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Playlists' }));
    await waitFor(() => row('Mix'));
    fireEvent.click(bar().getByRole('button', { name: 'Open now playing' }));
    await shown();
    fireEvent.mouseUp(window, { button: 3 });
    await gone();
  };

  it('keeps the pages ahead when Now Playing is opened and closed', async () => {
    await closedFromPlaylists();
    fireEvent.mouseUp(window, { button: 4 });
    await shown();
    fireEvent.mouseUp(window, { button: 4 });
    await waitFor(() => row('Song 1'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Mix');
  });

  it('skips a Now Playing entry ahead when the track is gone', async () => {
    await closedFromPlaylists();
    act(() => player.getState().clear());
    fireEvent.mouseUp(window, { button: 4 });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Mix'));
  });

  it('records one Now Playing entry however often it is closed', async () => {
    await playing();
    const app = createAppStore(null, player);
    const here = { title: 'Playlists', anchor: 0 };

    app.getState().openNow(0);
    app.getState().back(here);
    app.getState().openNow(0);
    app.getState().back(here);
    expect(app.getState()).toMatchObject({ nowOpen: false, ahead: [{ np: true }] });
    app.getState().forward(here);
    expect(app.getState()).toMatchObject({ nowOpen: true, ahead: [] });
  });

  it('answers keyboard shortcuts', async () => {
    await playing();
    const presses = sent('pause').length;

    fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
    expect(sent('pause').length).toBe(presses + 1);
    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' });
    fireEvent.keyDown(document.body, { key: 'ArrowRight', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'ArrowLeft', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: 'Tab' });
    expect(document.body.classList.contains('keys')).toBe(true);
    fireEvent.pointerDown(window);
    expect(document.body.classList.contains('keys')).toBe(false);
    fireEvent.click(bar().getByRole('button', { name: 'Queue' }));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Queue' })).toBeNull());
    fireEvent.keyDown(document.body, { key: '/' });
    const field = await screen.findByRole('searchbox', { name: 'Search artists, albums and tracks' });

    await waitFor(() => expect(document.activeElement).toBe(field));
    (document.activeElement as HTMLElement).blur();
    fireEvent.keyDown(document.body, { key: '/' });
    expect(document.activeElement).toBe(field);
  });

  it('ignores shortcuts while typing and Space on a keyboard-focused button', async () => {
    await playing();
    fireEvent.keyDown(document.body, { key: '/' });
    const field = await screen.findByRole('searchbox', { name: 'Search artists, albums and tracks' });
    const heading = screen.getByRole('heading', { level: 1 }).textContent;

    fireEvent.keyDown(field, { key: '/' });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(heading);
    const presses = sent('pause').length;

    fireEvent.keyDown(field, { code: 'Space', key: ' ' });
    expect(sent('pause').length).toBe(presses);
    const button = bar().getByRole('button', { name: 'Queue' });

    fireEvent.keyDown(document.body, { key: 'Tab' });
    button.focus();
    fireEvent.keyDown(button, { code: 'Space', key: ' ' });
    expect(sent('pause').length).toBe(presses);
    fireEvent.click(button);
    const close = await screen.findByRole('button', { name: 'Close queue' });

    await waitFor(() => expect(document.activeElement).toBe(close));
    fireEvent.keyDown(close, { code: 'Space', key: ' ' });
    expect(sent('pause').length).toBe(presses);
    fireEvent.keyDown(bar().getByRole('slider', { name: 'Volume' }), { code: 'Space', key: ' ' });
    expect(sent('pause').length).toBe(presses + 1);
  });

  it('returns focus to the button that opened the queue or Now Playing', async () => {
    await playing();
    const queueButton = bar().getByRole('button', { name: 'Queue' });

    fireEvent.click(queueButton);
    const close = await screen.findByRole('button', { name: 'Close queue' });

    await waitFor(() => expect(document.activeElement).toBe(close));
    fireEvent.click(close);
    await waitFor(() => expect(document.activeElement).toBe(queueButton));
    fireEvent.click(bar().getByRole('button', { name: 'Open now playing' }));
    const closeNow = await screen.findByRole('button', { name: 'Close now playing' });

    await waitFor(() => expect(document.activeElement).toBe(closeNow));
    fireEvent.click(closeNow);
    await waitFor(() => expect(document.activeElement).toBe(bar().getByRole('button', { name: 'Now playing' })));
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
