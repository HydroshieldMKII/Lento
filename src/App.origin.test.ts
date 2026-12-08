import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { nav, row, start } from './test/app';
import { sent, serve } from './test/plex';

beforeEach(() => serve());

const link = () => screen.queryByRole('button', { name: 'Playing from Mix' });

describe('Playing from link', () => {
  it('shows after playing a playlist and opens it', async () => {
    await start();
    expect(link()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Play Mix' }));
    await waitFor(() => expect(link()).toBeTruthy());
    expect(link()!.title).toBe('Mix');
    fireEvent.click(nav('Albums'));
    await screen.findByText('Record');
    fireEvent.click(link()!);
    await screen.findByText('Song 1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('Mix');
    expect(link()!.getAttribute('aria-current')).toBe('page');
  });

  it('is absent when the queue starts from an album', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Play Mix' }));
    await waitFor(() => expect(link()).toBeTruthy());
    fireEvent.click(nav('Albums'));
    fireEvent.click(await screen.findByRole('button', { name: 'Play Record' }));
    await waitFor(() => expect(sent('play').length).toBe(2));
    await waitFor(() => expect(link()).toBeNull());
  });

  it('is restored from the saved queue', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Play Mix' }));
    await waitFor(() => expect(link()).toBeTruthy());
    const saved = localStorage.getItem('queue')!;

    cleanup();
    await start({ queue: saved });
    expect(link()).toBeTruthy();
    fireEvent.click(link()!);
    await screen.findByText('Song 1');
    expect(document.querySelector('header')!.classList.contains('hero')).toBe(true);
  });

  it('goes away when the playlist is deleted', async () => {
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Play Mix' }));
    await waitFor(() => expect(link()).toBeTruthy());
    fireEvent.contextMenu(row('Mix'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await screen.findByText('Deleted Mix');
    expect(link()).toBeNull();
  });
});
