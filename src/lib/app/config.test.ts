import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { cfg, mount, row, start } from '../../test/app';
import { plexCalls, sent, serve, state } from '../../test/plex';
import { readCfg, readPref } from '../prefs';

const keep = (c: object) => localStorage.setItem('cfg', JSON.stringify(c));
const setZoom = vi.spyOn(getCurrentWebview(), 'setZoom');

const saveToken = async (token: string) => {
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: token } });
  fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
  await screen.findByText('Connection successful');
};

const startWithSignIn = async (held?: Promise<void>) => {
  await start();
  const plex = vi.mocked(invoke).getMockImplementation()!;

  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === 'signin_start') return { id: 1, code: 'ab', url: 'https://app.plex.tv/auth#ab' };
    if (cmd === 'signin_check') return [{ name: 'Home', token: 'tk', uris: ['http://plex'] }];
    if ((args as { token?: string } | undefined)?.token === 'tk') await held;

    return plex(cmd, args);
  });
};

beforeEach(() => {
  serve();
  localStorage.clear();
  setZoom.mockClear();
});

afterEach(() => {
  window.__lentoToken = undefined;
});

describe('display preferences', () => {
  it('reads format and quality as off unless stored as 1, ignoring the old always-written fmt', () => {
    localStorage.setItem('fmt', '1');
    onTestFinished(() => localStorage.removeItem('fmt'));
    expect(readPref('format')).toBe(false);

    for (const key of ['format', 'quality'] as const) {
      localStorage.removeItem(key);
      expect(readPref(key)).toBe(false);
      localStorage.setItem(key, '0');
      expect(readPref(key)).toBe(false);
      localStorage.setItem(key, '1');
      expect(readPref(key)).toBe(true);
      localStorage.removeItem(key);
    }
  });
});

describe('readCfg', () => {
  it('prefers the stored token over the injected one', () => {
    keep({ url: 'http://plex', token: 'stored' });
    window.__lentoToken = 'injected';

    expect(readCfg()).toEqual({ url: 'http://plex', token: 'stored' });
  });

  it('uses the injected token when storage has none', () => {
    keep({ url: 'http://plex', token: '' });
    window.__lentoToken = 'injected';

    expect(readCfg()).toEqual({ url: 'http://plex', token: 'injected' });
  });

  it('is null with no token at all', () => {
    keep({ url: 'http://plex', token: '' });

    expect(readCfg()).toBeNull();
  });
});

describe('token at start', () => {
  it('erases the stored token once the injected one equals it', async () => {
    window.__lentoToken = 't';
    await start();

    expect(readPref('cfg')).toEqual({ url: 'http://plex', token: '' });
    expect(sent('token_save')).toHaveLength(0);
  });

  it('keeps the stored token and sends it again when the injected one differs', async () => {
    window.__lentoToken = 'other';
    await start();

    expect(readPref('cfg')).toEqual(cfg);
    expect(sent('token_save').map((c) => c.args)).toEqual([{ token: 't' }]);
  });

  it('keeps the stored token and sends it again when nothing is injected', async () => {
    await start();

    expect(readPref('cfg')).toEqual(cfg);
    expect(sent('token_save').map((c) => c.args)).toEqual([{ token: 't' }]);
  });

  it('opens Settings with the stored address when there is no token', async () => {
    keep({ url: 'http://plex', token: '' });
    mount();
    await screen.findByText('Plex server');

    expect(document.querySelector<HTMLInputElement>('input[name="url"]')!.value).toBe('http://plex');
  });
});

describe('saving', () => {
  it('stores both fields and sends the token to the keyring', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 'new' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByText('Connection successful');

    expect(screen.getByRole('heading', { name: 'Plex server' })).toBeTruthy();

    expect(readPref('cfg')).toEqual({ url: 'http://plex', token: 'new' });
    expect(sent('token_save').at(-1)?.args).toEqual({ token: 'new' });
  });
});

describe('staying in Settings', () => {
  it('shows the connected values in the fields', async () => {
    await start();
    await saveToken(' new ');

    expect(screen.getByLabelText<HTMLInputElement>('Plex token').value).toBe('new');
  });

  it('keeps what the user typed while a save was still running', async () => {
    let release = () => {};

    state.hold = { path: /^http:\/\/plex\/$/, until: new Promise<void>((r) => (release = r)) };
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 'first' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 'second' } });
    release();
    await waitFor(() => expect(readPref('cfg')).toEqual({ url: 'http://plex', token: 'first' }));

    expect(screen.getByLabelText<HTMLInputElement>('Plex token').value).toBe('second');
    expect(screen.queryByText('Connection successful')).toBeNull();
  });

  it('lets a manual save win over a sign-in that answers later', async () => {
    let release = () => {};

    const held = new Promise<void>((r) => (release = r));

    await startWithSignIn(held);
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Plex' }));
    await screen.findByText('Connecting to Home…', {}, { timeout: 4000 });
    fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 'second' } });
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByText('Connection successful');
    release();
    await new Promise((r) => setTimeout(r, 50));

    expect(readPref('cfg')).toEqual({ url: 'http://plex', token: 'second' });
    expect(screen.getByLabelText<HTMLInputElement>('Plex token').value).toBe('second');
  });

  it('keeps the old server when a sign-in is cancelled while connecting', async () => {
    let release = () => {};

    await startWithSignIn(new Promise<void>((r) => (release = r)));
    const before = readPref('cfg');

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Plex' }));
    await screen.findByText('Connecting to Home…', {}, { timeout: 4000 });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    release();
    await new Promise((r) => setTimeout(r, 50));

    expect(readPref('cfg')).toEqual(before);
  });

  it('shows success in place of the manual-entry hint, so typing afterwards does not move the fields', async () => {
    await start();
    await saveToken('new');
    const slot = screen.getByText('Connection successful');

    expect(screen.queryByText('Or enter the address and token yourself.')).toBeNull();
    fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 'newer' } });
    expect(slot.textContent).toBe('Or enter the address and token yourself.');
  });

  it('clears an earlier error when a sign-in connects', async () => {
    await startWithSignIn();
    state.fail = /^\/$/;
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.submit(screen.getByRole('button', { name: 'Save' }).closest('form')!);
    await screen.findByRole('alert');
    state.fail = null;
    fireEvent.click(screen.getByRole('button', { name: 'Sign in with Plex' }));
    await screen.findByText('Connection successful', {}, { timeout: 4000 });

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Plex token').value).toBe('tk');
  });

  it('hides the success line once a field is edited', async () => {
    await start();
    await saveToken('new');
    fireEvent.input(screen.getByLabelText('Plex token'), { target: { value: 'newer' } });

    expect(screen.queryByText('Connection successful')).toBeNull();
  });

  it('drops the old server route instead of loading it from the new server', async () => {
    await start();
    fireEvent.click(row('Mix'));
    await screen.findByText('Song 1');
    const before = plexCalls().length;

    await saveToken('new');

    await waitFor(() =>
      expect(
        plexCalls()
          .slice(before)
          .some((c) => String(c.args.url).includes('/playlists?playlistType=audio')),
      ).toBe(true),
    );

    expect(
      plexCalls()
        .slice(before)
        .filter((c) => String(c.args.url).includes('/items')),
    ).toEqual([]);
  });
});

describe('scale', () => {
  it('applies the stored scale at launch', async () => {
    await start({ scale: '1.5' });

    expect(setZoom).toHaveBeenLastCalledWith(1.5);
  });

  it('shows the window only once the stored scale is applied', async () => {
    const show = vi.spyOn(getCurrentWindow(), 'show');

    show.mockClear();

    let applied = () => {};

    setZoom.mockImplementationOnce(() => new Promise<void>((done) => (applied = done)));
    await start({ scale: '1.5' });
    expect(show).not.toHaveBeenCalled();
    applied();
    await waitFor(() => expect(show).toHaveBeenCalled());
  });

  it('shows the window even when applying the scale hangs', async () => {
    const show = vi.spyOn(getCurrentWindow(), 'show');

    show.mockClear();
    setZoom.mockImplementationOnce(() => new Promise<void>(() => {}));
    await start({ scale: '1.5' });
    await waitFor(() => expect(show).toHaveBeenCalled());
  });

  it('falls back to 100% for an unknown stored scale', async () => {
    await start({ scale: '3' });

    expect(setZoom).toHaveBeenLastCalledWith(1);
  });

  it('applies and stores the scale chosen in Settings', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Scale' }), { target: { value: '1.25' } });

    expect(setZoom).toHaveBeenLastCalledWith(1.25);
    expect(localStorage.getItem('scale')).toBe('1.25');
  });
});
