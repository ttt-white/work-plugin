import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import type { WorkerAPI } from '../src/sdk.ts';
import { activate as sourceActivate } from '../worker/index.ts';
import type { Requests } from '../shared/protocol.ts';

const { activate: packagedActivate } = await import(
  pathToFileURL(join(resolve(process.env.TAPD_TEST_PACKAGE || 'dist'), 'worker.mjs')).href
);
for (const [runtime, activate] of [['source', sourceActivate], ['packaged', packagedActivate]] as const) test(
  runtime + ' · Streamable HTTP · initialize, read-only calls, project validation and session replacement',
  { timeout: 15000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'tapd-test-'));
    const old = process.env.CODEX_HOME;
    process.env.CODEX_HOME = home;
    t.after(async () => {
      if (old === undefined) delete process.env.CODEX_HOME;
      else process.env.CODEX_HOME = old;
      await rm(home, { recursive: true, force: true });
    });
    const calls: string[] = [];
    const toolNames = [
      'get_workspace_info',
      'get_iterations',
      'get_stories_or_tasks',
      'get_bug',
      'get_workflows_status_map',
    ];
    const server = createServer(async (req, res) => {
      if (req.method !== 'POST') {
        res.writeHead(405).end();
        return;
      }
      if (req.headers.authorization !== 'Bearer placeholder-only') {
        res.writeHead(403).end();
        return;
      }
      const mcp = new McpServer({ name: 'tapd-test', version: '1.0.0' });
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      for (const name of toolNames) {
        mcp.registerTool(
          name,
          {
            inputSchema: { workspace_id: z.number().optional(), options: z.record(z.string(), z.unknown()).optional() },
          },
          async (args) => {
            assert.equal(args.workspace_id, 68905005);
            calls.push(name);
            if (name === 'create_comments') {
              assert.deepEqual(args.options, {
                entry_type: 'bug',
                entry_id: '1168905005001012481',
                description: '<p>测试</p>',
              });
              const result = {
                status: 1,
                data: {
                  Comment: { ...args.options, id: '1168905005000011111', workspace_id: 68905005, author: '测试用户' },
                },
              };
              return { content: [{ type: 'text', text: JSON.stringify(result) }] };
            }
            const payload =
              name === 'get_workspace_info'
                ? { status: 1, data: { Workspace: { id: '68905005', name: 'CPS项目汇总' } } }
                : name === 'get_iterations'
                  ? {
                      data: [
                        {
                          Iteration: {
                            id: '1168905005000000111',
                            name: '本月',
                            startdate: '2000-01-01',
                            enddate: '2100-12-31',
                          },
                        },
                      ],
                    }
                  : name === 'get_workflows_status_map'
                    ? { status: 1, data: { new: '待审核' } }
                    : {
                        data: [
                          name === 'get_bug'
                            ? {
                                Bug: {
                                  id: '1168905005001012481',
                                  title: '缺陷',
                                  status: 'new',
                                  iteration_id: '1168905005000000111',
                                },
                              }
                            : {
                                Story: {
                                  id: '1168905005001012481',
                                  name: '需求',
                                  description: args.options?.id ? '<b>验收</b>' : undefined,
                                },
                              },
                        ],
                        count: 1,
                      };
            return { content: [{ type: 'text', text: JSON.stringify(payload) }] };
          },
        );
      }
      res.on('close', () => void mcp.close());
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const configure = async () =>
      writeFile(
        join(home, 'config.toml'),
        [
          '[mcp_servers.tapd]',
          `url="http://127.0.0.1:${address.port}/mcp"`,
          '[mcp_servers.tapd.http_headers]',
          'Authorization="Bearer placeholder-only"',
        ].join('\n'),
      );
    await mkdir(home, { recursive: true });
    await configure();
    const handlers = new Map<string, (input: unknown, context: { signal: AbortSignal }) => Promise<unknown>>();
    const handle: WorkerAPI['panels']['handle'] = (name, fn) => {
      handlers.set(name, async (input, { signal }) => fn(input, { signal, panel: { id: 'tapd', surface: 'panels' } }));
      return { dispose: () => handlers.delete(name) };
    };
    const close = activate({ api: { protocol: 0, major: 0, minor: 1, patch: 0 }, panels: { handle } } as WorkerAPI);
    t.after(close);
    const run = <K extends keyof Requests>(name: K, input: Requests[K][0]) =>
      handlers.get(name)!(input, { signal: t.signal }) as Promise<Requests[K][1]>;
    // Both SDK entry points can mount during the same Work navigation.
    const [connected, concurrent] = await Promise.all([
      run('tapd.connect', { source: 'codex', reuse: true }),
      run('tapd.connect', { source: 'codex', reuse: true }),
    ]);
    assert.equal(concurrent.session, connected.session);
    assert.equal(connected.transport, 'Streamable HTTP');
    assert.deepEqual(connected.projects, [{ id: '68905005', name: 'CPS项目汇总' }]);
    assert.deepEqual(connected.writes, { story: false, bug: false });
    assert.equal(connected.timesheets, false);
    assert.match(connected.relatedDisabledReason, /未能识别当前用户/);
    const moved = await run('tapd.connect', { source: 'codex', reuse: true });
    assert.equal(moved.session, connected.session);
    assert.deepEqual(calls, ['get_workspace_info']);
    assert.ok(!JSON.stringify(connected).includes('placeholder-only'));
    const scope = { session: connected.session, workspace: '68905005' };
    const query = {
      ...scope,
      page: 1,
      related: false,
      iteration: 'all',
      query: '',
      statuses: ['new'],
      kind: 'bug' as const,
    };
    const page = await run('tapd.list', query);
    assert.equal(page.items[0]?.status, '待审核');
    const result = await run('tapd.detail', { ...scope, kind: 'story', id: '1168905005001012481' });
    assert.equal(result.description, '验收');
    assert.deepEqual(calls, [
      'get_workspace_info',
      'get_iterations',
      'get_workflows_status_map',
      'get_workflows_status_map',
      'get_bug',
      'get_stories_or_tasks',
    ]);
    await assert.rejects(run('tapd.list', { ...query, workspace: '87654321' }), /参数/);
    await assert.rejects(run('tapd.list', { ...query, page: 0 }), /参数/);
    const group = { ...scope, kind: 'bug' as const, ids: ['1168905005001012481'] };
    assert.equal((await run('tapd.batch', group))[0]?.status, '待审核');
    await assert.rejects(run('tapd.batch', { ...group, ids: [] }), /参数/);
    await assert.rejects(run('tapd.form', { ...scope, kind: 'bug', id: group.ids[0]! }), /未提供/);
    await assert.rejects(run('tapd.detail', { ...scope, kind: 'story', id: '1112345678001012481' }), /参数/);
    await assert.rejects(
      handlers.get('tapd.save')!(
        { ...scope, kind: 'bug', id: group.ids[0]!, token: scope.session, confirm: false },
        { signal: t.signal },
      ),
      /参数/,
    );
    const submission = {
      ...scope,
      id: group.ids[0]!,
      kind: 'bug' as const,
      submissionId: 'a'.repeat(32),
      text: '测试',
      confirm: true as const,
    };
    assert.match(connected.commentDisabledReason, /未提供/);
    await assert.rejects(run('tapd.addComment', submission), /未提供/);
    for (const bad of [
      { author: '伪造' },
      { workspace: '88888888' },
      { kind: 'tasks' },
      { id: '1' },
      { id: '1111111111000000001' },
      { confirm: false },
      { text: ' ' },
      { text: '字'.repeat(12001) },
      { text: '\0' },
      { submissionId: null },
    ]) {
      await assert.rejects(handlers.get('tapd.addComment')!({ ...submission, ...bad }, { signal: t.signal }), /参数/);
    }
    toolNames.push('create_comments');
    const leaving = new AbortController();
    const starting = handlers.get('tapd.connect')!({ source: 'codex' }, { signal: leaving.signal });
    const joining = run('tapd.connect', { source: 'codex', reuse: true });
    leaving.abort();
    await assert.rejects(starting, /取消/);
    const next = await joining;
    assert.equal(calls.filter((method) => method === 'get_workspace_info').length, 2);
    assert.equal(next.commentDisabledReason, '');
    await assert.rejects(run('tapd.addComment', submission), /无法访问/);
    const post = await run('tapd.addComment', { ...submission, session: next.session });
    assert.equal(post.status, 'posted');
    assert.equal(calls.filter((n) => n === 'create_comments').length, 1);
    assert.notEqual(connected.session, next.session);
    await assert.rejects(run('tapd.list', query), /无法访问/);
    assert.deepEqual(
      [...handlers.keys()],
      [
        'tapd.connect',
        'tapd.iterations',
        'tapd.progress',
        'tapd.list',
        'tapd.batch',
        'tapd.detail',
        'tapd.comments',
        'tapd.addComment',
        'tapd.open',
        'tapd.timesheets',
        'tapd.timesheetForm',
        'tapd.saveTimesheet',
        'tapd.image',
        'tapd.form',
        'tapd.review',
        'tapd.save',
      ],
    );
    toolNames.splice(toolNames.indexOf('get_bug'), 1);
    await assert.rejects(run('tapd.connect', { source: 'codex' }), /缺少/);
  },
);
