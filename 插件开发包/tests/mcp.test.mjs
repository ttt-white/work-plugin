import assert from 'node:assert/strict';
import test from 'node:test';
import { activate } from '../examples/mcp/worker.mjs';
import { registerMCPTools } from '../src/sdk.ts';

test('MCP 示例只读查询、限制输出并支持排空和取消', async () => {
  const handlers = new Map();
  let status, drain;
  const work = {
    service: {
      status(fn) {
        status = fn;
        return { dispose() {} };
      },
      onDrain(fn) {
        drain = fn;
        return { dispose() {} };
      },
    },
    storage: { get: async () => '工位可用才能开工\n设备完成后检查工位' },
    panels: {
      handle(name, fn) {
        handlers.set(name, fn);
        return { dispose: () => handlers.delete(name) };
      },
    },
  };
  const clean = activate(work),
    call = handlers.get('work.mcp.notes.search');
  const ctx = { signal: new AbortController().signal };
  assert.equal((await call({ query: '工位' }, ctx)).matches.length, 2);
  assert.equal(status().active, 0);
  await assert.rejects(() => call({ query: ' ' }, ctx));
  await assert.rejects(() => call({ query: '工位', path: '/tmp/other' }, ctx));
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => call({ query: '工位' }, { signal: controller.signal }));
  drain();
  await assert.rejects(() => call({ query: '工位' }, ctx), /正在停止/);
  clean();
  assert.equal(handlers.size, 0);
});

test('公共 MCP 注册支持多工具、失败回收与幂等清理', () => {
  const names = new Set();
  const work = {
    service: {},
    panels: {
      handle(name) {
        names.add(name);
        return { dispose: () => names.delete(name) };
      },
    },
  };
  const handle = registerMCPTools(work, 'notes', { search() {}, read() {} });
  assert.deepEqual([...names], ['work.mcp.notes.search', 'work.mcp.notes.read']);
  handle.dispose();
  handle.dispose();
  assert.equal(names.size, 0);
  assert.throws(() => registerMCPTools({ ...work, service: undefined }, 'notes', { search() {} }));
  assert.throws(() => registerMCPTools(work, '../notes', { search() {} }));
  let disposed = false;
  assert.throws(() =>
    registerMCPTools(
      {
        service: {},
        panels: {
          handle(name) {
            if (name.endsWith('read')) throw Error('duplicate');
            return {
              dispose() {
                disposed = true;
              },
            };
          },
        },
      },
      'notes',
      { search() {}, read() {} },
    ),
  );
  assert(disposed);
});
