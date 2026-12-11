import { expect, it, vi } from 'vitest';
import { ms } from './ui';

it('reads a duration token once', () => {
  document.documentElement.style.setProperty('--medium', '0.5s');
  const read = vi.spyOn(window, 'getComputedStyle');

  expect(ms('--medium', 200)).toBe(500);
  expect(ms('--medium', 200)).toBe(500);
  expect(read).toHaveBeenCalledTimes(1);
});
