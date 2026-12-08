import { configure, makeAutoObservable, type AnnotationsMap } from 'mobx';

configure({ enforceActions: 'never' });

export const observable = <T extends object>(store: T, overrides: AnnotationsMap<T, never> = {}) => makeAutoObservable(store, overrides);
