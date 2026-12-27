import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => null), convertFileSrc: (p: string, s: string) => `${s}://${p}` }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));

vi.mock('@tauri-apps/api/window', () => {
  const win = {
    show: vi.fn(async () => {}),
    isMaximized: vi.fn(async () => false),
    unmaximize: vi.fn(async () => {}),
    setFullscreen: vi.fn(async () => {}),
  };

  return { getCurrentWindow: () => win };
});

vi.mock('@tauri-apps/api/webview', () => {
  const view = { setZoom: vi.fn(async () => {}) };

  return { getCurrentWebview: () => view };
});

class Observer {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Object.assign(globalThis, { ResizeObserver: Observer, IntersectionObserver: Observer });
Object.defineProperty(window, 'matchMedia', { value: (query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} }) });

Element.prototype.scrollTo = function () {};

Element.prototype.scrollIntoView = function () {};

document.elementFromPoint = () => null;

HTMLImageElement.prototype.decode = () => new Promise(() => {});

HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
  this.open = true;
};

HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
  this.open = false;
};

Element.prototype.animate = function () {
  const a = {
    onfinish: null as null | (() => void),
    oncancel: null,
    cancel() {},
    finish() {},
    pause() {},
    play() {},
    currentTime: 0,
    playState: 'finished',
    finished: Promise.resolve(),
  };

  setTimeout(() => a.onfinish?.());

  return a as unknown as Animation;
};

Element.prototype.getAnimations = () => [];

afterEach(cleanup);
