import { createInterface } from 'node:readline';
import assert from 'node:assert/strict';
const emit = (v) => process.stdout.write(JSON.stringify(v) + '\n');
let selected = false, thinking = false;
for (const arg of ['--no-session', '--no-tools', '--no-extensions']) assert.ok(process.argv.includes(arg));
for await (const line of createInterface({ input: process.stdin })) {
  const req = JSON.parse(line);
  if (req.type === 'set_model') {
    assert.equal(req.provider, 'minimax-cn');
    assert.equal(req.modelId, 'MiniMax-M3.1-Flash');
    selected = true;
    emit({ type: 'response', command: req.type, success: true });
    continue;
  }
  if (req.type === 'set_thinking_level') {
    assert.ok(selected);
    assert.equal(req.level, 'xhigh');
    thinking = true;
    emit({ type: 'response', command: req.type, success: true });
    continue;
  }
  assert.ok(selected && thinking && req.type === 'prompt');
  const origin = process.env.TRIAL_ORIGIN;
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const result = await fetch(origin + '/v1/chat/completions', {
    method: 'POST', body: JSON.stringify({ text: req.message, images: req.images?.length ?? 0, pi: true }),
  });
  assert.ok(result.ok);
  const { choices } = await result.json();
  emit({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: choices[0].message.content }] } });
  emit({ type: 'agent_end' });
  break;
}
