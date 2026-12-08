import { createContext, useContext } from 'react';
import type { Cfg } from '../api';

export type Shared = { cfg: Cfg | null; served: Cfg | null; menuOpen: boolean };

export const SharedContext = createContext<Shared>({ cfg: null, served: null, menuOpen: false });

export const useShared = () => useContext(SharedContext);
