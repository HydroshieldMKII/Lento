import { getCurrentWindow } from '@tauri-apps/api/window';
import { useEffect } from 'react';
import { useAppStore } from '../app/provider';
import { MOD } from '../ui';

export function useFullscreen() {
  const app = useAppStore();

  useEffect(() => {
    if (MOD === '⌘') return;
    const win = getCurrentWindow();

    const fill = async () => {
      if (!app.getState().fullscreen && (await win.isMaximized())) app.getState().setFullscreen(true);
    };

    const onresize = () => void fill().catch(() => {});

    addEventListener('resize', onresize);

    return () => removeEventListener('resize', onresize);
  }, [app]);
}
