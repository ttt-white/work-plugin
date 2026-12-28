import { fork } from 'node:child_process';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDB, syncIndex, counts } from './corpus.mjs';
import { hasRuntime, makeDir, modelPresent, settings } from './paths.mjs';
import { buildVectors, materialize } from './qmd.mjs';

export function runIndex(config, { progress = () => {}, rebuild = false, signal, semantic = true } = {}) {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), ['--child'], { execArgv: [], silent: true, signal });
    child.stdout.resume();
    child.stderr.resume();
    let final, error;
    child.on('message', (m) => {
      if (m.type === 'progress') progress(m.value);
      if (m.type === 'result') final = m.value;
      if (m.type === 'error') error = m.value;
    });
    child.once('error', reject);
    child.once('exit', () => (final ? resolve(final) : reject(Error(error || '索引进程已中断，再次同步可恢复'))));
    child.send({ config, rebuild, semantic });
  });
}
// Publish a complete PID atomically. macOS can launch one Work worker per workspace.
function exclusive(dir) {
  const lock = join(makeDir(dir), 'index.lock'),
    tmp = lock + '.' + process.pid;
  writeFileSync(tmp, String(process.pid), { mode: 0o600 });
  try {
    for (let i = 0; i < 2; i++) {
      try {
        linkSync(tmp, lock);
        return () => {
          try {
            if (readFileSync(lock, 'utf8') === String(process.pid)) unlinkSync(lock);
          } catch {}
        };
      } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        const id = Number(readFileSync(lock, 'utf8'));
        if (Number.isInteger(id) && id > 0) {
          try {
            process.kill(id, 0);
          } catch (err) {
            if (err.code === 'ESRCH') {
              unlinkSync(lock);
              continue;
            }
            throw err;
          }
        }
        throw Error('其他窗口正在同步，请稍后重试');
      }
    }
    throw Error('暂时无法取得索引写入权限');
  } finally {
    unlinkSync(tmp);
  }
}
export async function build(config, options = {}) {
  const release = exclusive(config.dir);
  try {
    return await buildLocked(config, options);
  } finally {
    release();
  }
}
async function buildLocked(config, { rebuild = false, semantic = true, progress = () => {} } = {}) {
  const result = syncIndex(config, { rebuild, progress });
  const db = openDB(config.dir);
  try {
    progress({ phase: 'text-ready', ...counts(db), ...result });
    if (semantic && hasRuntime() && modelPresent(config.embed))
      result.vector = await buildVectors(db, config, { progress, rebuild });
    else if (result.removed) materialize(db, config.dir);
    return result;
  } finally {
    db.close();
  }
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--child')) {
    process.once('disconnect', () => process.exit(0));
    process.once('message', async ({ config, rebuild, semantic }) => {
      const send = (type, value) => process.send?.({ type, value });
      try {
        const result = await build(config, { rebuild, semantic, progress: (p) => send('progress', p) });
        send('result', result);
      } catch (e) {
        send('error', e.message);
      }
      process.disconnect();
    });
  } else {
    const config = settings(),
      arg = process.argv.find((a) => a.startsWith('--model='));
    if (arg) config.embed = arg.slice(8);
    if (!['embed-0.6b', 'embed-4b', 'embed-8b'].includes(config.embed)) throw Error('未知模型');
    let last = 0;
    const out = await build(config, {
      semantic: !process.argv.includes('--text'),
      rebuild: process.argv.includes('--rebuild'),
      progress: (p) => {
        if (p.phase === 'prepare' || Date.now() - last > 3000 || p.total === p.done) {
          console.log(new Date().toISOString(), p.phase, p.done || 0, p.total || 0, p.gpu || '', p.errors || 0);
          last = Date.now();
        }
      },
    });
    console.log(JSON.stringify(out));
  }
}
