import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertWorkPath, pinWorkProjects } from '../src/core/work-scope.mjs';

test('文件范围接受全部 Work 项目的子目录，拒绝相邻目录、路径穿越和符号链接', t => {
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'kb-scope-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const name of ['one','two','one-neighbor','one/docs'])mkdirSync(join(dir,name),{recursive:true});
  const rows=['one','two'].map(id=>({id,path:join(dir,id)}));
  const roots=pinWorkProjects(rows);
  assert.doesNotThrow(()=>assertWorkPath(join(dir,'one/docs'),roots));
  assert.doesNotThrow(()=>assertWorkPath(join(dir,'two'),roots));
  assert.throws(()=>assertWorkPath(join(dir,'one-neighbor'),roots),/加入 Work/);
  assert.throws(()=>assertWorkPath(join(dir,'one/../one-neighbor'),roots));
  symlinkSync(join(dir,'one-neighbor'),join(dir,'one/link'));
  assert.throws(()=>assertWorkPath(join(dir,'one/link'),roots),/变化/);
  assert.throws(()=>assertWorkPath(join(dir,'one'),[]),/加入 Work/);
  assert.throws(()=>pinWorkProjects([{id:'invalid',path:'relative'}]),/无效/);
});

test('同路径目录被替换后旧请求失效，新目录须使用 Work 重新签发的范围', t => {
  const dir=mkdtempSync(join(realpathSync(tmpdir()),'kb-scope-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'project');mkdirSync(path);
  const roots=pinWorkProjects([{id:'old',path}]);
  renameSync(path,path+'-old');mkdirSync(path);
  assert.throws(()=>assertWorkPath(path,roots),/加入 Work/);
  assert.doesNotThrow(()=>assertWorkPath(path,pinWorkProjects([{id:'new',path}])));
});
