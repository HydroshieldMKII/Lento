import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { createAppStore } from './lib/app/store';
import { mount, player, row, start } from './test/app';
import { plexCalls, sent, serve, state } from './test/plex';

beforeEach(() => serve());

const bar = () => within(screen.getByRole('contentinfo', { name: 'Player' }));

const shown = () => screen.findByRole('region', { name: 'Now playing' });
const gone = () => waitFor(() => expect(screen.queryByRole('region', { name: 'Now playing' })).toBeNull());

const playing = async (storage: Record<string, string> = {}) => {
  await start(storage);
  fireEvent.click(row('Mix'));
  await screen.findByText('Song 1');
  fireEvent.click(row('Song 1'));
  state.status = { index: 0, position: 12, rate: 96000, paused: false, error: null, busy: false, ended: false };
  await waitFor(() => expect(bar().getByText('Song 1')).toBeTruthy(), { timeout: 2000 });
};

describe('Fullscreen', () => {
  it('turns a maximized window into a fullscreen one without a title bar, and the player bar brings back its size from before', async () => {
    const win = getCurrentWindow();
    const unmaximize = vi.spyOn(win, 'unmaximize').mockClear();
    const setFullscreen = vi.spyOn(win, 'setFullscreen').mockClear();

    await start();
    fireEvent(window, new Event('resize'));
    await act(async () => {});
    expect(setFullscreen).not.toHaveBeenCalled();
    expect(bar().queryByRole('button', { name: 'Exit fullscreen' })).toBeNull();
    vi.spyOn(win, 'isMaximized').mockResolvedValueOnce(true);
    fireEvent(window, new Event('resize'));
    const exit = await bar().findByRole('button', { name: 'Exit fullscreen' });

    await waitFor(() => expect(setFullscreen.mock.calls).toEqual([[true]]));
    expect(unmaximize).not.toHaveBeenCalled();
    expect(exit.nextElementSibling).toBe(bar().getByRole('button', { name: 'Mute' }));
    fireEvent.click(exit);
    await waitFor(() => expect(setFullscreen.mock.calls).toEqual([[true], [false]]));
    expect(unmaximize.mock.invocationCallOrder[0]).toBeLessThan(setFullscreen.mock.invocationCallOrder[1] ?? 0);
    expect(bar().queryByRole('button', { name: 'Exit fullscreen' })).toBeNull();
  });

  it('toggles with F11 and leaves with Escape only once Now Playing is closed', async () => {
    const setFullscreen = vi.spyOn(getCurrentWindow(), 'setFullscreen').mockClear();

    const press = async (key: string) => {
      fireEvent.keyDown(document.body, { key });
      await act(async () => {});
    };

    await playing();
    await press('F11');
    await press('F11');
    await press('F11');
    expect(setFullscreen.mock.calls).toEqual([[true], [false], [true]]);
    fireEvent.click(bar().getByRole('button', { name: 'Open now playing' }));
    await shown();
    await press('Escape');
    expect(setFullscreen).toHaveBeenCalledTimes(3);
    await gone();
    await press('Escape');
    expect(setFullscreen.mock.calls.slice(3)).toEqual([[false]]);
    await press('Escape');
    expect(setFullscreen).toHaveBeenCalledTimes(4);
  });
});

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
    await start({ format: '1' });
    await player.getState().play([{ ratingKey: 'x', title: 'T' }], 0, false);
    state.status = { index: 0, position: 0, rate: 44100, paused: false, error: null, busy: false, ended: false };
    await waitFor(() => expect(document.getElementById('fmt')?.textContent).toBe('44.1 kHz'), { timeout: 2000 });
  });

  it('hides the format line until it is turned on', async () => {
    await playing();
    await waitFor(() => expect(player.getState().status.rate).toBe(96000), { timeout: 2000 });
    expect(document.getElementById('fmt')).toBeNull();
  });

  it('shows the playing track with its format, and drives the controls', async () => {
    await playing({ format: '1' });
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
    fireEvent.input(bar().getByRole('slider', { name: 'Volume' }), { target: { value: '0' } });
    expect(bar().getByRole('button', { name: 'Unmute' }).title).toBe('Unmute (M)');
    fireEvent.input(bar().getByRole('slider', { name: 'Volume' }), { target: { value: '40' } });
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

  it('closes the queue when the library behind it is clicked, but not for the player bar', async () => {
    await playing();
    fireEvent.click(bar().getByRole('button', { name: 'Queue' }));
    const queue = await screen.findByRole('complementary', { name: 'Queue' });

    fireEvent.pointerDown(bar().getByRole('button', { name: 'Pause' }));
    expect(queue.classList.contains('closing')).toBe(false);
    fireEvent.pointerDown(document.querySelector('main')!);
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Queue' })).toBeNull());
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

  it("keeps the filter and each section's place across navigation, and closes menus", () => {
    const app = createAppStore(null, player);
    const mix = { ratingKey: 'p1', title: 'Mix' };

    app.getState().filter('mi');
    app.getState().go({ playlist: mix }, { title: 'Playlists', anchor: 6 });
    app.setState({ menu: { x: 0, y: 0, items: [], owner: 'main:0' } });
    app.getState().back({ title: 'Mix', anchor: 0 });
    expect(app.getState()).toMatchObject({ gridQuery: 'mi', navKind: 'restore', menu: null });
    app.getState().nav('albums', 12);
    app.getState().nav('artists', 30);
    expect(app.getState().nav('albums', 4)).toBe(30);
    expect(app.getState()).toMatchObject({ root: 'albums', navKind: 'restore' });
    app.getState().search('band');
    app.getState().go({ album: 'al1' }, { title: 'Search', anchor: 0, px: 900 });
    expect(app.getState().back({ title: 'Record', anchor: 0 })).toMatchObject({ px: 900 });
    expect(app.getState()).toMatchObject({ route: { search: 'band' }, navKind: 'restore' });
    expect(app.getState().nav('albums', 30)).toBe(0);
    expect(app.getState().navKind).toBe('open');
  });

  it('turns the volume with the mouse wheel and names its level', async () => {
    await playing();
    const vol = screen.getByRole<HTMLInputElement>('slider', { name: 'Volume' });
    const before = Number(vol.value);

    fireEvent.wheel(vol, { deltaY: 10 });
    fireEvent.wheel(vol, { deltaX: 80, deltaY: 0 });
    expect(Number(vol.value)).toBe(before);
    fireEvent.wheel(vol, { deltaY: 100 });
    expect(Number(vol.value)).toBe(before - 5);
    expect(vol.title).toBe(`Volume ${before - 5}% (Ctrl+↑/↓)`);
  });

  it('shows focus rings once arrow keys move focus, and fades the header only when the view changes', async () => {
    await playing();
    const fade = vi.spyOn(Element.prototype, 'animate');

    fireEvent.pointerDown(window);
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(document.body.classList.contains('keys')).toBe(true);
    fireEvent.pointerDown(window);
    fireEvent.keyDown(document.body, { key: 'ArrowDown', altKey: true });
    expect(document.body.classList.contains('keys')).toBe(true);
    fade.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Playlists' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Playlists'));
    const after = fade.mock.contexts.filter((el) => (el as Element).matches('header')).length;

    expect(after).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'Playlists' }));
    expect(fade.mock.contexts.filter((el) => (el as Element).matches('header'))).toHaveLength(after);
    fade.mockRestore();
  });

  it('keeps a notice with Undo while the pointer rests on it', () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    const app = createAppStore(null, player);

    app.getState().show('Removed', 3500, () => {});
    app.getState().keepNotice(true);
    vi.advanceTimersByTime(10_000);
    expect(app.getState().notice).toBe('Removed');
    app.getState().keepNotice(false);
    vi.advanceTimersByTime(2000);
    expect(app.getState()).toMatchObject({ notice: '', undo: null });
  });

  it('swaps in a fresh list when moving between views of the same kind', async () => {
    await playing();
    fireEvent.click(screen.getByRole('button', { name: 'Playlists' }));
    fireEvent.click(screen.getByRole('button', { name: 'Artists' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Artists'));
    await waitFor(() => expect(document.querySelector('#content .grid')).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Playlists' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Playlists'));
    await waitFor(() => expect(document.querySelector('#content .grid')).not.toBeNull());
    const grid = document.querySelector('#content .grid');

    fireEvent.click(screen.getByRole('button', { name: 'Artists' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Artists'));
    await waitFor(() => expect(document.querySelector('#content .grid')).not.toBeNull());
    expect(document.querySelector('#content .grid')).not.toBe(grid);
  });

  it('ignores Alt+arrow history keys on the Settings page, like the mouse buttons', async () => {
    await playing();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    const trail = document.getElementById('back');

    fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Settings');
    expect(document.getElementById('back')).toBe(trail);
  });

  it('shows the muted icon once the volume reaches zero', async () => {
    await playing();
    const vol = screen.getByRole('slider', { name: 'Volume' });

    fireEvent.change(vol, { target: { value: '0' } });
    expect(document.querySelector('#mute svg')!.innerHTML).toContain('m16 9 6 6');
  });

  it('skips 10 seconds with the arrow keys on a focused seek bar', async () => {
    await playing();
    const seek = screen.getByRole('slider', { name: 'Seek' });
    const plays = sent('play').length;

    seek.focus();
    const prevented = !fireEvent.keyDown(seek, { key: 'ArrowRight' });

    expect(prevented).toBe(true);
    expect(sent('play').length + sent('seek').length).toBeGreaterThan(plays);
  });

  it('never makes a muted player louder with volume down, and keeps the level to unmute to', async () => {
    await playing();
    const app = () => screen.getByRole<HTMLInputElement>('slider', { name: 'Volume' });
    const before = Number(app().value);

    fireEvent.keyDown(document.body, { key: 'm' });
    fireEvent.keyDown(document.body, { key: 'ArrowDown', ctrlKey: true });
    fireEvent.wheel(app(), { deltaY: 100 });
    expect(app().value).toBe('0');
    fireEvent.keyDown(document.body, { key: 'm' });
    expect(Number(app().value)).toBe(before);
    fireEvent.keyDown(document.body, { key: 'm' });
    fireEvent.keyDown(document.body, { key: 'ArrowUp', ctrlKey: true });
    expect(app().value).toBe('5');
  });

  it('keeps one Tab stop per track list, on the playing row', async () => {
    await playing();
    const stops = [...document.querySelectorAll('#content .tracks .row')].filter((r) => (r as HTMLElement).tabIndex === 0);

    expect(stops).toHaveLength(1);
    expect(stops[0]?.closest('li')?.getAttribute('aria-current')).toBe('true');
  });

  it('does not reorder the playlist grid under the pointer when a card starts playing', async () => {
    await start({ played: JSON.stringify({ p2: Date.now() }) });
    const titles = () => [...document.querySelectorAll('#content .card .t')].map((t) => t.textContent);

    await waitFor(() => expect(titles()).toEqual(['Smart', 'Mix']));
    fireEvent.click(screen.getByRole('button', { name: 'Play Mix' }));
    await waitFor(() => expect(sent('play').length).toBeGreaterThan(0));
    expect(titles()).toEqual(['Smart', 'Mix']);
    fireEvent.contextMenu(row('Mix'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename…' }));
    fireEvent.input(await screen.findByLabelText('Name'), { target: { value: 'Moods' } });
    fireEvent.submit(screen.getByLabelText('Name').closest('form')!);
    await screen.findByText('Renamed to Moods');
    await waitFor(() => expect(plexCalls().filter((c) => String(c.args.url).includes('playlistType')).length).toBeGreaterThan(1));
    expect(titles()[0]).toBe('Smart');
  });

  it('gives Now Playing focus back to its opener even when the queue panel comes back', async () => {
    await playing();
    fireEvent.click(bar().getByRole('button', { name: 'Queue' }));
    await screen.findByRole('complementary', { name: 'Queue' });
    const cover = bar().getByRole('button', { name: 'Open now playing' });

    cover.focus();
    fireEvent.click(cover);
    fireEvent.click(await screen.findByRole('button', { name: 'Close now playing' }));
    await screen.findByRole('complementary', { name: 'Queue' });
    await waitFor(() => expect(document.activeElement).toBe(cover));
  });

  it('brings the sound back when unmuting from volume zero', async () => {
    await playing();
    const vol = screen.getByRole<HTMLInputElement>('slider', { name: 'Volume' });
    const before = vol.value;

    fireEvent.change(vol, { target: { value: '0' } });
    fireEvent.keyDown(document.body, { key: 'm' });
    expect(vol.value).toBe(before);
  });

  it('goes back and forward with Alt+arrows without seeking', async () => {
    await playing();
    const seeks = sent('play').length;

    fireEvent.keyDown(document.body, { key: 'ArrowLeft', altKey: true });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Playlists'));
    fireEvent.keyDown(document.body, { key: 'ArrowRight', altKey: true });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Mix'));
    expect(sent('play').length).toBe(seeks);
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
    const cover = bar().getByRole('button', { name: 'Open now playing' });

    cover.focus();
    fireEvent.click(cover);
    const closeNow = await screen.findByRole('button', { name: 'Close now playing' });

    await waitFor(() => expect(document.activeElement).toBe(closeNow));
    fireEvent.click(closeNow);
    await waitFor(() => expect(document.activeElement).toBe(cover));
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
