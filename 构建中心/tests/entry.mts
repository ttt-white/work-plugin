import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export const dir = join(import.meta.dirname, '../dist/build-center');
export async function inlineEntry(root = dir) {
  const read = (ext: string) => readFile(join(root, 'panel.' + ext), 'utf8');
  const [html, js, css] = await Promise.all([read('html'), read('js'), read('css')]);
  const script = '<script src="./panel.js"></script>',
    style = '<link rel="stylesheet" href="./panel.css" />';
  assert.ok(html.includes(script) && html.includes(style));
  const inline = (content: string) => content.replace(/<\/(script|style)/gi, '<\\/$1');
  return html
    .replace(style, () => '<style>' + inline(css) + '</style>')
    .replace(script, () => '<script>' + inline(js) + '</script>');
}
// The preview and the UI tests share the same stand-in values for Work theme tokens.
const preview = await readFile(new URL('./preview/preview.css', import.meta.url), 'utf8');
const colors = preview.slice(preview.indexOf(':root'));
export async function testDocument(
  options: { surface?: 'page' | 'panel'; source?: string; theme?: 'light' | 'dark'; methods?: string[] } = {},
) {
  const { surface = 'page', theme = 'light', methods = ['plugin.request', 'work.openPage'] } = options;
  const csp =
    "default-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  return (
    '<!doctype html><html class="' +
    theme +
    '"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    csp +
    '"><style>' +
    colors +
    '</style><script>' +
    'const methods=' +
    JSON.stringify(methods) +
    ';const surface=' +
    JSON.stringify(surface) +
    ';' +
    documentFixture() +
    '</script></head>' +
    (await inlineEntry(options.source)) +
    '</html>'
  );
}
function documentFixture() {
  return 'window.work={api:{major:1,minor:0},surface,host:{has:m=>methods.includes(m),call:(name,input)=>bridge(name,input||{})},plugin:{request:(name,input)=>bridge(name,input)},on(event,fn){if(event==="workspace.changed")window.changed=fn;return {dispose(){delete window.changed}}}};';
}
