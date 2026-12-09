import { invoke } from '@tauri-apps/api/core';

export type Pin = { id: number; code: string; url: string };
export type Server = { name: string; token: string; uris: string[] };

export const startSignIn = () => invoke<Pin>('signin_start');

export const checkSignIn = (id: number, code: string) => invoke<Server[] | null>('signin_check', { id, code });
