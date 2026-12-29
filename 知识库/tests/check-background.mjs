import {execFileSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import {fixture} from './fixtures.mjs';
import {parseHost} from '../tools/host.mjs';
const host=process.env.WORK_SOURCE||resolve(import.meta.dirname,'../../../应用/chat');
const plugin=resolve(import.meta.dirname,'../dist/knowledge-base');
parseHost(plugin);
const f=fixture();
try{
 const overlay=join(f.root,'knowledge.json');
 writeFileSync(overlay,JSON.stringify({Replace:{[join(host,'internal/backend/knowledge_integration_test.go')]:join(import.meta.dirname,'host_integration.go')}}));
 execFileSync('go',['test','-overlay',overlay,'-mod=readonly','-run','^TestKnowledgeBaseInstalledWorker$','-count=1','-v','./internal/backend'],{cwd:host,env:{...process.env,KB_PLUGIN_TEST_DIR:plugin,KB_HOME:f.home,GOPROXY:'off'},stdio:'inherit'});
}finally{f.cleanup();}
