import { settings, systems, hash } from './paths.mjs';
import { sources } from './corpus.mjs';
import { isDeepStrictEqual } from 'node:util';
import { assertWorkPath } from './work-scope.mjs';

export function inventory(input, { signal, directories }) {
  try {
    signal.throwIfAborted();
    const { root } = directories?settings({documents:directories}):settings();
    if(!Array.isArray(root))assertWorkPath(root, null);
    const params = input.kind === 'preview' ? input.input : input.plan.params;
    const system = params.系统 ?? '全部';
    if (system !== '全部' && !systems.includes(system)) return { error: '系统请填写全部、CPS、DMP、FMS 或其他。' };
    const plan = {
      title: '巡检知识库文档',
      impact: '统计插件关联文档目录中的 Markdown 数量，不修改索引或调用模型。目录标识 ' + hash(JSON.stringify(root)).slice(0, 16),
      write: false,
      params: { 系统: system, 包含全量扫描: params.包含全量扫描 === true },
    };
    if (input.kind === 'preview') return { plan };
    if (input.kind !== 'run' || !isDeepStrictEqual(input.plan, plan)) return { error: '文档目录或参数变化，请重新核对。' };
    const rows = sources(root).filter(r => (system === '全部' || r.system === system) && (plan.params.包含全量扫描 || r.layer !== 'scan'));
    signal.throwIfAborted();
    const counts = systems.filter(s => system === '全部' || s === system).map(s => s + ' ' + rows.filter(r => r.system === s).length);
    return { ok: rows.length > 0, message: '知识库共 ' + rows.length + ' 篇文档 · ' + counts.join(' · ') };
  } catch {
    return { error: '无法读取知识库，请检查本机文档目录和读取权限。' };
  }
}
