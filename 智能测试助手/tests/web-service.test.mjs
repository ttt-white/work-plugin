import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebService } from '../src/native/web-service.mjs';
const context = (instance = 'a', view = 'page') => ({ panel:{ id:'trial',windowId:1,instance,view },signal:new AbortController().signal });
function mock() {
  const service = new WebService('/unused');
  const calls = [];
  service.raw = async (packet) => {
    calls.push(structuredClone(packet));
    if (packet.Method === 'testing.assets.save' && !packet.Approved) return { approval:{ title:'保存',detail:packet.Params.case.name } };
    if (packet.Method === 'testing.models.select' && !packet.Approved) return { approval:{ title:'模型',form:'model' } };
    return true;
  };
  return { service,calls };
}
test('网页桥接从宿主项目派生 Scope，隔离页面和侧栏，拒绝未声明方法', async () => {
  const { service,calls } = mock();
  await service.request('assets.list',{ Scope:'forged',Approved:true },'project-a',context());
  const a = calls.at(-1);
  await service.request('assets.list',{},'project-b',context());
  const b = calls.at(-1);
  assert.match(a.Scope,/^[a-f0-9]{64}$/);
  assert.notEqual(a.Scope,b.Scope);
  assert.notEqual(a.Frame,b.Frame);
  assert.equal(a.Approved,undefined);
  assert.ok(calls.some((p) => p.Method === 'internal.detach' && p.Scope === a.Scope));
  await assert.rejects(service.request('assets.save',{},'project-a',context('sidebar','panel')),/整页/);
  await assert.rejects(service.request('internal.tick',{},'project-a',context()),/未知/);
  await service.request('reports.list',{},'project-b',context('sidebar','panel'));
  assert.equal(calls.at(-1).Method,'testing.reports.list');
  assert.notEqual(calls.at(-2).Method,'internal.tick');
});
test('一次性确认绑定原始参数、项目和实例，拒绝另一页面或过期确认', async () => {
  const { service,calls } = mock();
  const input = { case:{ name:'original' } };
  const pending = service.request('assets.save',input,'project',context());
  input.case.name = 'changed';
  const { review } = await pending;
  await assert.rejects(service.request('review.confirm',{ ticket:review.ticket },'project',context('other')),/过期/);
  const next = await service.request('assets.save',{ case:{ name:'original' } },'project',context());
  await service.request('review.confirm',{ ticket:next.review.ticket,case:{ name:'injected' } },'project',context());
  assert.deepEqual(calls.at(-1).Params,{ case:{ name:'original' } });
  assert.equal(calls.at(-1).Approved,true);
  await assert.rejects(service.request('review.confirm',{ ticket:next.review.ticket },'project',context()),/过期/);
  const stale = await service.request('assets.save',{ case:{} },'project',context());
  service.reviews.get(stale.review.ticket).expires = 0;
  await assert.rejects(service.request('review.confirm',{ ticket:stale.review.ticket },'project',context()),/过期/);
});
test('隐藏或切项目后的迟到确认失效，表单字段不进入普通参数', async () => {
  const { service,calls } = mock();
  const { review } = await service.request('models.select',{ id:'' },'project',context());
  await assert.rejects(service.request('review.confirm',{ ticket:review.ticket,fields:{} },'project',context()),/配置/);
  const next = await service.request('models.select',{ id:'' },'project',context());
  const fields = { baseURL:'https://example.invalid',name:'model',key:'fixture-key',family:'',protocol:'openai-chat' };
  await service.request('review.confirm',{ ticket:next.review.ticket,fields },'project',context());
  assert.equal(calls.at(-1).Private,JSON.stringify(fields));
  assert.deepEqual(calls.at(-1).Params,{ id:'' });
  const last = await service.request('assets.save',{ case:{} },'project',context());
  await service.request('detach',{},'project',context());
  await assert.rejects(service.request('review.confirm',{ ticket:last.review.ticket },'project',context()),/过期/);
});
test('仅授权整页的历史轮询检查定时任务', async () => {
  const { service,calls } = mock();
  await service.request('reports.list',{},'project',context());
  assert.deepEqual(calls.map((p) => p.Method),['internal.tick','testing.reports.list']);
});
test('管道取消、畸形输出、退出恢复和 drain 均结束在途请求', { timeout:15000 }, async (t) => {
  if (process.platform === 'win32') return t.skip('shebang fixture, real Windows runner is cross-compiled separately');
  const dir = mkdtempSync(join(tmpdir(),'web-pipe-'));
  t.after(() => rmSync(dir,{ recursive:true,force:true }));
  const binary = join(dir,'runner.mjs');
  writeFileSync(binary,'#!/usr/bin/env node\n' + [
    "import { createInterface } from 'node:readline';",
    "createInterface({input:process.stdin}).on('line',(line) => { const p=JSON.parse(line);",
    "if (p.Method==='bad') { process.stdout.write('null\\n'); return; }",
    "if (p.Method==='slow') return;",
    "process.stdout.write(JSON.stringify({Seq:p.Seq,Error:'',Data:{active:0,requestId:p.Params?.requestId}})+'\\n'); });",
  ].join('\n'),{ mode:0o700 });
  const service = new WebService(dir,{ binary });
  t.after(() => service.stop());
  assert.equal((await service.raw({ Method:'hello' })).active,0);
  const controller = new AbortController();
  const slow = service.raw({ Method:'slow' },controller.signal);
  controller.abort(Error('cancel fixture'));
  await assert.rejects(slow,/cancel fixture/);
  assert.equal(service.pending.size,0);
  const video = await service.raw({ Method:'testing.video.read',Params:{} });
  assert.ok(video.requestId.length > 12);
  await assert.rejects(service.raw({ Method:'bad' }),/执行器已停止/);
  assert.equal((await service.raw({ Method:'hello' })).active,0);
  const pending = service.raw({ Method:'slow' });
  const rejection = assert.rejects(pending,/执行器已停止/);
  await service.stop();
  await rejection;
  assert.equal(service.pending.size,0);
  await assert.rejects(service.raw({ Method:'hello' }),/正在停止/);
});
