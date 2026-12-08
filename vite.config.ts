import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: { port: 5173, strictPort: true, watch: { ignored: ['**/src-tauri/**', '**/build-dir/**', '**/.flatpak-builder/**'] } },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
});
