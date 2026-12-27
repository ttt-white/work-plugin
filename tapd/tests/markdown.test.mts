import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownDocument } from '../worker/markdown.ts';

const img =
  '<img style="width: 88%" src="/tfl/pictures/2026-12/tapd_68905005_demo.png?signature=hidden" alt="截图_1.png">';
const table =
  '<table class="original"><tbody><tr><th>场景</th><th>角色</th><th>操作</th><th>结果</th></tr>' +
  Array.from(
    { length: 8 },
    (_, i) => '<tr><td>场景 ' + i + '</td><td>开发</td><td><strong>点击</strong></td><td>反馈 ' + i + '</td></tr>',
  ).join('') +
  '</tbody></table>';
const html =
  '<h3>场景与目标</h3><blockquote><p>第一段 &amp; 说明</p></blockquote><p>' +
  img +
  '</p><h3>验收条件</h3>' +
  table +
  '<p>补充内容</p>';

test('one Markdown document preserves heading, block quote, 9 x 4 table and original image without exposing attributes', () => {
  const d = markdownDocument(html);
  assert.match(d.markdown, /^### 场景与目标\n\n> 第一段 & 说明[\s\S]*tapd-image-1[\s\S]*### 验收条件/);
  assert.equal(d.markdown.split('\n').filter((line) => line.startsWith('| ')).length, 10);
  assert.match(d.markdown, /\| 场景 0 \| 开发 \| \*\*点击\*\* \| 反馈 0 \|/);
  assert.doesNotMatch(d.markdown, /signature|hidden|\/tfl|style=|<table/);
  assert.deepEqual(d.patch(d.markdown), { html, normalized: false });
  const next = d.markdown.replace('反馈 6', '确认 & <说明>').replace('第一段', '新的段落');
  assert.deepEqual(d.patch(next), {
    html: html.replace('反馈 6', '确认 &amp; &lt;说明&gt;').replace('第一段', '新的段落'),
    normalized: false,
  });
});
test('add headings, lists, code, links and table rows while retaining untouched markup and escaped user HTML', () => {
  const d = markdownDocument(html);
  const next =
    d.markdown + '\n\n## 新章节\n\n- 项目 A\n- 项目 B\n\n[资料](https://example.test/docs)\n\n<script>never()</script>';
  const rendered = d.patch(next);
  assert.ok(rendered.normalized && rendered.html.includes(table) && rendered.html.includes(img));
  assert.match(rendered.html, /<h2>新章节<\/h2>[\s\S]*<ul>[\s\S]*<li>项目 B<\/li>/);
  assert.match(rendered.html, /<a href="https:\/\/example.test\/docs">资料<\/a>/);
  assert.doesNotMatch(rendered.html, /<script>/);
  const row = d.patch(d.markdown.replace('| 反馈 7 |', '| 反馈 7 |\n| 更新 | 开发 | 再试 | 完成 |'));
  assert.match(row.html, /<td>更新<\/td>/);
  assert.ok(row.html.includes(img));
  assert.equal(d.patch('## ' + d.markdown).html.includes(img), true);
  assert.throws(() => d.patch(d.markdown.replace('| 反馈 7 |', '| 反馈 7 | 多余列 |')), /列数/);
  assert.match(markdownDocument('<p>A</p>').patch('## A').html, /<h2>A<\/h2>/);
  assert.match(markdownDocument('<p>A</p>').patch('A\n\n| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |').html, /<table>/);
  assert.match(markdownDocument('').patch('第一段\n\n第二段').html, /<p>第一段<\/p><p>第二段<\/p>/);
  assert.equal(markdownDocument('<p>可以清空</p>').patch('').html, '');
});
test('image markers cannot be discarded, replaced, duplicated or reordered, including invalid external URLs', () => {
  const d = markdownDocument('<p>说明</p>' + img + '<p>下一张</p><img src="/tfl/pictures/b.png">');
  for (const next of [
    '',
    d.markdown.replace('tapd-image-1', 'tapd-image-3'),
    d.markdown.replace('tapd-image-1', 'https://invalid.test/a.png'),
    d.markdown.replace('tapd-image-1', 'tapd-image-2'),
    d.markdown.replace('截图', '新图'),
    d.markdown + '\n\n![图片](tapd-image-2)',
    d.markdown.replace('image-1', 'image-0').replace('image-2', 'image-1').replace('image-0', 'image-2'),
  ]) {
    assert.throws(() => d.patch(next), /原图/);
  }
  const empty = markdownDocument('<p>已有文字</p>');
  assert.throws(() => empty.patch('![external](https://invalid.test/a.png)'), /原图/);
  assert.throws(() => empty.patch('[外部](https://invalid.test/a?token=secret)'), /原链接/);
  assert.doesNotMatch(empty.patch('[不安全](javascript:alert(1))').html, /<a /);
  assert.throws(() => markdownDocument('一'.repeat(48001)), /过长/);
});
test('Markdown table line breaks, escaped pipes, ordered list and sensitive link references survive editing', () => {
  const href = 'https://file.tapd.cn/attachments/tmp_download/x?signature=demo';
  const example =
    '<ol start="3"><li>甲</li><li>乙</li></ol><table><tr><th>甲</th><th>乙</th></tr><tr><td>行一<br>行二</td><td>A|B</td></tr></table><p>详情见<a href="' +
    href +
    '">文档</a>。</p>';
  const d = markdownDocument(example);
  assert.match(d.markdown, /3\. 甲\n4\. 乙/);
  assert.ok(d.markdown.includes('| 行一<br>行二 | A\\|B |'));
  assert.ok(d.markdown.includes('[文档](tapd-link-1)'));
  assert.doesNotMatch(d.markdown, /signature|file.tapd/);
  const next = d.patch(d.markdown.replace('A\\|B |', 'A\\|B |\n| 新增 | C |').replace('详情见', '**详情**见'));
  assert.ok(next.html.includes(href));
  assert.match(next.html, /<td>A\|B<\/td>/);
  assert.match(next.html, /行一<br>\s*行二/);
  const merged = markdownDocument('<table><tr><td colspan="2">甲</td></tr></table>');
  assert.ok(merged.patch(merged.markdown.replace('甲', '乙')).html.includes('colspan="2"'));
  assert.throws(() => merged.patch(merged.markdown + '\n\n## 新增'), /合并单元格/);
});
test('text changes preserve styles around escaped identifiers and unedited blocks inside a layout wrapper', () => {
  const wrapped = '<div><p style="font-size: 16px">字段&nbsp;order_id 前缀</p>' + table + '<p>' + img + '</p></div>';
  const document = markdownDocument(wrapped);
  const text = document.patch(document.markdown.replace('前缀', '后缀'));
  assert.equal(text.normalized, false);
  assert.match(text.html, /style="font-size: 16px">字段 order_id 后缀/);
  const structure = document.patch(document.markdown.replace('字段', '**字段**'));
  assert.ok(structure.normalized && structure.html.includes(table) && structure.html.includes(img));
  assert.match(structure.html, /<strong>字段<\/strong>/);
  const inline = markdownDocument('<p>图示 ' + img + ' 后记</p>');
  assert.ok(inline.patch(inline.markdown.replace('图示', '**图示**')).html.includes(img));
});
