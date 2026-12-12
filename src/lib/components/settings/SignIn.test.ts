import { invoke } from '@tauri-apps/api/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SignIn from './SignIn';

const servers = [
  { name: 'Home', token: 'tk', uris: ['https://a', 'https://b'] },
  { name: 'Work', token: 'tw', uris: ['https://c'] },
];

let answer: unknown;
let checks: number;

const onsave = vi.fn<(c: { url: string; token: string }) => Promise<string | null>>(async () => null);

const onstart = vi.fn();
const oncancel = vi.fn();

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

async function begin() {
  render(createElement(SignIn, { onsave, oncancel, onstart }));
  click('Sign in with Plex');
  await wait(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  answer = null;
  checks = 0;
  onsave.mockClear();
  oncancel.mockClear();

  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    if (cmd === 'signin_start') return { id: 1, code: 'ab', url: 'https://app.plex.tv/auth#ab' };

    if (cmd === 'signin_check') {
      checks++;

      return answer;
    }

    return null;
  });
});

afterEach(() => vi.useRealTimers());

describe('SignIn', () => {
  it('keeps keyboard focus on the button when opening Plex fails', async () => {
    vi.mocked(invoke).mockImplementation((cmd: string) => (cmd === 'signin_start' ? Promise.reject(new Error('offline')) : Promise.resolve(null)));
    render(createElement(SignIn, { onsave, oncancel, onstart }));
    const button = screen.getByRole('button', { name: 'Sign in with Plex' });

    button.focus();
    fireEvent.click(button);
    await wait(0);
    expect(screen.getByRole('alert').textContent).toContain('offline');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Sign in with Plex' }));
  });

  it('shows it is opening Plex and takes no second click until the browser opens', async () => {
    let open: (v: unknown) => void = () => {};

    vi.mocked(invoke).mockImplementation((cmd: string) => (cmd === 'signin_start' ? new Promise((done) => (open = done)) : Promise.resolve(null)));
    render(createElement(SignIn, { onsave, oncancel, onstart }));
    click('Sign in with Plex');
    await wait(0);
    const busy = screen.getByRole<HTMLButtonElement>('button', { name: 'Opening Plex…' });

    expect(busy.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busy);
    expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === 'signin_start')).toHaveLength(1);
    await act(async () => open({ id: 1, code: 'ab', url: 'https://app.plex.tv/auth#ab' }));
    expect(screen.getByRole('status').textContent).toBe('Waiting for you to sign in in your browser…');
  });

  it('waits for the browser and shows the address', async () => {
    await begin();

    expect(screen.getByRole('status').textContent).toBe('Waiting for you to sign in in your browser…');
    expect(screen.getByText('https://app.plex.tv/auth#ab')).toBeTruthy();
  });

  it('connects at once to a single server, trying the next address when one fails', async () => {
    answer = [servers[0]];
    onsave.mockResolvedValueOnce('refused');
    await begin();
    await wait(2000);

    expect(onsave.mock.calls.map((c) => c[0])).toEqual([
      { url: 'https://a', token: 'tk' },
      { url: 'https://b', token: 'tk' },
    ]);
  });

  it('says which server could not be reached', async () => {
    answer = [servers[1]];
    onsave.mockResolvedValue('refused');
    await begin();
    await wait(2000);

    expect(screen.getByRole('alert').textContent).toBe('Could not reach Work: refused');
    expect(screen.getByRole('button', { name: 'Sign in with Plex' })).toBeTruthy();
  });

  it('says why a server with no secure address cannot be reached', async () => {
    answer = [{ name: 'Far', token: 'tf', uris: [] }];
    await begin();
    await wait(2000);

    expect(screen.getByRole('alert').textContent).toBe('Could not reach Far: it has no secure address');
  });

  it('lets the user choose between several servers', async () => {
    answer = servers;
    await begin();
    await wait(2000);

    expect(screen.getByText('Choose a server')).toBeTruthy();
    click('Work');
    await wait(0);

    expect(onsave).toHaveBeenCalledWith({ url: 'https://c', token: 'tw' });
  });

  it('reports an account without servers', async () => {
    answer = [];
    await begin();
    await wait(2000);

    expect(screen.getByRole('alert').textContent).toBe('No Plex server found on this account');
  });

  it('stops polling on cancel', async () => {
    await begin();
    await wait(2000);
    const before = checks;

    click('Cancel');
    await wait(10_000);

    expect(checks).toBe(before);
    expect(screen.getByRole('button', { name: 'Sign in with Plex' })).toBeTruthy();
  });

  it('cancelling while connecting stops the server switch', async () => {
    let done: (v: string | null) => void = () => {};

    onsave.mockImplementationOnce(() => new Promise((r) => (done = r)));
    answer = [servers[1]];
    await begin();
    await wait(2000);
    click('Cancel');
    done(null);
    await wait(0);

    expect(oncancel).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Sign in with Plex' })).toBeTruthy();
  });

  it('lets a connection finish when Settings closes mid-way', async () => {
    onsave.mockImplementationOnce(() => new Promise(() => {}));
    answer = [servers[1]];
    const view = render(createElement(SignIn, { onsave, oncancel, onstart }));

    click('Sign in with Plex');
    await wait(2000);
    view.unmount();

    expect(oncancel).not.toHaveBeenCalled();
  });

  it('gives up after five minutes', async () => {
    await begin();
    await wait(5 * 60 * 1000 + 2000);

    expect(screen.getByRole('alert').textContent).toBe('Sign-in timed out');
  });

  it('keeps polling after a failed check', async () => {
    answer = [servers[1]];
    await begin();
    vi.mocked(invoke).mockRejectedValueOnce('offline');
    await wait(2000);

    expect(screen.getByRole('status').textContent).toBe('Waiting for you to sign in in your browser…');
    await wait(2000);

    expect(onsave).toHaveBeenCalledWith({ url: 'https://c', token: 'tw' });
  });

  it('says it has trouble reaching plex.tv while it keeps trying, and drops it once a check gets through', async () => {
    await begin();
    vi.mocked(invoke).mockRejectedValueOnce('plex.tv answered 408 Request Timeout');
    await wait(2000);

    expect(screen.getByText('Having trouble reaching plex.tv (plex.tv answered 408 Request Timeout). Still trying…')).toBeTruthy();
    await wait(2000);

    expect(screen.queryByText(/Having trouble/)).toBeNull();
  });

  it('stops at once when plex.tv refuses the sign-in code', async () => {
    await begin();
    vi.mocked(invoke).mockRejectedValueOnce('plex.tv answered 404 Not Found');
    await wait(2000);
    const before = checks;

    expect(screen.getByRole('alert').textContent).toBe('Sign-in failed: plex.tv answered 404 Not Found');
    await wait(10_000);

    expect(checks).toBe(before);
  });

  it('shows the last failed check when the time runs out', async () => {
    await begin();
    vi.mocked(invoke).mockRejectedValue('offline');
    await wait(5 * 60 * 1000 + 2000);

    expect(screen.getByRole('alert').textContent).toBe('Sign-in failed: offline');
  });

  it('stops trying addresses on cancel while connecting', async () => {
    answer = [servers[0]];
    let done!: (v: string) => void;

    onsave.mockImplementationOnce(() => new Promise<string>((r) => (done = r)));
    await begin();
    await wait(2000);
    click('Cancel');
    done('refused');
    await wait(0);

    expect(onsave).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Sign in with Plex' })).toBeTruthy();
  });

  it('shows the error of a failed start', async () => {
    vi.mocked(invoke).mockRejectedValueOnce('no network');
    await begin();

    expect(screen.getByRole('alert').textContent).toBe('Sign-in failed: no network');
  });

  it('returns to the sign-in button after connecting', async () => {
    answer = [servers[0]];
    onsave.mockResolvedValue(null);
    await begin();
    await wait(2000);

    expect(onsave).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Sign in with Plex' })).toBeTruthy();
  });

  it('tells Settings when a new sign-in starts', async () => {
    onstart.mockClear();
    await begin();

    expect(onstart).toHaveBeenCalledOnce();
  });
});
