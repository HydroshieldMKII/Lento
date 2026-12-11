import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { nav, row, start } from './test/app';
import { serve, state } from './test/plex';

beforeEach(() => serve());

describe('opening an album from a card', () => {
  it('shows its header at once and the tracks when they arrive', async () => {
    await start();
    fireEvent.click(nav('Albums'));
    await screen.findByText('Band · 2001');

    let release = () => {};

    state.hold = { path: /\/library\/metadata\/al1/, until: new Promise<void>((r) => (release = r)) };
    const cardArt = document.querySelector('.card img')?.getAttribute('src');

    fireEvent.click(row('Record'));
    expect(screen.getByRole('heading', { name: 'Record' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Band' })).toBeTruthy();
    expect(screen.getByText('2001')).toBeTruthy();
    expect(document.querySelector('.head-main img')?.getAttribute('src')).toBe(cardArt);
    expect(document.querySelector('.tracks.skeleton')).toBeTruthy();
    expect(screen.queryByText('No tracks on this album')).toBeNull();
    release();
    await screen.findByText('Song 1');
    await waitFor(() => expect(document.querySelector('.tracks.skeleton')).toBeNull());
    expect(screen.getByText('2001 · 3 tracks · 10 min')).toBeTruthy();
  });

  it('still shows the loading error when the album request fails', async () => {
    await start();
    fireEvent.click(nav('Albums'));
    await screen.findByText('Band · 2001');
    state.fail = /\/library\/metadata\/al1/;
    fireEvent.click(row('Record'));
    await screen.findByRole('button', { name: 'Retry' });
  });
});

describe('opening an album or artist from elsewhere', () => {
  it('shows the album cover and artist at once from a track row link', async () => {
    await start();
    fireEvent.click(row('Mix'));
    await screen.findByText('Song 1');
    state.hold = { path: /\/library\/metadata\/al1/, until: new Promise<void>(() => {}) };
    fireEvent.click(document.querySelector('.tracks .album.go')!);
    expect(screen.getByRole('heading', { name: 'Record' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Band' })).toBeTruthy();
    expect(document.querySelector('.head-main img')).toBeTruthy();
  });

  it('shows the artist photo at once from the album page byline', async () => {
    await start();
    fireEvent.click(nav('Albums'));
    await screen.findByText('Band · 2001');
    fireEvent.click(row('Record'));
    await screen.findByText('Song 1');
    state.hold = { path: /\/library\/metadata\/ar1/, until: new Promise<void>(() => {}) };
    fireEvent.click(screen.getByRole('button', { name: 'Band' }));
    expect(screen.getByRole('heading', { name: 'Band' })).toBeTruthy();
    expect([...document.querySelectorAll('.head-main img')].some((i) => i.getAttribute('src')?.includes('%252Fa%252F1'))).toBe(true);
  });

  it('drops the album cover at once when its artist page opens', async () => {
    await start();
    fireEvent.click(nav('Albums'));
    await screen.findByText('Band · 2001');
    fireEvent.click(row('Record'));
    await screen.findByText('Song 1');
    document.querySelectorAll('header img').forEach((i) => fireEvent.load(i));
    state.hold = { path: /\/library\/metadata\/ar1/, until: new Promise<void>(() => {}) };
    fireEvent.click(screen.getByRole('button', { name: 'Band' }));

    expect(document.querySelectorAll('.head-main img')).toHaveLength(1);
    expect(document.querySelectorAll('.hero-bg img')).toHaveLength(1);
  });

  it('shows the artist photo at once from the Artists grid', async () => {
    await start();
    fireEvent.click(nav('Artists'));
    await screen.findByText('Band');
    state.hold = { path: /\/library\/metadata\/ar1/, until: new Promise<void>(() => {}) };
    fireEvent.click(row('Band'));
    expect(screen.getByRole('heading', { name: 'Band' })).toBeTruthy();
    expect(document.querySelector('.head-main img')).toBeTruthy();
  });
});
