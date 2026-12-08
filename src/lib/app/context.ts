import { createContext, useContext } from 'react';
import type { Cfg } from '../api';

export type Shared = { cfg: Cfg | null; served: Cfg | null };

export const SharedContext = createContext<Shared>({ cfg: null, served: null });

export const useShared = () => useContext(SharedContext);
