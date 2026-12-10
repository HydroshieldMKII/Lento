import { invoke } from '@tauri-apps/api/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DebugLogs from './DebugLogs';

let lines: { at: number; text: string }[];

beforeEach(() => {
  lines = [{ at: Date.UTC(2026, 0, 1, 12, 0, 0), text: 'Sample rate 48000 Hz is not supported; converting 48000 Hz to 44100 Hz' }];
  vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === 'logs' ? lines : null));
});

const toggle = async (details: HTMLDetailsElement) => {
  details.open = !details.open;

  await act(async () => {
    fireEvent(details, new Event('toggle'));
  });
};

describe('DebugLogs', () => {
  it('starts collapsed and loads nothing until opened', () => {
    const { container } = render(createElement(DebugLogs));

    expect(container.querySelector('details')!.open).toBe(false);
    expect(vi.mocked(invoke).mock.calls.some(([c]) => c === 'logs')).toBe(false);
  });

  it('shows the lines when opened and again after Refresh', async () => {
    const { container } = render(createElement(DebugLogs));

    await toggle(container.querySelector('details')!);
    expect(container.querySelector('pre')!.textContent).toContain('converting 48000 Hz to 44100 Hz');

    lines = [...lines, { at: Date.now(), text: 'output open: Thresh at 44100 Hz, 2 ch' }];

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    });

    expect(container.querySelector('pre')!.textContent).toContain('output open: Thresh');
  });

  it('says when nothing was logged and disables Copy', async () => {
    lines = [];
    const { container } = render(createElement(DebugLogs));

    await toggle(container.querySelector('details')!);

    expect(screen.getByText('Nothing logged yet.')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Copy' }).disabled).toBe(true);
  });
});
