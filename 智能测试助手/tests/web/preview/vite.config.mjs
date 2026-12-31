import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';

const project = resolve(import.meta.dirname, '../../..');
export default defineConfig({
  root: import.meta.dirname,
  publicDir: false,
  envDir: false,
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': resolve(project, 'ui') } },
  server: { host: '127.0.0.1', port: 4177, strictPort: true, fs: { allow: [project] } },
});
