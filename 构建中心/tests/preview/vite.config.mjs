import { join } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';
import { extraJobs, fixture, records } from '../fixtures.mts';
const root = join(import.meta.dirname, '../..');
// The dev server only calls the in-memory test service. No user configuration or host bridge is available.
function demo() {
  return {
    name: 'build-center-demo',
    configureServer(server) {
      const { bridge, state } = fixture(records());
      state.jobs.push(...extraJobs);
      server.middlewares.use('/__demo', async (req, res) => {
        if (req.method !== 'POST' || req.headers['x-demo'] !== 'build-center') {
          res.writeHead(403).end();
          return;
        }
        try {
          let body = '';
          for await (const chunk of req) {
            body += String(chunk);
            if (body.length > 64000) throw Error();
          }
          const { name, input } = JSON.parse(body);
          const result = await bridge(name, input);
          res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
        } catch {
          res.writeHead(400).end();
        }
      });
    },
  };
}
export default defineConfig({
  root: join(root, 'tests/preview'),
  publicDir: false,
  envDir: false,
  cacheDir: join(root, 'node_modules/.vite/preview'),
  plugins: [tailwindcss(), demo()],
  resolve: { alias: { '@': join(root, 'ui') } },
  server: {
    host: '127.0.0.1',
    port: 5175,
    strictPort: true,
    fs: { allow: ['tests/preview', 'ui', 'src/sdk.ts', 'shared', 'node_modules'].map((p) => join(root, p)) },
  },
});
