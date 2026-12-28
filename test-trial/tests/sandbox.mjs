import { readFileSync, mkdirSync } from 'node:fs';
import { installApi } from './fixture.mjs';
import { fileURLToPath } from 'node:url';
export const read = (name) => readFileSync(new URL('../dist/test-trial/' + name, import.meta.url), 'utf8');
const csp =
  "default-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
const light = {
  background: '#ffffff',
  foreground: '#18181b',
  primary: '#18181b',
  'primary-foreground': '#fafafa',
  muted: '#f4f4f5',
  'muted-foreground': '#65656e',
  border: '#e4e4e7',
  input: '#dedee4',
  destructive: '#c62f42',
  'status-success': '#16815a',
  'status-warning-text': '#925c11',
};
const dark = {
  background: '#18181b',
  foreground: '#fafafa',
  primary: '#fafafa',
  'primary-foreground': '#18181b',
  muted: '#27272a',
  'muted-foreground': '#aaaab3',
  border: '#3f3f46',
  input: '#414147',
  destructive: '#ff7686',
  'status-success': '#69cba6',
  'status-warning-text': '#fac463',
};
const tokens = (theme) =>
  Object.entries(theme === 'dark' ? dark : light)
    .map(([k, v]) => '--work-' + k + ':' + v)
    .join(';');
export const artifacts = fileURLToPath(new URL('../dist/checks/', import.meta.url));
export function frameDocument(surface, theme, setup) {
  const body = read(surface + '.html')
    .replace(/<link rel="stylesheet"[^>]*>/, () => '<style>' + read(surface + '.css') + '</style>')
    .replace(
      /<script src="[^>]*><\/script>/,
      () => '<script>' + read(surface + '.js').replaceAll('</script', '<\\/script') + '</script>',
    );
  return (
    '<!doctype html><html class="' +
    theme +
    '" style="color-scheme:' +
    theme +
    ';' +
    tokens(theme) +
    '"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    csp +
    '"><script>' +
    setup +
    '</script></head>' +
    body +
    '</html>'
  );
}
export async function sandbox(browser, fixture, { width = 1190, height = 802, theme = 'light', surface = 'page' } = {}) {
  const errors = [],
    network = [];
  const ctx = await browser.newContext({ viewport: { width, height }, locale: 'zh-CN', reducedMotion: 'reduce' });
  ctx.setDefaultTimeout(4500);
  await ctx.route('**/*', (route) => {
    network.push(route.request().url().slice(0, 120));
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.exposeFunction('dispatchWork', (method, args) => fixture.call(method, args));
  const setup =
    'const installed=(' +
    installApi +
    ')(' +
    JSON.stringify(surface) +
    ',' +
    JSON.stringify([...fixture.available]) +
    ',window.dispatchWork);window.work=installed.api;window.emit=installed.emit;';
  const html = frameDocument(surface, theme, setup);
  await page.setContent(
    '<!doctype html><style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:none}</style><iframe sandbox="allow-scripts"></iframe>',
  );
  await page.locator('iframe').evaluate((el, doc) => {
    el.srcdoc = doc;
  }, html);
  const frame = page.frames()[1];
  const emit = (name, event) => frame.evaluate(([n, e]) => window.emit(n, e), [name, event]);
  const off = fixture.subscribe((name, event) => void emit(name, event).catch(() => {}));
  await frame
    .locator('main')
    .waitFor()
    .catch((err) => {
      throw Error([err.message, ...errors].join('\n'));
    });
  const shot = async (name) => {
    mkdirSync(artifacts, { recursive: true });
    await page.screenshot({ path: artifacts + name + '.png', animations: 'disabled', caret: 'hide' });
  };
  const close = async () => {
    off();
    await ctx.close();
  };
  return { page, frame, shot, emit, close, errors, network };
}
