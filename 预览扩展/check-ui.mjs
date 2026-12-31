import { checkWorkUI } from './check-work-ui.mjs';
// This is a development check, independent of the host's permission checks.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const root = import.meta.dirname;
const controls = new Map(
  Object.entries({
    button: 'Button',
    input: 'Input / Checkbox / Switch',
    textarea: 'Textarea',
    label: 'FieldLabel',
    select: 'Select / SelectField',
    datalist: 'Combobox',
    option: 'SelectItem',
    optgroup: 'SelectGroup',
    dialog: 'Dialog / Sheet',
    details: 'Collapsible',
    summary: 'CollapsibleTrigger',
    progress: 'Progress',
    meter: 'Progress',
    fieldset: 'FieldSet',
    legend: 'FieldLegend',
    hr: 'Separator',
    a: 'Button variant="link"',
    table: 'Table',
  }),
);
const dialogs = { alert: 'Alert', confirm: 'AlertDialog', prompt: 'Dialog + Input' };
const handlers = new Set([
  'onClick',
  'onDoubleClick',
  'onPointerDown',
  'onPointerUp',
  'onMouseDown',
  'onMouseUp',
  'onTouchEnd',
  'contentEditable',
]);
const interactive = /^(button|checkbox|combobox|link|listbox|menuitem|option|radio|slider|spinbutton|switch|tab|textbox)$/;
const script = /\.[cm]?[jt]sx?$/i;
const primitive = /^(?:@radix-ui\/|radix-ui(?:\/|$)|@base-ui\/|antd(?:\/|$)|@mui\/)/;
const rawColor =
  /(?:^|[\s:])(?:text|bg|ring|border|fill|stroke|outline|shadow|from|to|via)-(?:\[(?:#|rgb|hsl|oklch)|(?:white|black)\b|[a-z]+-\d{2,3}\b)/;
const fixedColor = /#[\da-f]{3,8}\b|(?:oklch|oklab|rgba?|hsla?)\(\s*[\d.]/i;

function filesIn(dir) {
  if (!lstatSync(join(root, dir)).isDirectory()) throw new Error('源码必须为普通目录 ' + dir);
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') return [];
    const path = dir + '/' + entry.name;
    if (entry.isDirectory()) return filesIn(path);
    if (!entry.isFile()) throw new Error('插件只能包含普通文件 ' + path);
    return path;
  });
}

// Each src/<name>.html with a matching ui/<name>.tsx is an independent
// React entry. Plain HTML pages without a matching TSX remain untouched.
export function uiEntries() {
  const sources = new Set(filesIn('ui'));
  return filesIn('src')
    .filter((path) => path.endsWith('.html'))
    .map((path) => path.slice(4, -5))
    .filter((name) => sources.has('ui/' + name + '.tsx'))
    .sort();
}

function readManifest() {
  const file = join(root, 'src/work-plugin.json');
  if (!lstatSync(file).isFile()) throw new Error('清单必须是普通文件');
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function hasDeclarativeView() {
  const manifest = readManifest();
  return [...(manifest.contributes?.panels ?? []), ...(manifest.leftSidebar ?? [])].some((item) => item.frame === 'declarative');
}

// Select local TSX entries matching a React declaration or *.react.tsx. Never
// pass a manifest path directly to the compiler or the output writer.
export function reactEntries() {
  const manifest = readManifest();
  const panels = manifest.contributes?.panels ?? [];
  const entries = new Set(panels.filter((item) => item.frame === 'react').map((item) => item.entry));
  for (const link of manifest.leftSidebar ?? []) {
    const panel = panels.find((item) => item.id === link.panel);
    if ((link.frame ?? panel?.frame) === 'react') entries.add(link.entry ?? panel?.entry);
  }
  const paths = filesIn('ui')
    .filter((path) => path.endsWith('.tsx'))
    .flatMap((path) => {
      const name = path.slice(3, -4);
      // Ship both offline choices in the starter, so the native generator does
      // not need Node.js to switch the menu renderer.
      if (name.endsWith('.react')) entries.add(name + '.mjs');
      return [name + '.js', name + '.mjs'].filter((entry) => entries.has(entry));
    });
  for (const name of uiEntries()) {
    if (entries.has(name + '.js')) throw new Error('React 与 iframe 不能共用 JS 产物 ' + name + '.js');
  }
  return paths.sort();
}

// Re-use the included offline build only while sources AND outputs still match.
export function fingerprint() {
  const hash = createHash('sha256');
  hash.update(JSON.stringify(reactEntries()));
  const paths = [
    'check-ui.mjs',
    'check-work-ui.mjs',
    'work-ui.json',
    'styles.mjs',
    'offline-office.mjs',
    'tsconfig.json',
    'pnpm-lock.yaml',
    ...filesIn('ui'),
    ...filesIn('src').filter((p) => script.test(p) || /\.(?:css|html?)$/i.test(p)),
  ];
  for (const path of paths.sort()) {
    const file = join(root, path);
    if (!lstatSync(file).isFile()) throw new Error('不支持链接文件 ' + path);
    const bytes = readFileSync(file);
    hash.update(JSON.stringify([path, bytes.length])).update(bytes);
  }
  return hash.digest('hex');
}

function property(node) {
  if (node?.type === 'Identifier' || node?.type === 'JSXIdentifier') return node.name;
  if (node?.type === 'MemberExpression') return node.computed ? node.property.value : node.property.name;
}

function literal(node) {
  if (node?.type === 'JSXExpressionContainer') return literal(node.expression);
  if (node?.type === 'Literal') return node.value;
  if (node?.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0].value.cooked;
}

export async function checkSource(path, source) {
  const errors = [];
  function report(offset, reason) {
    const prefix = source.slice(0, offset);
    errors.push(path + ':' + prefix.split('\n').length + ':' + (offset - prefix.lastIndexOf('\n')) + ' ' + reason);
  }
  function control(name, start) {
    if (controls.has(name)) report(start, '禁止原生 <' + name + '>，请使用 shadcn ' + controls.get(name));
  }
  if (path.endsWith('.css') && path !== 'ui/theme.css') {
    const css = source.replace(/\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, ' '));
    for (const match of css.matchAll(/(?:@apply\s+|[\w-]+\s*:)[^;{}]+(?=;|})/g)) {
      if (rawColor.test(match[0]) || fixedColor.test(match[0])) report(match.index, '请从 ui/theme.css 使用 Work 语义色');
    }
  } else if (/\.html?$/i.test(path)) {
    const html = source.replace(/<!--[\s\S]*?-->/g, (s) => s.replace(/[^\n]/g, ' '));
    for (const m of html.matchAll(/<([a-z][\w:-]*)\b([^>]*)>/gi)) {
      control(m[1].toLowerCase(), m.index);
      if (m[1].toLowerCase() === 'style') report(m.index, '请在 ui/ 内使用 Tailwind 与主题变量');
      if (/\sstyle\s*=/i.test(m[2]) || rawColor.test(m[2].replace(/["']/g, ' ')))
        report(m.index, '请使用 Work 语义色与 Tailwind 布局');
      if (/\s(?:on\w+\s*=|contenteditable\b|role\s*=\s*["']?(?:button|checkbox|switch|combobox|textbox)\b)/i.test(m[2]))
        report(m.index, '请在 TSX 中组合 shadcn 控件，禁止在 HTML 中手写交互');
    }
    for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi))
      if (m[1].trim()) report(m.index, '请将内联脚本迁至面板 TSX 入口');
  } else if (script.test(path) && !path.startsWith('ui/components/ui/')) {
    const { parseSync } = await import('vite');
    const parsed = parseSync(path, source);
    for (const error of parsed.errors) report(error.labels?.[0]?.start ?? 0, error.message);
    const factories = new Set(['createElement', 'jsx', 'jsxs', 'jsxDEV']);
    for (const node of parsed.program.body) {
      if (node.type !== 'ImportDeclaration' || !/^react(?:\/jsx(?:-dev)?-runtime)?$/.test(node.source.value)) continue;
      for (const spec of node.specifiers) {
        if (factories.has(property(spec.imported))) factories.add(spec.local.name);
      }
    }
    function visit(node) {
      if (!node || typeof node !== 'object') return;
      if (node.type === 'JSXOpeningElement') {
        const tag = property(node.name);
        control(tag, node.start);
        for (const a of node.attributes) {
          const key = property(a.name);
          if (key === 'dangerouslySetInnerHTML') report(a.start, '请用 React 和 shadcn 组件渲染内容');
          if (tag && /^[a-z]/.test(tag) && (handlers.has(key) || (key === 'role' && interactive.test(literal(a.value)))))
            report(a.start, '请用 shadcn 控件替代手写的可交互 <' + tag + '>');
          if (key === 'style' && fixedColor.test(source.slice(a.start, a.end)))
            report(a.start, '请使用 Work 语义色或组件 variant');
          if (key === 'className' && rawColor.test(source.slice(a.start, a.end).replace(/["'`]/g, ' ')))
            report(a.start, '请使用 Work 语义色或组件 variant');
        }
      }
      const module = literal(node.source);
      if (primitive.test(module)) report(node.start, '请从 @/components/ui 导入 shadcn 组件，避免直接使用 ' + module);
      if (node.type === 'CallExpression' || node.type === 'NewExpression') {
        const name = property(node.callee);
        const first = literal(node.arguments[0]);
        if (name === 'require' && primitive.test(first))
          report(node.start, '请从 @/components/ui 导入 shadcn 组件，避免直接使用 ' + first);
        if (factories.has(name) && typeof first === 'string') control(first.toLowerCase(), node.start);
        if (name === 'createElementNS') control(literal(node.arguments[1]), node.start);
        if (name === 'Option') control('option', node.start);
        if (
          Object.hasOwn(dialogs, name) &&
          (!node.callee.object || ['window', 'globalThis', 'self'].includes(property(node.callee.object)))
        )
          report(node.start, '禁止使用 ' + name + '()，请使用 shadcn ' + dialogs[name]);
        if (name === 'insertAdjacentHTML' || (name === 'write' && property(node.callee.object) === 'document'))
          report(node.start, '请用 React 和 shadcn 组件渲染内容');
      }
      if (node.type === 'AssignmentExpression' && ['innerHTML', 'outerHTML'].includes(property(node.left)))
        report(node.start, '请用 React 和 shadcn 组件渲染内容');
      for (const child of Object.values(node)) {
        if (Array.isArray(child)) child.forEach(visit);
        else if (child && typeof child === 'object') visit(child);
      }
    }
    visit(parsed.program);
  }
  return errors;
}

export async function checkUI() {
  checkWorkUI(root);
  const errors = [];
  const compiled = new Set(uiEntries().flatMap((name) => ['src/' + name + '.js', 'src/preview.css']));
  for (const entry of reactEntries()) compiled.add('src/' + entry);
  for (const path of [...filesIn('ui'), ...filesIn('src')]) {
    if (path === 'ui/work-ui.css' || compiled.has(path) || !(script.test(path) || /\.(?:css|html?)$/i.test(path))) continue;
    errors.push(...(await checkSource(path, readFileSync(join(root, path), 'utf8'))));
  }
  if (errors.length) throw new Error(errors.join('\n'));
}

if (import.meta.main) {
  try {
    await checkUI();
    console.log('shadcn 界面检查通过');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
