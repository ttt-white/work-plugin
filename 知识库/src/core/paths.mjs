import { createHash } from 'node:crypto';
import { readFileSync, statSync, mkdirSync, existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep, isAbsolute } from 'node:path';

import { pathToFileURL } from 'node:url';
import { assertWorkPath, workProjects } from './work-scope.mjs';

export const home = resolve(process.env.KB_HOME || join(homedir(), 'Library/Application Support/work-knowledge-base'));
export const models = JSON.parse(readFileSync(new URL('./models.json', import.meta.url), 'utf8'));
export const systems = ['CPS', 'DMP', 'FMS'];
export const layers = ['current', 'primary', 'scan', 'code'];
export const hash = (input) => createHash('sha256').update(input).digest('hex');
export const makeDir = (dir) => {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
};
export const modelPath = (id) => join(home, 'models', models[id].file);
export const modelPresent = (id) => {
  try {
    const info = statSync(modelPath(id));
    return info.isFile() && info.size === models[id].bytes;
  } catch {
    return false;
  }
};
export const runtimePath = join(home, 'runtime/package.json');

export function runtimeModule(pkg) {
  const versions = { '@tobilu/qmd': '2.9.0', 'node-llama-cpp': '3.22.3' };
  if (!Object.hasOwn(versions, pkg)) throw Error('未知的运行依赖');
  const root = join(home, 'runtime/node_modules', pkg);
  const entry = join(root, 'dist/index.js');
  if (!existsSync(entry) || JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version !== versions[pkg])
    throw Error('请重新运行本地环境安装工具');
  return pathToFileURL(entry).href;
}
export function hasRuntime() {
  try {
    return existsSync(runtimePath) && !!runtimeModule('@tobilu/qmd') && !!runtimeModule('node-llama-cpp');
  } catch {
    return false;
  }
}
export function settings(overrides = {}) {
  let config = {};
  const file = join(home, 'config.json');
  if (existsSync(file)) config = JSON.parse(readFileSync(file, 'utf8'));
  config = { ...config, ...overrides };
  const docs = config.documents || join(homedir(), 'Desktop/文档');
  if (typeof docs !== 'string' || !isAbsolute(docs)) throw Error('请在本机配置中填写文档目录的绝对路径');
  const root = existsSync(docs) ? realpathSync(docs) : resolve(docs);
  if (root === home || root.startsWith(home + sep) || home.startsWith(root + sep))
    throw Error('文档目录不能与知识库运行目录重叠');
  const embed = config.embedding || 'embed-4b';
  if (!['embed-0.6b', 'embed-4b', 'embed-8b'].includes(embed)) throw Error('向量模型配置无效');
  // v1 writers index retired CPS drafts on every launch. Use a separate store so
  // an open Work 0.1.x snapshot cannot add them back or invalidate active vectors.
  const dir = join(home, 'indexes', hash(root).slice(0, 16) + '-v2');
  let documentsAllowed = true, documentsError;
  try { assertWorkPath(root); } catch(error) { documentsAllowed = false; documentsError = error.code; }
  return {
    root,
    // Never expose an earlier index when its source is outside Work's scope.
    dir: documentsAllowed ? dir : dir + '-work-blocked',
    documentsAllowed,
    documentsError,
    embed,
    watch: workProjects() === null && config.watch !== false,
    depth: [4, 6, 8, 10, 12, 16].includes(config.candidates) ? config.candidates : 8,
  };
}
export const isGuide = name => /^[^./\\\x00-\x1f][^/\\\x00-\x1f]*操作指南\.md$/i.test(name);
export function safeFile(root, relative) {
  assertWorkPath(root);
  if (
    !relative ||
    typeof relative !== 'string' ||
    (!systems.includes(relative.split('/')[0]) && !isGuide(relative)) ||
    !relative.toLowerCase().endsWith('.md') ||
    relative.split('/').some((s) => !s || s.startsWith('.') || /[\\\u0000-\u001f]/.test(s))
  )
    throw Error('无效的文档标识');
  const file = join(root, relative);
  if (!file.startsWith(root + sep) || realpathSync(file) !== file || !statSync(file).isFile())
    throw Error('原文不在文档目录中或已移除');
  return file;
}
