import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Config } from '../worker/config.ts';
import { currentUser } from '../worker/current-user.ts';

const config: Config = {
  source: 'environment', web: 'https://www.tapd.cn', transport: 'stdio',
  command: 'mcp-server-tapd', args: [],
  env: { TAPD_ACCESS_TOKEN: 'synthetic-token', TAPD_API_BASE_URL: 'https://api.tapd.cn', CURRENT_USER_NICK: '过期昵称' },
};

test('个人 token 获取当前昵称，忽略配置中的旧昵称，切换 token 后重新获取身份', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.tapd.cn/users/info');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal);
    const token = new Headers(init.headers).get('Authorization');
    assert.ok(['Bearer synthetic-token', 'Bearer another-token'].includes(token!));
    return Response.json({ status: 1, data: { nick: token === 'Bearer synthetic-token' ? ' 用户甲 ' : '用户乙' } });
  });
  assert.equal(await currentUser(config, t.signal), '用户甲');
  assert.equal(await currentUser({ ...config, env: { ...config.env, TAPD_ACCESS_TOKEN: 'another-token' } }, t.signal), '用户乙');
});

test('身份查询失败、空昵称、错误响应或重定向均不回退到固定人员', async (t) => {
  const replies = [
    () => Response.json({ status: 0, data: { nick: '错误身份' } }),
    () => Response.json({ status: 1, data: { name: '真实姓名不是昵称' } }),
    () => Response.json({ status: 1, data: { nick: ' ' } }),
    () => Response.json({ status: 1, data: { nick: 'x'.repeat(257) } }),
    () => new Response('secret', { status: 401 }),
    () => new Response('secret', { status: 302 }),
    () => new Response('invalid-json'),
    () => { throw Error('network synthetic-token'); },
  ];
  for (const reply of replies) {
    const stub = t.mock.method(globalThis, 'fetch', async () => reply());
    assert.equal(await currentUser(config, t.signal), '');
    stub.mock.restore();
  }
});

test('公司账号使用显式昵称，HTTP 网关认证不会发送到 TAPD，取消时终止连接', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => { throw Error('must not fetch'); });
  assert.equal(await currentUser({ ...config, env: { CURRENT_USER_NICK: ' 公司成员 ' } }, t.signal), '公司成员');
  assert.equal(await currentUser({ ...config, env: {} }, t.signal), '');
  assert.equal(await currentUser({ source: 'codex', web: config.web, transport: 'Streamable HTTP', url: new URL('https://example.test/mcp'), headers: { Authorization: 'Bearer gateway-only' } }, t.signal), '');
  await assert.rejects(currentUser(config, AbortSignal.abort()));
});
