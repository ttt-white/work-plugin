import { SAXParser } from 'parse5-sax-parser';
import type { Block } from '../shared/protocol.ts';
import { TapdError } from './errors.ts';
export const hidden = new Set([
  'script',
  'style',
  'iframe',
  'template',
  'svg',
  'object',
  'noscript',
  'textarea',
  'title',
  'xmp',
  'math',
]);
const lines = new Set(['div', 'p', 'tr', 'br', 'li', 'pre', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote']);
const escape = (v: string) =>
  v.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replace(/\r?\n/g, '<br>');
// The original markup stays inside the Worker. A text patch only replaces the
// exact source spans that changed, leaving embeds, links and formatting intact.
type Part = { text: string; start: number; end: number; image?: boolean };
export function parseDescription(
  input: unknown,
  register?: (src: string, alt: string) => Block,
  limits = { chars: 48000, blocks: 400 },
) {
  const html = typeof input === 'string' ? input : '';
  const parts: Part[] = [],
    blocks: Block[] = [];
  const lists: number[] = [];
  const concealed: string[] = [];
  let used = 0,
    truncated = false;
  function append(s: string) {
    if (concealed.length || !s || truncated) return;
    if (used + s.length > limits.chars) {
      truncated = true;
      s = s.slice(0, limits.chars - used);
    }
    used += s.length;
    const last = blocks.at(-1);
    if (last?.type === 'text') last.value += s;
    else blocks.push({ type: 'text', value: s });
  }
  function newline() {
    const last = blocks.at(-1);
    if (last?.type === 'text' && last.value && !last.value.endsWith('\n')) append('\n');
  }
  const parser = new SAXParser({ sourceCodeLocationInfo: true });
  parser.on('startTag', ({ tagName: name, attrs: attributes, selfClosing, sourceCodeLocation }) => {
    if (hidden.has(name)) {
      if (!selfClosing || (name !== 'svg' && name !== 'math')) concealed.push(name);
      return;
    }
    if (concealed.length || truncated) return;
    const attrs = Object.fromEntries(attributes.map(({ name, value }) => [name, value]));
    if (name === 'ul' || name === 'ol') lists.push(name === 'ul' ? 0 : 1);
    if (name === 'br') append('\n');
    else if (lines.has(name)) newline();
    if (name === 'li') {
      const index = lists.length - 1;
      const num = lists[index];
      append('  '.repeat(Math.min(10, Math.max(0, index))) + (num ? num + '. ' : '• '));
      if (num) lists[index] = num + 1;
    }
    if (name === 'img') {
      const alt = (attrs.alt || '图片').slice(0, 160);
      const src = attrs.src || attrs['data-src'] || '';
      parts.push({ text: alt, start: sourceCodeLocation!.startOffset, end: sourceCodeLocation!.endOffset, image: true });
      blocks.push(register?.(src, alt) ?? { type: 'image', key: '', alt });
    }
    if (parts.length > 1200 || blocks.length > limits.blocks) truncated = true;
  });
  parser.on('text', ({ text, sourceCodeLocation }) => {
    if (concealed.length || truncated) return;
    const { startOffset: start, endOffset: end } = sourceCodeLocation!;
    const last = parts.at(-1);
    if (last && !last.image && last.end === start) {
      last.text += text;
      last.end = end;
    } else if (text.trim()) parts.push({ text, start, end });
    append(text.replaceAll('\u00a0', ' '));
    if (parts.length > 1200) truncated = true;
  });
  parser.on('endTag', ({ tagName: name }) => {
    if (hidden.has(name)) {
      const index = concealed.lastIndexOf(name);
      if (index >= 0) concealed.length = index;
    }
    if (concealed.length) return;
    if (name === 'ol' || name === 'ul') lists.pop();
    if (lines.has(name) && name !== 'br') newline();
    if (name === 'td' || name === 'th') append('\t');
  });
  parser.end(html);
  if (!truncated && !parts.some((p) => !p.image)) parts.push({ text: '', start: html.length, end: html.length });
  for (const b of blocks)
    if (b.type === 'text')
      b.value = b.value
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
  const description = blocks
    .map((b) => (b.type === 'text' ? b.value : '[' + b.alt + ']'))
    .join('\n')
    .trim();
  return {
    blocks: blocks.filter((b) => b.type !== 'text' || b.value),
    description,
    truncated,
    parts: parts.map(({ text, image }) => ({ text, image })),
    patch(values: string[]) {
      if (truncated || values.length !== parts.length) throw new TapdError('描述已变化或内容过长，请重新打开。');
      let out = '',
        offset = 0;
      for (const [i, part] of parts.entries()) {
        const next = values[i]!;
        if (part.text === next) continue;
        if (part.image || part.start < offset) throw new TapdError('不允许替换原有图片。');
        out += html.slice(offset, part.start) + escape(next);
        offset = part.end;
      }
      return out + html.slice(offset);
    },
  };
}
