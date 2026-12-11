import { AppProvider } from './lib/app/provider';
import Boundary from './lib/components/layout/Boundary';
import Shell from './lib/components/layout/Shell';
import type { PlayerStore } from './lib/player/player';

export default function App({ store }: { store?: PlayerStore }) {
  return (
    <AppProvider store={store}>
      <Boundary>
        <Shell />
      </Boundary>
    </AppProvider>
  );
}
