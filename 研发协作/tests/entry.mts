import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export type Surface = 'panel' | 'page';

// Mirror the Work snapshot reader. Keep each HTML entry responsible for its
// own resource references, so a missing or cross-wired bundle fails the test.
export async function inlineEntry(surface: Surface, dir = process.env.TAPD_TEST_PACKAGE || 'dist') {
  const read = (extension: string) => readFile(join(dir, surface + '.' + extension), 'utf8');
  const [html, js, css] = await Promise.all([read('html'), read('js'), read('css')]);
  const script = '<script src="./' + surface + '.js"></script>';
  const style = '<link rel="stylesheet" href="./' + surface + '.css" />';
  assert.ok(html.includes(script) && html.includes(style), '入口引用必须匹配 ' + surface);
  const inline = (body: string) => body.replace(/<\/(script|style)/gi, '<\\/$1');
  return html
    .replace(style, () => '<style>' + inline(css) + '</style>')
    .replace(script, () => '<script>' + inline(js) + '</script>');
}

export async function testDocument(surface: Surface) {
  return (
    '<!doctype html><html><head><meta charset="utf-8"><script>' +
    'const surface=' +
    JSON.stringify(surface) +
    ';' +
    String.raw`
      const changed = new Set();
      window.notifyStorage = key => { for (const callback of changed) callback({key}); };
      const events = new Map();
      const methods = new Set(['plugin.request', 'storage.keys', 'storage.get', 'storage.set', 'task.openDraft']);
      if (surface === 'panel') methods.add('work.openPage');
      window.postToPanel = ({ event, payload }) => {
        if (event === 'visibility.changed') window.work.visible = payload.visible;
        for (const listener of events.get(event) ?? []) listener(payload);
      };
      window.setWorkMethod = (method, enabled) => {
        if (enabled) methods.add(method);
        else methods.delete(method);
        window.postToPanel({ event: 'host.methodsChanged' });
      };
      window.work = {
        api: { protocol: 0, major: 0, minor: 1 }, surface, visible: true,
        on(event, callback) {
          if (!events.has(event)) events.set(event, new Set());
          const listeners = events.get(event);
          listeners.add(callback);
          return { dispose: () => listeners.delete(callback) };
        },
        host: {
          has: m => methods.has(m),
          call: (method, params) => host(method, params ?? {}),
        },
        plugin: { request: (name, input) => host(name, input) },
        storage: {
          keys: () => host('storage.keys', {}), get: key => host('storage.get', {key}),
          set: (key, value) => host('storage.set', {key, value}),
          onDidChange(fn) { changed.add(fn); return { dispose: () => changed.delete(fn) }; },
        },
      };
    </script></head>` +
    (await inlineEntry(surface)) +
    '</html>'
  );
}
