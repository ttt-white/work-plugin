import './preview.css';

// Isolated preview. The local server injects sample responses, never the real Worker or a task bridge.
const params = new URLSearchParams(location.search);
const dark =
  params.get('theme') === 'dark' || (!params.has('theme') && matchMedia('(prefers-color-scheme: dark)').matches);
document.documentElement.classList.toggle('dark', dark);
Object.defineProperty(window, 'work', {
  value: {
    api: { major: 1, minor: 0 },
    surface: params.get('surface') === 'panel' ? 'panel' : 'page',
    host: { has: (method: string) => method === 'plugin.request' && !params.has('offline') },
    plugin: {
      async request(name: string, input: unknown, options?: { signal?: AbortSignal }) {
        const response = await fetch('/__demo', {
          method: 'POST',
          headers: { 'x-demo': 'build-center' },
          body: JSON.stringify({ name, input }),
          signal: options?.signal,
        });
        return response.json();
      },
    },
    on: () => ({ dispose() {} }),
  },
});
await import('../../ui/panel.tsx');
