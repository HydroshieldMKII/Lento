import { fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cfg, mount, start } from '../../test/app';
import { sent, serve } from '../../test/plex';
import { readCfg, readPref } from '../prefs';

const keep = (c: object) => localStorage.setItem('cfg', JSON.stringify(c));

beforeEach(() => {
  serve();
  localStorage.clear();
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
    await screen.findByText('Mix');

    expect(readPref('cfg')).toEqual({ url: 'http://plex', token: 'new' });
    expect(sent('token_save').at(-1)?.args).toEqual({ token: 'new' });
  });
});
