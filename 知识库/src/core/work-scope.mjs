import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';

// Host-issued roots are authority; a knowledge-base link only narrows retrieval.
// Pins also prevent a replaced directory from reusing an earlier request.
export function pinWorkProjects(rows) {
  if (!Array.isArray(rows) || rows.length > 512) throw Error('Work 项目目录无效，请重新授权');
  return rows.map(row => {
    if (!row || typeof row.id !== 'string' || !row.id || typeof row.path !== 'string' || !isAbsolute(row.path))
      throw Error('Work 项目目录无效，请重新授权');
    const path = realpathSync(row.path), info = lstatSync(path);
    if (path !== row.path || !info.isDirectory()) throw Error('Work 项目目录已变化，请重新打开项目');
    return { id: row.id, path, dev: String(info.dev), ino: String(info.ino) };
  });
}

export function assertWorkPath(path, roots = workProjects()) {
  // Standalone maintenance tools have their own explicitly supplied directory.
  // Work daemons always receive a scope, including the empty project set.
  if (roots === null) return;
  const actual = realpathSync(path);
  if (actual !== path) throw Error('资料目录已变化，请重新打开项目');
  const allowed = roots.some(root => {
    try {
      const info = lstatSync(root.path), child = relative(root.path, actual);
      return realpathSync(root.path) === root.path && info.isDirectory() &&
        String(info.dev) === root.dev && String(info.ino) === root.ino &&
        (child === '' || child !== '..' && !child.startsWith('..' + sep) && !isAbsolute(child));
    } catch { return false; }
  });
  if (!allowed) throw Error('请先将资料目录加入 Work 项目；文件授权仅覆盖 Work 已加入的项目');
}

export function workProjects() {
  const raw = process.env.KB_WORK_PROJECTS;
  if (raw === undefined) return null;
  const roots = JSON.parse(raw);
  if (!Array.isArray(roots)) throw Error('Work 文件授权范围无效');
  return roots;
}

// Independently selected document directories never expand project source access.
export function documentDirectories() {
  const raw=process.env.KB_DOCUMENT_DIRECTORIES;
  if(raw===undefined)return null;
  const rows=JSON.parse(raw);
  if(!Array.isArray(rows)||rows.length>32)throw Error('文档目录关联无效');
  return rows;
}
export function pinDocumentDirectories(rows){
  if(!Array.isArray(rows)||rows.length>32)throw Error('文档目录关联无效');
  return rows.map(row=>{
    if(!row || typeof row.id!=='string' || !row.id || typeof row.path!=='string' || !isAbsolute(row.path))throw Error('文档目录关联无效');
    const next={id:row.id,name:row.name||row.path.split('/').at(-1),path:row.path,available:row.available===true};
    if(next.available)try{
      const info=lstatSync(row.path);
      if(realpathSync(row.path)!==row.path || !info.isDirectory())throw Error();
      Object.assign(next,{dev:String(info.dev),ino:String(info.ino)});
    }catch{next.available=false;}
    return next;
  });
}
export function assertDocumentPath(path,roots=documentDirectories()){
  if(roots===null)return;
  try{assertWorkPath(path,roots.filter(row=>row.available));}
  catch(error){if(error.code)throw error;throw Error('文档目录已变化或关联已移除，请重新关联目录');}
}
