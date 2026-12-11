import { invoke } from '@tauri-apps/api/core';
import { act, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import DebugLogs from './DebugLogs';

let lines: { at: number; text: string }[];

const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const box = () => screen.getByLabelText<HTMLPreElement>('Log lines');

beforeEach(() => {
  vi.useFakeTimers();
  lines = [{ at: Date.UTC(2026, 0, 1, 12, 0, 0), text: 'Sample rate 48000 Hz is not supported; converting 48000 Hz to 44100 Hz' }];
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === 'logs' ? lines : null));
});

afterEach(() => vi.useRealTimers());

describe('DebugLogs', () => {
  it('shows the logs at once, without being opened', async () => {
    render(createElement(DebugLogs));
    await tick(0);

    expect(box().textContent).toContain('converting 48000 Hz to 44100 Hz');
  });

  it('picks up new lines on its own', async () => {
    render(createElement(DebugLogs));
    await tick(0);
    lines = [...lines, { at: Date.now(), text: 'output open: Thresh at 44100 Hz, 2 ch' }];
    await tick(1000);

    expect(box().textContent).toContain('output open: Thresh');
  });

  it('stays where the reader scrolled to when new lines arrive', async () => {
    render(createElement(DebugLogs));
    await tick(0);
    Object.defineProperties(box(), { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 200, configurable: true } });
    box().scrollTop = 100;
    lines = [...lines, { at: Date.now(), text: 'later' }];
    await tick(1000);

    expect(box().scrollTop).toBe(100);
  });

  it('copies on the first press, even where the async clipboard is refused, then goes back to Copy', async () => {
    const copied: string[] = [];

    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('not allowed')) }, configurable: true });

    document.execCommand = vi.fn(() => {
      copied.push(document.querySelector('textarea')?.value ?? '');

      return true;
    });

    onTestFinished(() => void Reflect.deleteProperty(document, 'execCommand'));
    render(createElement(DebugLogs));
    await tick(0);
    act(() => screen.getByRole('button', { name: 'Copy' }).click());
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(copied[0]).toContain('converting 48000 Hz to 44100 Hz');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copied' }));
    await tick(1600);
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  });

  it('says when nothing was logged and disables Copy', async () => {
    lines = [];
    render(createElement(DebugLogs));
    await tick(0);

    expect(screen.getByText('Nothing logged yet.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Copy' }).disabled).toBe(true);
  });
});
