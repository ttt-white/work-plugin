import { createHash } from 'node:crypto';
import { readFileSync, statSync, mkdirSync, existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep, isAbsolute } from 'node:path';

import { pathToFileURL } from 'node:url';
import { assertDocumentPath, documentDirectories } from './work-scope.mjs';

export const home = resolve(process.env.KB_HOME || join(homedir(), 'Library/Application Support/work-knowledge-base'));
export const models = JSON.parse(readFileSync(new URL('./models.json', import.meta.url), 'utf8'));
export const systems = ['CPS', 'DMP', 'FMS', '其他'];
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
  const docs = documentDirectories() ?? config.documents ?? join(homedir(), 'Desktop/文档');
  const normalize=entry=>{
    const path=typeof entry==='string'?entry:entry?.path;
    if(typeof path!=='string'||!isAbsolute(path))throw Error('请填写文档目录的绝对路径');
    const root=typeof entry==='string' && existsSync(path)?realpathSync(path):resolve(path);
    if(root===home || root.startsWith(home+sep) || home.startsWith(root+sep))throw Error('文档目录不能与知识库运行目录重叠');
    return typeof entry==='string'?root:{...entry,path:root};
  };
  const root=Array.isArray(docs)?docs.map(normalize):normalize(docs);
  const embed = config.embedding || 'embed-4b';
  if (!['embed-0.6b', 'embed-4b', 'embed-8b'].includes(embed)) throw Error('向量模型配置无效');
  // A scope-specific store cannot expose data from a removed or unavailable directory.
  const identity=Array.isArray(root)?JSON.stringify(root.map(row=>typeof row==='string'?row:[row.id,row.path,row.available,row.dev,row.ino]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)))):root;
  return {
    root,
    suggestedRoot:typeof config.documents==='string'?config.documents:undefined,
    dir:join(home,'indexes',hash(identity).slice(0,16)+'-v3'),
    embed,
    watch:config.watch!==false,
    depth:[4,6,8,10,12,16].includes(config.candidates)?config.candidates:8,
  };
}
export const documentPrefix = root => '文档/'+hash(typeof root==='string'?root:root.path).slice(0,12)+'/'+(typeof root==='string'?root:root.path).split(sep).at(-1)+'/';
export const rootPath = root => typeof root==='string'?root:root.path;
export function documentRoots(root){return Array.isArray(root)?root:[root];}
export const isGuide = name => /^[^./\\\x00-\x1f][^/\\\x00-\x1f]*操作指南\.md$/i.test(name.replace(/^文档\/[a-f0-9]{12}\/[^/]+\//, ''));
export function safeFile(roots, relative) {
  let root=roots;
  if(Array.isArray(roots)){
    const entry=roots.find(row=>relative.startsWith(documentPrefix(row)));
    if(!entry || entry.available===false)throw Error('文档目录关联已移除');
    root=rootPath(entry);relative=relative.slice(documentPrefix(entry).length);
  }
  assertDocumentPath(root);
  if(!relative || typeof relative!=='string' || !relative.toLowerCase().endsWith('.md') ||
    relative.split('/').some(s=>!s || s.startsWith('.') || /[\\\u0000-\u001f]/.test(s)))throw Error('无效的文档标识');
  const file=join(root,relative);
  if(!file.startsWith(root+sep) || realpathSync(file)!==file || !statSync(file).isFile())throw Error('原文不在文档目录中或已移除');
  return file;
}
