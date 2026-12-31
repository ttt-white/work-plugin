import type { ScreenshotPolicy } from '../shared/evidence-policy.tsx';
// Keep this module independent of Test's MyGo bindings and the UI.
export type Browser = 'headed' | 'headless';
export type Task = { url: string; steps: string; expected: string };
export type Form = {
  address: string;
  prompt: string;
  outcome: string;
  browser: Browser;
  planning: 'project' | 'custom' | 'unlimited';
  rounds: string;
  screenshotPolicy: ScreenshotPolicy;
};
export type Input = Task & { browser: Browser; replanningLimit?: number };
export type Format = 'script' | 'yaml';
export type Source = { runId: string; rowId: string; input: Input };
export type Script = { text: string; version: number; source?: Source; verifiedBy?: string; submitted?: boolean };
export type Draft = {
  form: Form;
  script: Script;
  name: string;
  format: Format;
  savedYaml?: { text: string; input: Input; name: string };
};
export type Asset = Task & { id: string; name: string; mode: Format; script: string; yaml: string };
export type Launch = {
  trial: Task & { replanningLimit?: number; script?: string; trialRunID?: string };
  workers: 1;
  browser: Browser;
  environmentID: 'original';
  screenshotPolicy: ScreenshotPolicy;
};
export const emptyForm: Form = { address: '', prompt: '', outcome: '', browser: 'headed', planning: 'project', rounds: '', screenshotPolicy: 'all' };
export const newDraft = (): Draft => ({
  form: { ...emptyForm },
  script: { text: '', version: 1 },
  name: '',
  format: 'script',
});
export const example: Form = {
  ...emptyForm,
  address: 'http://127.0.0.1:4173/',
  prompt: '在待办事项中添加「准备周报」，按回车提交。',
  outcome: '待办列表中出现「准备周报」',
};

// As in Test's promptTrial.ts, later links are arguments to the task, not entry URLs.
const entryPattern =
  /^(?:(?:请)?(?:打开|访问|进入|前往|open|visit)\s*)?(https?:\/\/[^\s，。；、<>「」“”]+?)(?:,?\s+|[，。；、]\s*|$)/i;
const conditionPattern =
  /(?:[，,。；;\n]\s*(?:然后|最后|并且|并|再)?|并且?)(?:验证|检查|确认(?!提交|保存|删除|支付|下单|购买)|断言|确保|预期(?:结果)?|期望|verify\b|expect\b)\s*[:：]?\s*(\S[^\n]*)$/i;
const visiblePattern = /[，,。；;\n]\s*((?:页面|列表|结果|弹窗)?(?:不再显示|显示|出现|看到|可见)[^\n，,。；;]+)[。]?$/;
export function credentialURL(value: string) {
  return /https?:[\\/]+[^\s/?#\\，。；<>]*@/i.test(value);
}
export function urlOK(url: string) {
  if (!/^https?:\/\/[^/\\]/i.test(url) || /[\s\\\p{Cc}]/u.test(url) || credentialURL(url)) return false;
  try {
    const parsed = new URL(url);
    return !!parsed.hostname && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}
export function readLimit({ planning, rounds }: Form) {
  if (planning === 'project') return undefined;
  if (planning === 'unlimited') return 0;
  return planning === 'custom' && /^[1-9]\d*$/.test(rounds) && Number.isSafeInteger(+rounds) ? +rounds : null;
}
export const limitText = (limit?: number) => (limit === undefined ? '跟随项目' : limit === 0 ? '不限轮次' : limit + ' 轮');
export const browserText = (browser: Browser) => (browser === 'headed' ? '可视化' : '无头');
export function plan(form: Form) {
  const prompt = form.prompt.trim();
  const entry = prompt.match(entryPattern);
  const url = form.address.trim() || entry?.[1] || '';
  let steps = entry ? prompt.slice(entry[0].length).trim() : prompt;
  const check = steps.match(conditionPattern) ?? steps.match(visiblePattern);
  const explicit = check?.[1]?.trim();
  if (explicit) steps = steps.slice(0, check?.index).trim();
  const expected =
    form.outcome.trim() ||
    explicit ||
    (steps ? '根据页面上的可见结果，确认以下目标已达成。缺少明确证据时判定失败。\n' + steps : '');
  const limit = readLimit(form);
  const input: Input = { url, steps, expected, browser: form.browser, ...(limit == null ? {} : { replanningLimit: limit }) };
  const issue = !url
    ? '请填写目标网址，或在描述开头写出网址。'
    : !urlOK(url) || credentialURL(prompt) || credentialURL(expected)
      ? '请使用不含账号密码的完整 HTTP 或 HTTPS 网址。'
      : entry && entry[1] !== url
        ? '两个入口不一致，请修改目标网址或删除描述开头的网址。'
        : !steps
          ? '请描述要在网页上完成的操作。'
          : steps.includes('{{step:')
            ? '请将公共步骤展开后再试跑。'
            : limit === null
              ? '请输入正整数作为重规划上限。'
              : '';
  return { input, issue, explicit, extracted: !!entry && !form.address.trim() };
}
export const sameTask = (a: Input, b: Input) =>
  a.url === b.url && a.steps === b.steps && a.expected === b.expected && a.browser === b.browser;
export const nameOf = (steps: string) =>
  Array.from(steps.split('\n')[0] || '网页试跑')
    .slice(0, 36)
    .join('');
export function makeRequest(draft: Draft, verify: boolean): Launch {
  const { input, issue } = plan(draft.form);
  if (issue) throw Error(issue);
  const { browser, replanningLimit, ...task } = input;
  const trial: Launch['trial'] = { ...task };
  if (verify) {
    const { source, text } = draft.script;
    if (!source || !sameTask(source.input, input)) throw Error('请先用相同的任务和浏览器通过 AI 试跑。');
    const problem = checkScript(text);
    if (problem) throw Error(problem);
    trial.script = text;
    trial.trialRunID = source.runId;
  } else if (replanningLimit !== undefined) trial.replanningLimit = replanningLimit;
  return { trial, workers: 1, browser, environmentID: 'original', screenshotPolicy: draft.form.screenshotPolicy ?? 'all' };
}
export function editScript(script: Script, text: string): Script {
  if (script.text === text) return script;
  // A new version starts on the first edit after submission, not on each keystroke.
  return { text, version: script.version + (script.submitted || script.verifiedBy ? 1 : 0), source: script.source };
}
export function editForm(draft: Draft, patch: Partial<Form>): Draft {
  const form = { ...draft.form, ...patch };
  const current = plan(form);
  const source = draft.script.source;
  const script =
    source && (!sameTask(source.input, current.input) || (current.issue && current.issue.includes('入口')))
      ? { text: draft.script.text, version: draft.script.version }
      : draft.script;
  return { ...draft, form, script };
}
export const missingAssertion = "throw new Error('请把上面的中文预期补充为 expect 断言')";
const missing =
  /^\s*throw new Error\(['"](?:请把上面的中文预期补充为 expect 断言|本次运行未到达断言，请补齐剩余步骤)['"]\)\s*;?\s*$/m;
const unfinished = /^\s*throw new Error\(['"](?:请|本次运行未到达断言)/m;
// A quoted example or a commented-out assertion is not an executable check.
const nonCode =
  /\/\*[\s\S]*?\*\/|\/\/[^\r\n]*|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|\x60(?:\\[\s\S]|[^\x60\\])*\x60/g;
export function checkScript(text: string) {
  if (!text.trim()) return '请补写 Playwright 脚本。';
  if (text.includes('{{step:')) return '请将公共步骤展开后再复跑。';
  if (unfinished.test(text.replace(missing, ''))) return '仍有未转换的操作，请按脚本中的提示补齐。';
  if (missing.test(text) || !/\bexpect\s*(?:\.(?:soft|poll)\s*)?\(/.test(text.replace(nonCode, ' ')))
    return '缺少断言，请补充预期结果。';
  return '';
}
export function addVisibleCheck(script: string, text: string) {
  if (!text.trim()) return script;
  const line =
    'await expect(page.getByText(' + JSON.stringify(text.trim()) + ').filter({ visible: true }).first()).toBeVisible()';
  return missing.test(script)
    ? script.replace(missing, () => '\n' + line + '\n').trim()
    : [script.trimEnd(), line].filter(Boolean).join('\n');
}
export function playwrightSpec(name: string, url: string, script: string) {
  return [
    "import { test, expect } from '@playwright/test'",
    '',
    'test(' + JSON.stringify(name) + ', async ({ page, context }) => {',
    '  await page.goto(' + JSON.stringify(url) + ", { waitUntil: 'domcontentloaded' })",
    script,
    '})',
    '',
  ].join('\n');
}
export function toYaml(name: string, task: Task) {
  const steps = task.steps
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return [
    'web:',
    '  url: ' + JSON.stringify(task.url),
    'tasks:',
    '  - name: ' + JSON.stringify(name),
    '    flow:',
    ...steps.map((line) => '      - aiAct: ' + JSON.stringify(line)),
    '      - aiAssert: ' + JSON.stringify(task.expected),
    '',
  ].join('\n');
}
export function asAsset(draft: Draft, format: Format = draft.format): Asset {
  const { input, issue } = plan(draft.form);
  if (issue) throw Error(issue);
  const { steps, expected, url } = input;
  const name = draft.name.trim() || nameOf(steps);
  const yaml =
    draft.savedYaml && sameTask(draft.savedYaml.input, input) && draft.savedYaml.name === name
      ? draft.savedYaml.text
      : toYaml(name, input);
  if (format === 'script' && !draft.script.text.trim()) throw Error('没有可用的 Playwright 脚本。');
  return {
    id: '',
    name,
    steps,
    expected,
    url,
    mode: format,
    script: format === 'script' ? draft.script.text : '',
    yaml: format === 'yaml' ? yaml : '',
  };
}
export function exportFile(asset: Asset) {
  const yaml = asset.mode === 'yaml';
  const name =
    asset.name
      .replace(/[\\/:*?"<>|\p{Cc}]/gu, '-')
      .slice(0, 72)
      .trim() || 'trial';
  return {
    name: name + (yaml ? '.yaml' : '.spec.ts'),
    kind: asset.mode,
    text: yaml ? asset.yaml : playwrightSpec(asset.name, asset.url, asset.script),
  };
}
export function importText(text: string, current: Form): Form {
  if (!text.trim() || text.length > 12000 || /\u0000/.test(text) || credentialURL(text))
    throw Error('请重新选择有效的纯文本需求，移除账号和密码。');
  const normalized = text
    .trim()
    .replace(/^(?:目标网址|入口|网址|URL)\s*[:：]\s*/i, '')
    .replace(/\n(?:操作步骤|操作|步骤)\s*[:：]\s*/, '\n');
  const parsed = plan({ ...emptyForm, prompt: normalized });
  return {
    ...current,
    address: parsed.input.url || current.address,
    prompt: parsed.input.steps,
    outcome: parsed.explicit ?? '',
  };
}
