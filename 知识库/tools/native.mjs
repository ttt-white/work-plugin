import { existsSync,realpathSync,writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { homedir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { fixture } from '../tests/fixtures.mjs';
import { frameScript } from '../tests/bridge.mjs';
const host=realpathSync(process.env.WORK_SOURCE||join(homedir(),'Desktop/应用/chat'));
const f=fixture();
try {
  const overlay=join(f.root,'overlay.json');
  const shell=join(f.root,'shell.js');
  writeFileSync(shell,frameScript().replace('export function frameHTML','function frameHTML'));
  const withModel=existsSync(join(host,'internal/backend/plugin_knowledge.go'));
  writeFileSync(overlay,JSON.stringify({Replace:{
    [join(host,'internal/backend/knowledge_window_test.go')]:resolve(import.meta.dirname,'../tests/host_native.go'),
    [join(host,'internal/backend/knowledge_model_fixture_test.go')]:resolve(import.meta.dirname,'../tests/model_fixture.go'),
  }}));
  execFileSync('go',['test','-tags','plugin_native','-overlay',overlay,'-mod=readonly','-run','^TestKnowledgeBaseNativeWindow$','-count=1','-v','./internal/backend'],{
    cwd:host,env:{...process.env,KB_PLUGIN_TEST_DIR:resolve(import.meta.dirname,'../dist/knowledge-base'),KB_FRAME_SHELL:shell,KB_HOME:f.home,KB_TEST_NATIVE_MODEL:withModel?'1':'',GOPROXY:'off',WORK_PLUGIN_DIST:''},stdio:'inherit',timeout:150000});
}finally{f.cleanup();}
