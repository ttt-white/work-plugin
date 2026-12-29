import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { guideFile,guideText } from '../tests/procedure-fixture.mjs';
import { fixture } from '../tests/fixtures.mjs';

const host=realpathSync(process.env.WORK_SOURCE||join(homedir(),'Desktop/应用/chat'));
if(!existsSync(join(host,'internal/backend/plugin_model.go'))||!existsSync(join(process.env.KB_WORK_DIST||join(host,'dist'),'index.html')))
  throw Error('请将 WORK_SOURCE 指向已接入通用模型接口、已构建前端的 Work 源码目录。');
const f=fixture();
try {
  f.write(guideFile,guideText);
  const overlay=join(f.root,'overlay.json');
  writeFileSync(overlay,JSON.stringify({Replace:{
    [join(host,'internal/backend/knowledge_window_model_test.go')]:resolve(import.meta.dirname,'../tests/host_model.go'),
    [join(host,'internal/backend/knowledge_model_fixture_test.go')]:resolve(import.meta.dirname,'../tests/model_fixture.go'),
  }}));
  execFileSync('go',['test','-overlay',overlay,'-mod=readonly','-run','^Test(PluginModel.*|KnowledgeWindowModel)$','-count=1','-v','./internal/backend'],{
    cwd:host,stdio:'inherit',timeout:180000,env:{...process.env,WORK_SOURCE:host,KB_HOME:f.home,GOPROXY:'off',
      KB_PLUGIN_TEST_DIR:resolve(import.meta.dirname,'../dist/knowledge-base'),KB_MODEL_BROWSER:resolve(import.meta.dirname,'../tests/work-model-window.mjs')},
  });
} finally { f.cleanup(); }
