import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { taskText } from '../ui/task.ts';
import { image, row } from './fixture.mts';

const root = resolve(import.meta.dirname, '..');
const pkg = resolve(process.env.TAPD_TEST_PACKAGE || join(root, existsSync(join(root, 'dist')) ? 'dist' : 'src'));
const { commands: [command] } = JSON.parse(readFileSync(join(pkg, 'work-plugin.json'), 'utf8'));
const helper = join(pkg, 'skills/tapd-story-doc/scripts/download-images.mjs');
const { downloadImages } = await import(pathToFileURL(helper));
const id = '1168905005000000791';
const reference = 'https://www.tapd.cn/tapd_fe/68905005/story/detail/' + id;
const png = Buffer.from(image, 'base64');
const attachment = {
  workspace_id: 68905005,
  value: '/tfl/captures/2026-12/tapd_68905005_example.png',
  download_url: 'https://file.tapd.cn/attachments/tmp_download/example?sign=unused-secret',
};
const picture = (n, override) => ({ n, path: attachment.value, attachment: { ...attachment, ...override } });
function workspace(t) {
  const dir = mkdtempSync(join(root, '.story-doc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('技能和下载工具独立随包交付，清单与两套界面均不内嵌其正文或实现', () => {
  const skill = readFileSync(join(pkg, 'skills/tapd-story-doc/SKILL.md'), 'utf8');
  assert.match(skill, /^---\r?\nname: tapd-story-doc\r?\n/);
  assert.match(skill, /scripts\/download-images\.mjs/);
  assert.match(skill, /交付后停下，等用户明确确认再编码/);
  assert.match(skill, /无法访问 TAPD MCP[\s\S]*不凭标题推断需求/);
  assert.match(skill, /ID\.slice\(-7\)[\s\S]*前导零/);
  for (const file of ['work-plugin.json', 'page.js', 'panel.js', 'worker.mjs']) {
    const text = readFileSync(join(pkg, file), 'utf8');
    assert.ok(!text.includes('本次只生成文档和对应图片') && !text.includes('scripts/download-images.mjs'), file);
    assert.ok(!text.includes('function downloadImages(') && !text.includes('tapd-fix'), file);
  }
});

test('在目标工作区直接运行随包下载工具，只从标准输入取临时链接', (t) => {
  const dir = workspace(t);
  writeFileSync(join(dir, 'mock.mjs'), "globalThis.fetch = async () => new Response(Buffer.from('" + image + "','base64'));");
  const run = (input) => spawnSync(process.execPath, ['--import', './mock.mjs', helper], { cwd: dir, input, encoding: 'utf8' });
  const result = run(JSON.stringify({ id, images: [picture(2), picture(4, { download_url: 'https://external.invalid/?sign=unused-secret' })] }));
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.stdout), [{ n: 2, file: 'images/img2.png' }, { n: 4, error: 'untrusted' }]);
  assert.doesNotMatch(result.stdout + result.stderr, /unused-secret|external.invalid/);
  const bad = run('{"unused-secret"');
  assert.equal(bad.status, 2);
  assert.doesNotMatch(bad.stderr, /unused-secret/);
  const out = join(dir, '.docs/0000791');
  assert.deepEqual(readdirSync(out), ['images']);
  assert.deepEqual(readFileSync(join(out, 'images/img2.png')), png);
});

test('通过项目技能目录链接启动随包工具时，仍会读取输入并返回图片结果', (t) => {
  const dir = workspace(t);
  const skill = join(dir, 'tapd-story-doc');
  symlinkSync(join(pkg, 'skills/tapd-story-doc'), skill, 'junction');
  const input = JSON.stringify({ id, images: [picture(1, { workspace_id: 99999999 })] });
  const result = spawnSync(process.execPath, [join(skill, 'scripts/download-images.mjs')], { cwd: dir, input, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), [{ n: 1, error: 'untrusted' }]);
});

test('一键修复仅生成三行，标题保留模块括号，旧式、精简版和详情链接指向同一工单', () => {
  assert.deepEqual(command, {
    id: 'tapd-story-doc', title: '一键修复', slash: 'tapd-story-doc', defaultEnabled: true, template: '{{input}}',
  });
  const item = {
    ...row('story', 1), id, title: '【订单】新增和编辑', link: reference,
    description: '私有描述', blocks: [{ type: 'image', alt: '草图', key: 'private-key' }],
  };
  const expected = '/tapd-story-doc\n【【订单】新增和编辑】\n' + reference;
  for (const link of [
    reference + '?token=private-data#secret',
    'https://www.tapd.cn/68905005/prong/stories/view/' + id,
    'https://www.tapd.cn/tapd_fe/t/index/68905005?workitemId=' + id + '&token=private-data',
  ]) {
    const input = taskText({ ...item, link });
    assert.equal(input, expected);
    assert.equal(command.template.replace('{{input}}', () => input), expected);
  }
  assert.equal(taskText({ ...item, kind: 'bug' }), expected.replace('/story/', '/bug/'));
  const custom = 'https://private.example/company/tapd_fe/t/index/68905005?workitemId=';
  const compact = taskText({ ...item, link: custom + id + '&token=private-data', title: '$& {{branch}}\n订单要求' });
  assert.equal(compact, '/tapd-story-doc\n【$& {{branch}} 订单要求】\n' + custom + id);
  for (const change of [{ link: reference + '/x'.repeat(65536) }, { link: 'file:///private' }, { id: '123' }, { workspace: '99999999' }])
    assert.throws(() => taskText({ ...item, ...change }), /工单链接无效/);
  const long = taskText({ ...item, title: '长'.repeat(1499) + '🙂', description: '🙂'.repeat(48000) });
  assert.ok(long.isWellFormed() && Buffer.byteLength(long) <= 65536);
});

test('图片限并发 8、超时 30 秒、失败只重试一次，按序号存档，重跑不删除或覆盖旧图', async (t) => {
  const dir = workspace(t);
  let active = 0, peak = 0, count = 0, bytes = png;
  const timeout = t.mock.method(AbortSignal, 'timeout');
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url.href, attachment.download_url);
    assert.equal(options.redirect, 'manual');
    assert.ok(options.signal instanceof AbortSignal);
    if (++count === 1) throw Error('transient');
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    return new Response(bytes);
  });
  const images = Array.from({ length: 17 }, (_, i) => picture(i + 3));
  const result = await downloadImages({ id, images }, dir);
  assert.equal(count, 18);
  assert.equal(peak, 8);
  assert.ok(timeout.mock.calls.every(({ arguments: args }) => args[0] === 30000));
  assert.deepEqual(result, images.map(({ n }) => ({ n, file: 'images/img' + n + '.png' })));
  assert.deepEqual(await downloadImages({ id, images: [picture(3)] }, dir), [result[0]]);
  bytes = Buffer.concat([png, Buffer.from('changed')]);
  const [changed] = await downloadImages({ id, images: [picture(3)] }, dir);
  assert.match(changed.file, /^images\/img3-[a-f0-9]+\.png$/);
  const out = join(dir, '.docs/0000791');
  assert.deepEqual(readFileSync(join(out, changed.file)), bytes);
  assert.deepEqual(readFileSync(join(out, 'images/img3.png')), png);
});

test('拒绝跨项目、外链、路径穿越、重定向、已过期地址、伪图片与过大响应，不留无效文件', async (t) => {
  const dir = workspace(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('unused'));
  const data = [
    { workspace_id: 99999999 }, { value: '/tfl/pictures/tapd_99999999_a.png' },
    { value: 'https://other.invalid/tfl/captures/image.png' }, { value: '/tfl/captures/../../abc' },
    { download_url: 'http://file.tapd.cn/attachments/tmp_download/other' },
    { download_url: 'https://file.tapd.cn.invalid/attachments/tmp_download/other' },
    { download_url: 'https://name@file.tapd.cn/attachments/tmp_download/other' },
  ];
  const result = await downloadImages({ id, images: data.map((v, i) => picture(i + 1, v)) }, dir);
  assert.ok(result.every(r => r.error === 'untrusted'));
  assert.equal(fetch.mock.callCount(), 0);
  for (const [response, reason] of [
    [new Response(null, { status: 302 }), 'http-302'], [new Response(null, { status: 403 }), 'refresh'],
    [new Response('<html>expired</html>'), 'invalid-image'], [new Response(png, { headers: { 'content-length': '99999999' } }), 'too-large'],
    [new Response(new Uint8Array(12 * 1024 * 1024 + 1)), 'too-large'],
  ]) {
    fetch.mock.mockImplementation(async () => response);
    assert.deepEqual(await downloadImages({ id, images: [picture(1)] }, dir), [{ n: 1, error: reason }]);
  }
  assert.equal(fetch.mock.callCount(), 5);
  assert.deepEqual(readdirSync(join(dir, '.docs/0000791/images')), []);
});

test('逐一核对请求路径与回包，服务短暂失败后重试，按图片头选择扩展名', async (t) => {
  const dir = workspace(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 503 }));
  const run = async (item) => (await downloadImages({ id, images: [item] }, dir))[0];
  const wrong = picture(1, { value: '/tfl/captures/2026-12/tapd_68905005_different.png' });
  assert.deepEqual(await run(wrong), { n: 1, error: 'untrusted' });
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(await run(picture(1)), { n: 1, error: 'http-503' });
  assert.equal(fetch.mock.callCount(), 2);
  for (const [n, ext, hex] of [[1, 'jpg', 'ffd8ffe0'], [2, 'gif', '474946383961'], [3, 'webp', '524946460000000057454250']]) {
    const bytes = Buffer.from(hex, 'hex');
    fetch.mock.mockImplementation(async () => new Response(bytes));
    const item = picture(n, { value: undefined });
    const file = 'images/img' + n + '.' + ext;
    assert.deepEqual(await run(item), { n, file });
    assert.deepEqual(readFileSync(join(dir, '.docs/0000791', file)), bytes);
  }
});

test('只允许 19 位字符串 ID 和唯一正整数序号，拒绝通过目录链接写到工作区之外', async (t) => {
  const dir = workspace(t);
  const other = workspace(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(png));
  for (const input of [
    { id: Number(id), images: [picture(1)] }, { id: '../oops', images: [] },
    { id, images: [picture('../test')] }, { id, images: [picture(1), picture(1)] }, { id, images: [picture(0)] },
  ]) await assert.rejects(downloadImages(input, dir));
  assert.deepEqual(readdirSync(dir), []);
  symlinkSync(other, join(dir, '.docs'), 'junction');
  await assert.rejects(downloadImages({ id, images: [picture(1)] }, dir));
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(readdirSync(other), []);
});
