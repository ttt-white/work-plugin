import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { existsSync, realpathSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { homedir } from 'node:os';

// Keep the provider's actual ID. The family only chooses Midscene's visual
// prompt and coordinate system (MiniMax M3/M4 use normalized xyxy boxes).
const families = [
  [/^minimax[-_.]?m[34](?:[-._]|$)/, 'qwen3-vl'], [/gpt[-_.]?5/, 'gpt-5'], [/gpt[-_.]?6/, 'gpt-6'],
  [/qwen[-_]?2[._]5[-_]?vl/, 'qwen2.5-vl'], [/qwen[-_]?3[-_]?vl/, 'qwen3-vl'],
  [/qwen[-_]?3[._]5/, 'qwen3.5'], [/qwen[-_]?3[._]6/, 'qwen3.6'], [/qwen[-_]?4/, 'qwen4'],
  [/deepseek/, 'deepseek'], [/gemini/, 'gemini'], [/(doubao.*ui-tars|ui-tars.*doubao).*1[._]5/, 'vlm-ui-tars-doubao-1.5'],
  [/doubao.*ui-tars|ui-tars.*doubao/, 'vlm-ui-tars-doubao'], [/ui-tars/, 'vlm-ui-tars'],
  [/doubao.*vision/, 'doubao-vision'], [/doubao|seed-/, 'doubao-seed'], [/kimi[-_]?k?3/, 'kimi3'], [/kimi/, 'kimi'],
  [/auto-?glm.*multilingual/, 'auto-glm-multilingual'], [/auto-?glm/, 'auto-glm'], [/glm.*v/, 'glm-v'],
  [/step/, 'step'], [/mimo/, 'xiaomi-mimo'], [/ling-/, 'ant-ling'], [/hunyuan|tencent-hy/, 'tencent-hy'], [/muse-ember/, 'muse-ember'],
];
function familyOf(model) {
  return families.find(([pattern]) => pattern.test(model.split('/').at(-1).toLowerCase()))?.[1];
}
export function choices({ models }) {
  const rows = [];
  for (const { agent, value, label, efforts, textOnly } of models || []) {
    if (!['codex', 'pi'].includes(agent) || textOnly || typeof value !== 'string' || !familyOf(value)) continue;
    if (agent === 'pi' && !/^[^/]+\/.+/.test(value)) continue;
    let title = label || (agent === 'pi' ? value.slice(value.indexOf('/') + 1) : value);
    if (agent === 'pi' && !title.includes(' · ')) title += ' · ' + value.split('/')[0];
    const id = 'work/' + agent + '/' + value.replaceAll('%','%25').replaceAll('#','%23');
    rows.push({ id, label: (agent === 'pi' ? 'Pi · ' : 'Codex · ') + title, agent, model: value, efforts: efforts || [] });
  }
  return rows;
}
export function resolveChoice(rows, ref) {
  const [id, effort] = ref.split('#effort=');
  const row = rows.find((m) => m.id === id);
  if (!row || (ref !== id && (!effort || !row.efforts.includes(effort) || ref !== id + '#effort=' + effort)))
    throw Error('Work 模型不可用，请重新选择模型和推理强度。');
  return { ...row, effort, family: familyOf(row.model) };
}
export function customModel({ model, baseURL, key, family }) {
  if (typeof model !== 'string' || !model.trim() || model.length > 220 || /[\s\p{Cc}]/u.test(model) || typeof key !== 'string' || key.length > 8192)
    throw Error('请检查模型 ID 和密钥。');
  const url = URL.parse(baseURL);
  if (!url || url.username || url.password || url.search || url.hash || !(url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))))
    throw Error('请填写 HTTPS 模型服务地址，本机服务也可用 HTTP。');
  const visual = family || familyOf(model);
  if (!families.some(([, f]) => f === visual)) throw Error('无法自动识别模型，请指定视觉模型系列。');
  return { model, baseURL: url.href.replace(/\/$/, ''), key, family: visual };
}

function inputOf(messages) {
  const lines = [], images = [];
  for (const { role, content } of messages) {
    lines.push('[' + role + ']');
    if (typeof content === 'string') lines.push(content);
    else for (const part of content ?? []) {
      if (part.type === 'text') lines.push(part.text);
      else if (part.type === 'image_url') {
        const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+=*)$/.exec(part.image_url.url);
        if (!match || match[2].length > 8 * 1024 * 1024 || images.length >= 6) throw Error('截图格式或大小不受支持。');
        images.push({ type: 'image', data: match[2], mimeType: match[1] });
        lines.push('[Screenshot ' + images.length + ']');
      }
    }
  }
  return { text: lines.join('\n'), images };
}
function command(agent, args) {
  // Prefer the CLI from the Work process' PATH. npm Windows wrappers have
  // a JS entry point, so no shell interpolation is necessary.
  const windows = process.platform === 'win32';
  const dirs = [...(process.env.PATH || '').split(delimiter), join(homedir(), '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const dir of dirs.filter(Boolean)) {
    const file = join(dir, windows ? agent + '.exe' : agent);
    if (existsSync(file)) return [file, args];
    if (windows) {
      const entry = join(dir, 'node_modules', agent === 'codex' ? '@openai/codex/bin/codex.js' : '@mariozechner/pi-coding-agent/dist/cli.js');
      if (existsSync(entry)) return [process.execPath, [entry, ...args]];
    }
  }
  throw Error('请检查 Work 智能体是否已安装并登录。');
}
async function reply(choice, messages, signal) {
  const { agent, model, effort } = choice;
  const pi = agent === 'pi';
  const input = inputOf(messages);
  const cwd = realpathSync(process.cwd());
  const args = pi ? ['--mode','rpc','--no-session','--no-mcp','--offline','--no-approve','--no-extensions','--no-tools','--no-skills','--no-context-files','--no-prompt-templates'] :
    ['app-server','-c','web_search="disabled"','-c','mcp_servers={}', ...['plugins','apps','shell_tool','view_image','image_generation','goals','multi_agent','multi_agent_v2','memories'].flatMap((feature) => ['-c','features.' + feature + '=false'])];
  const [bin, argv] = command(agent, args);
  const stop = AbortSignal.any([signal, AbortSignal.timeout(150000)]);
  stop.throwIfAborted();
  const child = spawn(bin, argv, { cwd, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, signal: stop });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  child.on('error', () => lines.close());
  child.stdin.on('error', () => lines.close());
  const send = (data) => child.stdin.write(JSON.stringify(data) + '\n');
  let thread, turn, content = '', submitted = false;
  const failure = Error('Work 模型调用未完成，请核对登录状态和视觉模型。');
  try {
    if (pi) send({ type: 'set_model', provider: model.split('/')[0], modelId: model.slice(model.indexOf('/') + 1) });
    else send({ id: 1, method: 'initialize', params: { clientInfo: { name:'work-trial', version:'0.2.0' } } });
    for await (const line of lines) {
      const { type, command, success, message, method, id, error, result, params: p } = JSON.parse(line);
      stop.throwIfAborted();
      if (pi) {
        if (type === 'response' && !success || type === 'tool_execution_start') throw failure;
        if (type === 'response' && !submitted) {
          if (command === 'set_model' && effort) send({ type: 'set_thinking_level', level: effort });
          else if (command === (effort ? 'set_thinking_level' : 'set_model')) {
            submitted = true;
            send({ type: 'prompt', message: input.text, images: input.images });
          }
        } else if (submitted && type === 'message_end' && message?.role === 'assistant') {
          if (message.stopReason === 'error' || message.content.some((part) => part.type === 'toolCall')) throw failure;
          content = message.content.filter((part) => part.type === 'text').map((part) => part.text).join('');
        } else if (type === 'agent_end' && content) return content;
      } else {
        if (error || (method && id != null)) throw failure;
        if (id === 1) {
          send({ method:'initialized' });
          send({ id:2, method:'thread/start', params:{ cwd, sandbox:'read-only', approvalPolicy:'never', ephemeral:true, model } });
        } else if (id === 2) {
          const sandbox = result?.sandbox?.type || result?.sandbox;
          if (!result?.thread?.id || !result.thread.ephemeral || result.thread.cwd !== cwd || result.model !== model ||
              result.approvalPolicy !== 'never' || !['readOnly', 'read-only'].includes(sandbox)) throw failure;
          thread = result.thread.id;
          send({ id:3, method:'turn/start', params:{ threadId:thread, model, effort,
            input: [{ type:'text', text:input.text }, ...input.images.map(({ data, mimeType }) => ({ type:'image', url:'data:' + mimeType + ';base64,' + data }))] } });
        } else if (id === 3) turn = result?.turn?.id;
        else if (thread && (!p?.threadId || p.threadId === thread) && (!p?.turnId || p.turnId === turn)) {
          if (method === 'item/started' && /execution|change|tool|search|image/i.test(p.item.type)) throw failure;
          if (method === 'item/completed' && p.item?.type === 'agentMessage' && p.item.phase !== 'commentary') content = p.item.text;
          if (method === 'turn/completed') {
            if (turn && p.turn.id === turn && p.turn.status === 'completed' && content) return content;
            throw failure;
          }
        }
      }
    }
    throw failure;
  } finally {
    lines.close();
    child.stdin.end();
    child.kill();
  }
}
export function modelOptions(choice, runSignal) {
  const modelConfig = {
    MIDSCENE_MODEL_NAME: choice.model, MIDSCENE_MODEL_FAMILY: choice.family,
    MIDSCENE_MODEL_PROTOCOL: 'openai-chat', MIDSCENE_MODEL_STREAM_MODE: 'non-stream',
    MIDSCENE_MODEL_BASE_URL: choice.baseURL || 'http://127.0.0.1:0', MIDSCENE_MODEL_API_KEY: choice.key || 'local',
  };
  if (!choice.agent) return { modelConfig };
  return { modelConfig, createOpenAIClient: async () => ({ chat: { completions: {
    async create({ messages }, { signal } = {}) {
      // A stopped run must also end a pending CLI call if the SDK has only
      // supplied its own per-request timeout signal.
      const content = await reply(choice, messages, signal ? AbortSignal.any([runSignal, signal]) : runSignal);
      return { model: choice.model, choices: [{ index:0, finish_reason:'stop', message:{ role:'assistant', content } }] };
    },
  } } }) };
}
