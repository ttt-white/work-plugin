import { parseDocument } from 'htmlparser2';
import MarkdownIt from 'markdown-it';
import { previewTags, type Block, type DescriptionPreview, type PreviewNode } from '../shared/protocol.ts';
import { hidden } from './description.ts';

type Node = ReturnType<typeof parseDocument>['children'][number];
type Tag = (typeof previewTags)[number];
const supported = new Set<string>(previewTags);
const alias = new Map<string, Tag>([
  ['b', 'strong'],
  ['i', 'em'],
  ['del', 's'],
  ['strike', 's'],
  ['section', 'div'],
  ['article', 'div'],
]);
const limited = (v: string | undefined, max: number) =>
  v && /^\d+$/.test(v) ? Math.min(max, Number(v)) || undefined : undefined;
const safeText = (v: string) =>
  v.replace(
    /(?:https?:\/\/|\/)[^\s<>]*(?:\/attachments\/tmp_download\/|[?&](?:token|signature|access_token|sign|x-amz-signature)=)[^\s<>]*/gi,
    '（链接已隐藏）',
  );

// Only text, safe layout elements, and opaque image handles cross the bridge.
// Neither HTML attributes nor URLs from the issue are forwarded to React.
export function descriptionPreview(input: unknown, image: (src: string, alt: string) => Block): DescriptionPreview {
  const raw = typeof input === 'string' ? input : '';
  let html = raw.slice(0, 1024 * 1024);
  let truncated = html.length < raw.length;
  if (
    html.length < 80000 &&
    !/<[a-z][^>]*>/i.test(html) &&
    /^(?:#{1,6} |[-*] |\d+\. |\|.*\||!\[|> |\x60{3})/m.test(html)
  ) {
    html = new MarkdownIt({ html: false, breaks: true, linkify: false }).render(html);
  }
  let remaining = 48000,
    count = 0,
    images = 0,
    hasContent = false;
  function collect(nodes: Node[], depth: number): PreviewNode[] {
    const result: PreviewNode[] = [];
    for (const node of nodes) {
      if (++count > 5500 || remaining <= 0 || depth > 48) {
        truncated = true;
        break;
      }
      if (node.type === 'text') {
        const text = safeText(node.data.replaceAll('\u00a0', ' '));
        if (!text.trim() && /[\r\n]/.test(text)) continue;
        if (text.length > remaining) truncated = true;
        const visible = text.slice(0, remaining);
        if (visible.trim()) hasContent = true;
        result.push(visible);
        remaining -= text.length;
        continue;
      }
      if (!('attribs' in node) || hidden.has(node.name)) continue;
      const { name, attribs } = node;
      if (name === 'img') {
        if (++images > 200) {
          truncated = true;
          continue;
        }
        const photo = image(attribs.src || attribs['data-src'] || '', safeText(attribs.alt || '图片').slice(0, 160));
        if (photo.type === 'image') {
          hasContent = true;
          result.push(photo);
        }
        continue;
      }
      const children = collect(node.children, depth + 1);
      const tag = alias.get(name) ?? name;
      if (!supported.has(tag)) {
        result.push(...children);
        continue;
      }
      if (tag === 'table' && children.some((c) => typeof c !== 'string' && c.type === 'element' && c.tag === 'tr')) {
        // htmlparser2 does not insert implicit table sections.
        let body: PreviewNode[] | undefined;
        const rows = children.splice(0);
        for (const row of rows) {
          if (typeof row === 'string' && !row.trim()) continue;
          if (typeof row !== 'string' && row.type === 'element' && row.tag === 'tr') {
            if (!body) children.push({ type: 'element', tag: 'tbody', children: (body = []) });
            body.push(row);
          } else {
            body = undefined;
            children.push(row);
          }
        }
      }
      result.push({
        type: 'element',
        tag: tag as Tag,
        children,
        ...((tag === 'td' || tag === 'th') && {
          rowSpan: limited(attribs.rowspan, 500),
          colSpan: limited(attribs.colspan, 100),
        }),
        ...(tag === 'ol' && { start: limited(attribs.start, 100000) }),
      });
    }
    return result;
  }
  const nodes = collect(parseDocument(html).children, 0);
  return { nodes: hasContent ? nodes : [], truncated };
}
