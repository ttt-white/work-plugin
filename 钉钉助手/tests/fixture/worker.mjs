// Start the packaged Worker in a child whose HOME and PATH contain only test fixtures.
import { activate } from '../../dist/worker.mjs';

const handlers = new Map();
const send = (message) => process.connected && process.send(message);
process.once('disconnect', () => process.exit(0));
await activate({
  api: { protocol: 0, major: 0, minor: 1, patch: 0 },
  panels: {
    handle(name, handler) {
      handlers.set(name, handler);
      return { dispose: () => handlers.delete(name) };
    },
    post: (event, payload, options) => send({ type: 'post', event, payload, panel: options?.panel }),
  },
  host: {
    has: (name) => name === 'notifications.show',
    async call(name, params) {
      if (name !== 'notifications.show') throw Error(name);
      send({ type: 'notification', params });
      return { delivered: true };
    },
  },
  log: (message) => send({ type: 'log', message }),
});
process.on('message', async ({ type, id, panel, name, input }) => {
  if (type === 'shutdown') return process.disconnect();
  try {
    const handle = handlers.get(name);
    if (!handle) throw Error('Unknown panel method ' + name);
    const result = await handle(input, { panel, signal: AbortSignal.timeout(120_000) });
    send({ type: 'reply', id, result });
  } catch (error) {
    send({ type: 'reply', id, error: error.message });
  }
});
send({ type: 'ready' });
