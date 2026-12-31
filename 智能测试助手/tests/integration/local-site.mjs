import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';

export async function localSite(fixture = {}) {
  const root = join(import.meta.dirname, '../..');
  const html = readFileSync(join(root, 'tests/preview/todo.html'), 'utf8').replace(
    "entry.value='';",
    "if(title==='准备周报')fetch('/added');entry.value='';",
  );
  const counts = { visits: 0, added: 0, model: 0, plans: 0 };

  const web = createServer(async (req, res) => {
    if (req.url === '/') {
      counts.visits++;
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.end(html);
      return;
    }
    if (req.url === '/added') {
      counts.added++;
      res.end('ok');
      return;
    }
    if (req.url !== '/v1/chat/completions' || req.method !== 'POST') {
      res.writeHead(404).end();
      return;
    }
    counts.model++;
    let body = '';
    for await (const part of req) body += part;
    if (fixture.workModels) {
      const req = JSON.parse(body);
      assert.equal(fixture.engine === 'webkit' ? req.codex : req.pi, true);
      if (req.images) counts.images = (counts.images || 0) + req.images;
    }
    let content = '';
    if (body.includes('GUI click grounding')) content = '<|point|>[600,450]<|/point|>';
    else if (body.includes('<action-type>')) {
      counts.plans++;
      if (counts.plans === 1) {
        // The three adapters describe the same input at 60% of the width and 45% of the height.
        const position = !fixture.workModels ? { point: [600, 450] }
          : fixture.engine === 'webkit' ? { bbox: [1050, 467, 1250, 505] }
          : { bbox_2d: [550, 432, 650, 468] };
        content =
          '<planning>输入待办</planning><log>输入准备周报</log><action-type>Input</action-type><action-param-json>' +
          JSON.stringify({ locate: { prompt: '新增待办', ...position }, value: '准备周报' }) +
          '</action-param-json>';
      } else if (counts.plans === 2)
        content =
          '<planning>提交</planning><log>回车</log><action-type>KeyboardPress</action-type><action-param-json>{"keyName":"Enter"}</action-param-json>';
      else content = '<planning>Done</planning><complete success="true">Done</complete>';
    } else if (body.includes('StatementIsTruthy'))
      content = '<data-json>{"StatementIsTruthy":' + (counts.added === 1 && !fixture.failAssertion) + '}</data-json>';
    else {
      res.writeHead(400).end();
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        id: 'local',
        object: 'chat.completion',
        model: 'deepseek-flash',
        choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    );
  });
  web.listen(0, '127.0.0.1');
  await once(web, 'listening');
  const origin = 'http://127.0.0.1:' + web.address().port;
  return { web, origin, counts };
}
