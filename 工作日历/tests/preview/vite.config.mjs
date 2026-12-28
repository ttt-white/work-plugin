import { join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Only the isolated browser fixture loads this entry. styles.mjs builds the two Work entries with configFile: false.
const root = join(import.meta.dirname, '../..');
export default defineConfig({
  root: join(root, 'tests/preview'),
  envDir: false,
  publicDir: false,
  cacheDir: join(root, 'node_modules/.vite/preview'),
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@/plugin.css': join(root, 'tests/preview/preview.css'), '@': join(root, 'ui') } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    fs: { allow: ['tests/preview', 'ui', 'src/sdk.ts', 'src/work-calendar.svg', 'node_modules'].map((path) => join(root, path)) },
  },
});
