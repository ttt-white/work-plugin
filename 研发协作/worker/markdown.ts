import { createHash } from 'node:crypto';
import { parseFragment, defaultTreeAdapter as dom, type DefaultTreeAdapterTypes as Tree } from 'parse5';
import MarkdownIt from 'markdown-it';
import { edits } from '../shared/changes.ts';
import { parseDescription, hidden } from './description.ts';
import { TapdError } from './errors.ts';

type Node = Tree.ChildNode;
type Tag = Tree.Element;
const tag = dom.isElementNode;
const tick = String.fromCharCode(96);
const escaped = (text: string) =>
  text
    .replace(/([\\*_[\]~\x60])/g, '\\$1')
    .replace(/^(\s*)([-+#>])(?=\s)/gm, '$1\\$2')
    .replace(/^(\s*\d+)([.)])(?=\s)/gm, '$1\\$2');
const block = (text: string) => (text.trim() ? '\n\n' + text.trim() + '\n\n' : '');
const imageError = () => new TapdError('请保留每个原图标记及其顺序，不允许新增、删除或替换原有图片。');
const safeLink = (href: string) => {
  const u = URL.parse(href, 'https://www.tapd.cn');
  return !!u && /^https?:$/.test(u.protocol) && !u.username && !u.password && !/[\u0000-\u001f\\]/.test(href);
};
const sensitive = /(?:\/attachments\/tmp_download\/|[?&](?:token|signature|access_token|sign|x-amz-signature)=)/i;
const publicLabel = (v: string) => (sensitive.test(v) ? '原始链接' : v);
const mediaId = (v: string) => {
  const u = URL.parse(v, 'https://www.tapd.cn');
  return u ? u.origin + u.pathname : v;
};

// Only the Worker holds source attributes. The edit dialog receives stable
// ordinal references instead of image paths or signed links.
function convert(html: string) {
  const tree = parseFragment(html, { sourceCodeLocationInfo: true });
  const images: { html: string; src: string; alt: string }[] = [],
    links: string[] = [];
  const pieces = new Map<string, string | null>();
  let unsupported = false;
  function source(el: Tag) {
    const location = el.sourceCodeLocation;
    if (!location) throw new TapdError('描述格式有误，请在 TAPD 中编辑描述。');
    return html.slice(location.startOffset, location.endOffset);
  }
  function codeText(node: Node, depth: number): string {
    if (depth > 100) throw new TapdError('描述嵌套过深，请在 TAPD 中编辑描述。');
    if (dom.isTextNode(node)) return node.value;
    if (!tag(node) || hidden.has(node.tagName)) return '';
    return node.childNodes.map((child) => codeText(child, depth + 1)).join('');
  }
  // An editor often puts the whole document inside a layout div. Keep
  // independent blocks inside such wrappers eligible for verbatim reuse.
  function track(node: Node, depth: number) {
    const result = visit(node, depth);
    if (
      tag(node) &&
      result.trim() &&
      node.sourceCodeLocation &&
      /^(p|div|section|article|h[1-6]|ul|ol|table|blockquote|pre|hr|img)$/.test(node.tagName)
    ) {
      const key = result.trim().replace(/\n{3,}/g, '\n\n');
      // Don't guess which original to keep for visually identical siblings.
      pieces.set(key, pieces.has(key) ? null : source(node));
    }
    return result;
  }
  function children(el: Tag, depth: number) {
    const wrapped = /^(div|section|article)$/.test(el.tagName) && el.childNodes.filter(tag).length > 1;
    return el.childNodes.map((n) => (wrapped ? track(n, depth + 1) : visit(n, depth + 1))).join('');
  }
  function table(el: Tag, depth: number) {
    const rows = el.childNodes
      .filter(tag)
      .flatMap((n) => (n.tagName === 'tr' ? [n] : n.childNodes.filter(tag).filter((x) => x.tagName === 'tr')));
    const cells = rows.map((row) =>
      row.childNodes
        .filter(tag)
        .filter((c) => c.tagName === 'td' || c.tagName === 'th')
        .map((c) => {
          if (c.attrs.some(({ name, value }) => /^(colspan|rowspan)$/.test(name) && Number(value) > 1)) unsupported = true;
          return children(c, depth + 2)
            .trim()
            .replace(/\n+/g, '<br>')
            .replaceAll('|', '\\|');
        }),
    );
    const width = cells.reduce((max, row) => Math.max(max, row.length), 0);
    if (!width) return block(children(el, depth));
    if (width * cells.length > 12000) throw new TapdError('表格过大，请在 TAPD 中编辑描述。');
    const lines = cells.map((row) => '| ' + Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ') + ' |');
    lines.splice(1, 0, '| ' + '--- | '.repeat(width).trim());
    return block(lines.join('\n'));
  }
  function visit(node: Node, depth: number): string {
    if (depth > 100) throw new TapdError('描述嵌套过深，请在 TAPD 中编辑描述。');
    if (dom.isTextNode(node)) return escaped(publicLabel(node.value.replaceAll('\u00a0', ' ').replace(/\r\n?/g, '\n')));
    if (!tag(node) || hidden.has(node.tagName)) return '';
    const name = node.tagName;
    const a = Object.fromEntries(node.attrs.map(({ name, value }) => [name, value]));
    if (name === 'br') return '\n';
    if (name === 'hr') return block('---');
    if (name === 'img') {
      const alt = escaped(
        publicLabel(a.alt || '图片')
          .slice(0, 160)
          .replace(/[\r\n|]+/g, ' '),
      );
      const n = images.push({ html: source(node), src: a.src || a['data-src'] || '', alt });
      return '![' + alt + '](tapd-image-' + n + ')';
    }
    if (name === 'table') return table(node, depth);
    if (name === 'ul' || name === 'ol') {
      let i = Number(a.start) || 1;
      return block(
        node.childNodes
          .filter(tag)
          .filter((x) => x.tagName === 'li')
          .map((li) => {
            const marker = name === 'ol' ? i++ + '. ' : '- ';
            return (
              marker +
              children(li, depth + 1)
                .trim()
                .replace(/\n+/g, '\n' + ' '.repeat(marker.length))
            );
          })
          .join('\n'),
      );
    }
    if (name === 'pre' || name === 'code') {
      const text = publicLabel(codeText(node, depth));
      const fence = tick.repeat(
        Math.max(name === 'pre' ? 3 : 1, ...(text.match(/\x60+/g) ?? []).map((s) => s.length + 1)),
      );
      return name === 'pre' ? block(fence + '\n' + text + '\n' + fence) : fence + text + fence;
    }
    const content = children(node, depth);
    if (/^h[1-6]$/.test(name)) return block('#'.repeat(Number(name[1])) + ' ' + content.trim());
    if (name === 'p' || name === 'div' || name === 'section' || name === 'article') return block(content);
    if (name === 'blockquote')
      return block(
        content
          .trim()
          .replace(/\n{3,}/g, '\n\n')
          .split('\n')
          .map((s) => '> ' + s)
          .join('\n'),
      );
    if (name === 'a' && a.href && safeLink(a.href)) {
      const href =
        /^https?:\/\//i.test(a.href) && !/[?\s()<>#]/.test(a.href) && !sensitive.test(a.href)
          ? a.href
          : 'tapd-link-' + links.push(a.href);
      return '[' + (content.trim() || '链接') + '](' + href + ')';
    }
    const mark =
      name === 'strong' || name === 'b'
        ? '**'
        : name === 'em' || name === 'i'
          ? '*'
          : /^(s|strike|del)$/.test(name)
            ? '~~'
            : '';
    if (mark && content.trim()) return content.replace(/^(\s*)([\s\S]*?)(\s*)$/, '$1' + mark + '$2' + mark + '$3');
    return content;
  }
  const markdown = tree.childNodes
    .map((node) => track(node, 0))
    .join('')
    .trim()
    .replace(/\n{3,}/g, '\n\n');
  const mediaFingerprint = createHash('sha256')
    .update(JSON.stringify([images.map((i) => mediaId(i.src)), links]))
    .digest('hex');
  return { markdown, mediaFingerprint, images, links, pieces, unsupported };
}
type Source = ReturnType<typeof convert>;

// If the user only changed text, patch the original spans and verify the
// round-trip. This keeps TAPD-specific styles, IDs and table attributes intact.
function patchText(original: ReturnType<typeof parseDescription>, source: Source, next: string) {
  const changes = edits(source.markdown, next);
  if (
    !changes ||
    changes.some((change) => /[\r\n|]/.test(change.text + source.markdown.slice(change.start, change.end)))
  )
    return;
  // Even a single-line insertion can promote a paragraph to a heading, a
  // list or an emphasis span. Do not treat syntax changes as literal text.
  const md = new MarkdownIt({ html: false, breaks: true });
  function shape(text: string) {
    return md
      .parse(text, {})
      .map((t) => t.type + ':' + t.tag + ':' + (t.children?.map((c) => c.type).join(',') || ''))
      .join(';');
  }
  if (shape(source.markdown) !== shape(next)) return;
  const values = original.parts.map((p) => p.text);
  let position = 0,
    n = 0;
  for (const [index, part] of original.parts.entries()) {
    if (part.image) continue;
    const literal = part.text.trim();
    if (!literal) continue;
    const escapedText = escaped(literal.replaceAll('\u00a0', ' '));
    const start = source.markdown.indexOf(escapedText, position);
    if (start < 0) return;
    position = start + escapedText.length;
    // A character diff may align the final space inside the replacement
    // with the padding before a table separator. Shift that insertion back
    // inside the cell when doing so leaves the Markdown identical.
    const padding = source.markdown.slice(position).match(/^[ \t]+(?=\|)/)?.[0];
    if (padding) {
      const tail = changes.slice(n).find((e) => e.start === position + padding.length);
      if (tail && tail.end === tail.start && tail.text.endsWith(padding)) {
        tail.start = tail.end = position;
        tail.text = padding + tail.text.slice(0, -padding.length);
      }
    }
    const first = n;
    let end = start,
      text = '';
    for (; n < changes.length && changes[n]!.start <= position; n++) {
      const change = changes[n]!;
      if (change.start < start || change.end > position) return;
      text += source.markdown.slice(end, change.start) + change.text;
      end = change.end;
    }
    if (first !== n) {
      const offset = part.text.indexOf(literal);
      // Convert Markdown escapes in literal text back once. The final
      // round trip below rejects syntax changes or ambiguous replacements.
      const replacement = (text + source.markdown.slice(end, position)).replace(/\\([\\*_[\]~\x60+#>.)-])/g, '$1');
      values[index] = part.text.slice(0, offset) + replacement + part.text.slice(offset + literal.length);
    }
  }
  if (n !== changes.length) return;
  const candidate = original.patch(values);
  if (convert(candidate).markdown === next) return candidate;
}

function render(source: Source, next: string) {
  const md = new MarkdownIt({ html: false, breaks: true, linkify: false });
  const escape = md.utils.escapeHtml;
  const usedImages = new Set<number>();
  // A single inline line break is the only HTML syntax accepted in a cell.
  md.inline.ruler.before('text', 'tapd_break', (state, silent) => {
    if (!state.src.startsWith('<br>', state.pos)) return false;
    if (!silent) state.push('hardbreak', 'br', 0);
    state.pos += 4;
    return true;
  });
  md.renderer.rules.image = (tokens, i) => {
    const t = tokens[i]!,
      match = /^tapd-image-([1-9]\d*)$/.exec(String(t.attrGet('src') ?? ''));
    const original = match && source.images[Number(match[1]) - 1];
    if (!original || usedImages.has(Number(match?.[1])) || t.content !== original.alt || t.attrGet('title'))
      throw imageError();
    usedImages.add(Number(match?.[1]));
    return original.html;
  };
  md.renderer.rules.link_open = (tokens, i) => {
    const href = String(tokens[i]!.attrGet('href') ?? '');
    const ref = /^tapd-link-([1-9]\d*)$/.exec(href);
    const url = ref ? source.links[Number(ref[1]) - 1] : href;
    if (!url || !safeLink(url) || (!ref && (!/^https?:\/\//i.test(url) || sensitive.test(url))))
      throw new TapdError('请保留原链接标记，新增链接仅支持不含凭据的 HTTP 或 HTTPS 地址。');
    return '<a href="' + escape(url) + '">';
  };
  const lines = next.split('\n');
  const tokens = md.parse(next, {});
  // markdown-it normally discards cells beyond the header width. A TAPD
  // business table must be corrected explicitly instead of losing a value.
  for (const t of tokens)
    if (t.type === 'table_open' && t.map) {
      const rows = lines.slice(...t.map);
      const width = (row: string) => {
        const s = row
          .trim()
          .replace(/^\|/, '')
          .replace(/(?<!\\)\|$/, '');
        return (s.match(/(?<!\\)\|/g)?.length ?? 0) + 1;
      };
      if (rows.some((row) => width(row) !== width(rows[0]!)))
        throw new TapdError('Markdown 表格列数不一致，请补齐空单元格，文字中的竖线请使用反斜线转义。');
    }
  const pieces = new Map(source.pieces);
  let result = '';
  // Reuse whole unedited top-level blocks. Only changed blocks need a fresh
  // rendering. No raw HTML from the editor is interpreted by the renderer.
  for (let i = 0; i < tokens.length;) {
    const entry = tokens[i]!;
    let end = i + 1;
    if (entry.nesting === 1) {
      while (end < tokens.length && tokens[end]!.level !== 0) end++;
      if (tokens[end]?.nesting === -1) end++;
    }
    const key = entry.map
      ? lines
          .slice(...entry.map)
          .join('\n')
          .trim()
      : '';
    const original = pieces.get(key);
    if (original) {
      result += original;
      pieces.delete(key);
    } else {
      result += md.renderer.render(tokens.slice(i, end), md.options, {}).trimEnd();
    }
    i = end;
  }
  return result;
}

export function markdownDocument(input: unknown) {
  const html = typeof input === 'string' ? input : '';
  const original = parseDescription(html);
  if (original.truncated) throw new TapdError('描述过长，请在 TAPD 中编辑描述。');
  const source = convert(html);
  const { markdown, mediaFingerprint } = source;
  if (markdown.length > 80000) throw new TapdError('Markdown 过长，请在 TAPD 中编辑描述。');
  return {
    markdown,
    mediaFingerprint,
    patch(value: string) {
      const next = value.replace(/\r\n?/g, '\n');
      if (next === markdown) return { html, normalized: false };
      if (next.includes('\0') || next.length > 80000) throw new TapdError('描述格式有误或内容过长。');
      const patched = patchText(original, source, next);
      if (patched !== undefined) return { html: patched, normalized: false };
      if (source.unsupported)
        throw new TapdError('描述包含合并单元格。为保留表格布局，请只编辑文字或在 TAPD 修改结构。');
      const result = render(source, next);
      const after = convert(result);
      if (
        after.images.length !== source.images.length ||
        after.images.some((img, index) => img.html !== source.images[index]?.html)
      )
        throw imageError();
      return { html: result, normalized: true };
    },
  };
}
