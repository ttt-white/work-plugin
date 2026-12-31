import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parseDescription } from '../worker/description.ts';
import { TapdError } from '../worker/errors.ts';
import { markdownDocument } from '../worker/markdown.ts';
import { descriptionPreview } from '../worker/preview.ts';

const image = () => ({ type: 'image' as const, key: 'test-image', alt: '图片' });

test('HTML parsing dependencies exclude htmlparser2 and domutils', () => {
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const lock = readFileSync(new URL('../pnpm-lock.yaml', import.meta.url), 'utf8');
  assert.ok(manifest.dependencies.parse5 && manifest.dependencies['parse5-sax-parser']);
  for (const name of ['htmlparser2', 'domutils']) {
    assert.equal(Object.hasOwn(manifest.dependencies, name), false);
    assert.doesNotMatch(lock, new RegExp('\\b' + name + '(?:@|:)'));
  }
});

test('source spans retain Unicode, entities, image markup and unedited line endings', () => {
  const html =
    '<!--保留--><p data-label="😀">前🙂 &amp; &#x4E2D;</p>' +
    '<img data-src="/original.png?signature=hidden" alt="图&amp;🙂"><p>尾\r\n段</p>';
  const document = parseDescription(html);
  assert.deepEqual(document.parts.map((part) => part.text), ['前🙂 & 中', '图&🙂', '尾\n段']);
  const values = document.parts.map((part) => part.text);
  assert.equal(document.patch(values), html);
  values[0] = '更新 & <🙂>';
  assert.equal(document.patch(values), html.replace('前🙂 &amp; &#x4E2D;', '更新 &amp; &lt;🙂&gt;'));

  const pre = parseDescription('<pre>\r\n甲 &amp;乙</pre>');
  assert.equal(pre.patch(pre.parts.map((part) => part.text.replace('甲', '新'))), '<pre>\r\n新 &amp;乙</pre>');
});

test('hidden content stays hidden across mismatched closing tags and self-closing foreign elements', () => {
  const html =
    '<svg/><math/><template><div>secret-template</title></div></template>' +
    '<script>secret-script</style>secret-tail</script>' +
    '<svg><title>secret-svg</title></svg><p>可见</p>';
  assert.equal(parseDescription(html).description, '可见');
  assert.equal(markdownDocument(html).markdown, '可见');
  const preview = JSON.stringify(descriptionPreview(html, image));
  assert.match(preview, /可见/);
  assert.doesNotMatch(preview, /secret/);
});

test('unfinished text and entities are available synchronously at the end of input', () => {
  for (const [html, text] of [['<p>末尾 &amp;', '末尾 &'], ['尾部&', '尾部&']]) {
    const document = parseDescription(html);
    assert.equal(document.description, text);
    assert.equal(document.patch(document.parts.map((part) => part.text)), html);
  }
});

test('deep document, code and feed inputs fail within application limits without overflowing the stack', () => {
  for (const [open, close] of [['<div>', '</div>'], ['<span>', '</span>'], ['<item>', '</item>']]) {
    const nested = open!.repeat(20000) + '内容' + close!.repeat(20000);
    const html = open === '<span>' ? '<pre>' + nested + '</pre>' : nested;
    assert.equal(parseDescription(html).description, '内容');
    assert.throws(() => markdownDocument(html), (error) => error instanceof TapdError && /嵌套过深/.test(error.message));
    assert.equal(descriptionPreview(html, image).truncated, true);
  }
});

test('wide documents remain bounded by text and preview node limits', () => {
  const html = '<p>内容</p>'.repeat(6000);
  assert.equal(parseDescription(html).truncated, true);
  assert.throws(() => markdownDocument(html), (error) => error instanceof TapdError && /过长/.test(error.message));
  assert.equal(descriptionPreview(html, image).truncated, true);
});
