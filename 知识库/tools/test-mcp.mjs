import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fixture } from '../tests/fixtures.mjs';
const host=process.env.WORK_SOURCE;
if(!host)throw Error('请指定 WORK_SOURCE');
const f=fixture();
try {
 const overlay=join(f.root,'overlay.json');
 writeFileSync(overlay,JSON.stringify({Replace:{[join(host,'internal/backend/knowledge_mcp_integration_test.go')]:resolve(import.meta.dirname,'../tests/host_integration.go')}}));
 execFileSync('go',['test','-overlay',overlay,'-mod=readonly','-run','^TestKnowledgeBaseInstalledWorker$','-count=1','-v','./internal/backend'],{cwd:host,stdio:'inherit',timeout:120000,env:{...process.env,KB_HOME:f.home,KB_PLUGIN_TEST_DIR:resolve(import.meta.dirname,'../dist/knowledge-base')}});
}finally{f.cleanup();}
