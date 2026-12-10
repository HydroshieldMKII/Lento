import { invoke } from '@tauri-apps/api/core';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

beforeEach(() => {
  serve();
  localStorage.clear();
  setZoom.mockClear();
});

afterEach(() => {
  window.__lentoToken = undefined;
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

  it('clears an earlier error when a sign-in connects', async () => {
    await start();
    const plex = vi.mocked(invoke).getMockImplementation()!;

    vi.mocked(invoke).mockImplementation(async (cmd, args) => {
      if (cmd === 'signin_start') return { id: 1, code: 'ab', url: 'https://app.plex.tv/auth#ab' };
      if (cmd === 'signin_check') return [{ name: 'Home', token: 'tk', uris: ['http://plex'] }];

      return plex(cmd, args);
    });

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
