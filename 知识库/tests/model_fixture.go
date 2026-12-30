package backend

import (
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

// Install only in the temporary Work test service. The synthetic agent checks
// the isolation flags and records exactly what the host sent to the process.
func installKnowledgeTestModel(t *testing.T, s *PluginService) string {
	t.Helper()
	bin := t.TempDir()
	agent := filepath.Join(bin, "pi")
	stub := `#!/usr/bin/env node
const fs = require('node:fs');
const rl = require('node:readline').createInterface({input:process.stdin});
const send = event => console.log(JSON.stringify(event));
const chunk = delta => send({type:'message_update',assistantMessageEvent:{type:'text_delta',delta}});
const flags = process.argv.slice(2);
for(const flag of ['--no-session','--no-tools','--no-mcp','--no-extensions','--no-context-files','--no-skills','--no-prompt-templates']){
  if(!flags.includes(flag))process.exit(2);
}
if(!/work-plugin-model-/.test(process.cwd()))process.exit(3);
let ready=false;
rl.on('line',async row=>{
  const msg=JSON.parse(row);
  if(msg.type==='set_model'&&msg.provider==='test'&&msg.modelId==='synthetic'){
    ready=true;
    send({type:'response',command:'set_model',success:true});
    return;
  }
  if(!ready||msg.type!=='prompt')process.exit(4);
  fs.writeFileSync(process.env.KB_FIXTURE_PROMPT,msg.message);
  fs.appendFileSync(process.env.KB_FIXTURE_CALLS,'call\n');
  send({type:'message_update',assistantMessageEvent:{type:'thinking_delta',delta:'ignored'}});
  const facts=JSON.parse(msg.message.split('\n').at(-1));
  const match=part=>{
    const candidate=facts.candidates.find(c=>c.lines.some(l=>l.includes(part)));
    const line=candidate.lines.findIndex(l=>l.includes(part))+1;
    return {id:candidate.id,line,text:candidate.lines[line-1]};
  };
  const flow=/流程|步骤/.test(facts.question);
  const first=match(flow?'通行管理':'工位可用才能开工');
  const head=(flow?'先核对园区和人员，进入通行管理创建入场申请。':'工单开工前，工位可用才能开工。')+' ['+first.id+']\n';
  const suffix=flow?['选择可用园区','登记','保存信息','点击提交','通行记录'].map((part,i)=>{const row=match(part);return (i+1)+'. '+row.text.replace(/^\d+[.、]\s*/, '')+' ['+row.id+']';}).join('\n'):'再核对指派工位和工单状态。 ['+first.id+']';
  const data=msg.message.includes('只做检索')?JSON.stringify({matches:[first],terms:[]}):head+suffix;
  const split=msg.message.includes('只做检索')?data.length:head.length;
  chunk(data.slice(0,split));
  const gate=process.env.KB_FIXTURE_GATE;
  if(gate&&!msg.message.includes('只做检索')){
    for(let n=0;!fs.existsSync(gate);n++){
      if(n>1000)process.exit(5);
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    fs.unlinkSync(gate);
  }else await new Promise(resolve=>setTimeout(resolve,300));
  chunk(data.slice(split,-2));
  chunk(data.slice(-2));
  send({type:'message_end',message:{role:'assistant',stopReason:'stop',content:[{type:'text',text:data}]}});
  send({type:'agent_end'});
});
`
	if err := os.WriteFile(agent, []byte(stub), 0700); err != nil {
		t.Fatal(err)
	}
	t.Setenv("KB_FIXTURE_PROMPT", filepath.Join(bin, "prompt"))
	t.Setenv("KB_FIXTURE_CALLS", filepath.Join(bin, "calls"))
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	if path, err := exec.LookPath("pi"); err != nil || path != agent {
		t.Fatal("test agent not isolated")
	}
	s.app.Models.mu.Lock()
	defer s.app.Models.mu.Unlock()
	s.app.Models.Models = []Model{{Agent: "pi", Value: "test/synthetic", Label: "测试模型", Default: true}}
	return bin
}
