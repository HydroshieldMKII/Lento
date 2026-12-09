import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { start } from '../../../test/app';
import { calls, sent, serve } from '../../../test/plex';
import { readPref } from '../../prefs';
import { invoke } from '@tauri-apps/api/core';
import { vi } from 'vitest';

const devices = [
  { id: 'alsa:default', name: 'Default' },
  { id: 'alsa:front', name: 'Front speakers' },
];

beforeEach(() => {
  serve();
  const base = vi.mocked(invoke).getMockImplementation()!;

  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    if (cmd === 'audio_devices') {
      calls.push({ cmd, args: {} });

      return devices;
    }

    return base(cmd, args as never);
  });
});

const open = async (storage: Record<string, string> = {}) => {
  await start(storage);
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));

  return screen.findByRole<HTMLSelectElement>('combobox', { name: 'Output device' });
};

describe('output device', () => {
  it('lists the devices and sends the chosen one', async () => {
    const select = await open();

    await screen.findByRole('option', { name: 'Front speakers' });
    expect([...select.options].map((o) => o.text)).toEqual(['System default', 'Default', 'Front speakers']);
    fireEvent.change(select, { target: { value: 'alsa:front' } });

    expect(sent('set_output_device').at(-1)?.args).toEqual({ id: 'alsa:front' });
    expect(readPref('device')).toBe('alsa:front');
  });

  it('goes back to the system default with null', async () => {
    const select = await open({ device: 'alsa:front' });

    await screen.findByRole('option', { name: 'Front speakers' });
    fireEvent.change(select, { target: { value: '' } });

    expect(sent('set_output_device').at(-1)?.args).toEqual({ id: null });
    expect(readPref('device')).toBe('');
  });

  it('shows a saved device that is gone as unavailable', async () => {
    const select = await open({ device: 'alsa:gone' });

    await screen.findByRole('option', { name: 'Front speakers' });

    expect(select.value).toBe('alsa:gone');
    expect(screen.getByRole('option', { name: 'alsa:gone (unavailable)' })).toBeTruthy();
  });

  it('sends the saved device at start', async () => {
    await open({ device: 'alsa:front' });

    expect(sent('set_output_device')[0]?.args).toEqual({ id: 'alsa:front' });
  });
});
