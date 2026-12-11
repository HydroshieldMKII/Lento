import { useSyncExternalStore } from 'react';

const subscribe = (on: () => void) => {
  document.addEventListener('visibilitychange', on);

  return () => document.removeEventListener('visibilitychange', on);
};

export const useVisible = () => useSyncExternalStore(subscribe, () => !document.hidden);
