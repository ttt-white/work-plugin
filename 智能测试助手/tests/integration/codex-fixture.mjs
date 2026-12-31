import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const emit = (v) => process.stdout.write(JSON.stringify(v) + '\n');
let selected = false;
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') emit({ id, result: {} });
  else if (method === 'thread/start') {
    assert.equal(params.model, 'gpt-5');
    assert.equal(params.ephemeral, true);
    assert.equal(params.sandbox, 'read-only');
    assert.equal(params.approvalPolicy, 'never');
    selected = true;
    emit({ id, result: { ...params, thread: { id: 'test', cwd: params.cwd, ephemeral: true } } });
  } else if (method === 'turn/start') {
    assert.ok(selected);
    assert.equal(params.effort, 'high');
    const origin = process.env.TRIAL_ORIGIN;
    assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
    const images = params.input.filter((p) => p.type === 'image' && p.url.startsWith('data:image/')).length;
    const result = await fetch(origin + '/v1/chat/completions', {
      method: 'POST', body: JSON.stringify({ text: params.input[0].text, images, codex: true }),
    });
    assert.ok(result.ok);
    const { choices } = await result.json();
    emit({ id, result: { turn: { id: 'test' } } });
    emit({ method: 'item/completed', params: { item: { id: 'response', type: 'agentMessage', text: choices[0].message.content } } });
    emit({ method: 'turn/completed', params: { turn: { status: 'completed', id: 'test' } } });
    break;
  }
}
