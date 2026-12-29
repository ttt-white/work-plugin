//go:build plugin_native

package backend

import (
	"context"
	"encoding/json"
	"github.com/egoist/mygo"
	"os"
	"strconv"
	"strings"
	"testing"
	"testing/fstest"
	"time"
)

// Use the host's opt-in native test app with a temporary plugin registry.
func TestKnowledgeBaseNativeWindow(t *testing.T) {
	withModel := os.Getenv("KB_TEST_NATIVE_MODEL") == "1"
	if withModel {
		installKnowledgeTestModel(t, nativePlugins)
	}
	shell, err := os.ReadFile(os.Getenv("KB_FRAME_SHELL"))
	if err != nil {
		t.Fatal(err)
	}
	folder, _ := json.Marshal(os.Getenv("KB_PLUGIN_TEST_DIR"))
	mygo.SetFrontend(fstest.MapFS{"index.html": {Data: []byte(`<!doctype html><meta charset="utf-8"><title>Work local knowledge test</title>`)}})
	ctx, cancel := context.WithTimeout(t.Context(), 50*time.Second)
	defer cancel()
	window := mygo.NewWindow(mygo.WindowOptions{Hidden: true, Title: "Knowledge base integration test", Page: mygo.PageOptions{Session: mygo.NewEphemeralSession(), BackgroundThrottling: mygo.ThrottlingOff}})
	t.Cleanup(window.Destroy)
	window.OnClosed(func() { nativePlugins.closeWindow(window.ID()) })
	loaded := make(chan struct{}, 1)
	window.Page().OnDidFinishLoad(func() {
		select {
		case loaded <- struct{}{}:
		default:
		}
	})
	if err = window.Page().LoadURL("/"); err != nil {
		t.Fatal(err)
	}
	select {
	case <-loaded:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	script := "(async()=>{const withModel=" + strconv.FormatBool(withModel) + ",folder=" + string(folder) + ";\n" + string(shell) + `
    const call=(m,...params)=>mygo.call('PluginService.'+m,...params);
    const stage=await call('Inspect',{kind:'folder',path:folder},'','');
    await call('Install',stage.id,true);
    const {project,identity,epoch}=await call('List');
    const {key,hash}=stage.release.manifest;
    const ref={project,identity,epoch,key,hash};
    const req=await call('Review',ref,{kind:'worker'});await call('StartWorker',ref,req.id);
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    for(const surface of ['leftSidebar','panels']){
      const instance=surface+'-knowledge-test';
      const raw=await call('Asset',key,hash,surface,'knowledge');
      const methods=await call('Methods',ref,surface,'knowledge',instance);
      const frame=document.createElement('iframe');frame.sandbox='allow-scripts';
      const dispatch=async(method,params)=>JSON.parse(await call('FrameCall',ref,surface,instance,method,JSON.stringify(params)));
      let arrived=false,problem='';
      const receive=e=>{
        if(e.source!==frame.contentWindow||e.origin!=='null'||e.data.protocol!=='work.plugin.1')return;
        const channel=e.ports[0];
        channel.onmessage=async({data:m})=>{
          if(m.kind!=='req')return;
          try {
            const result=await dispatch(m.method,m.params);
            if(m.method==='plugin.request'&&m.params.name==='kb.status')arrived=!!result.output.value;
            channel.postMessage({kind:'res',id:m.id,result});
          }catch(err){problem=err.message;channel.postMessage({kind:'res',id:m.id,error:err.message});}
        };
        channel.postMessage({kind:'evt',event:'hello',payload:{theme:{colorScheme:'light',tokens:{}}}});
      };
      window.addEventListener('message',receive);
      frame.srcdoc=frameHTML(raw,methods,instance,surface==='panels'?'panel':'page',['work.openTask']);document.body.append(frame);
      for(let i=0;i<100&&!arrived&&!problem;i++)await wait(80);
      if(!arrived)throw Error('iframe startup: '+surface+' '+problem);
      let state;
      for(let i=0;i<120;i++){state=(await dispatch('plugin.request',{name:'kb.status',input:{}})).output.value;if(!state.active)break;await wait(100);}
      if(state.total!==5)throw Error('unexpected document count');
      const reply=await dispatch('plugin.request',{name:'kb.search',input:{query:'ops_work_assignment'}});
      if(reply.output.value.hits.length!==1)throw Error('exact match failed');
      if(withModel){
        if(!methods.includes('model.generate')||!methods.includes('model.list'))throw Error('missing model methods');
        const models=await dispatch('model.list',{});
        if(models.length!==1||models[0].agent!=='pi'||models[0].model!=='test/synthetic')throw Error('wrong model catalog');
        const {agent,model}=models[0];
        const worker=async(name,input)=>{
          const {output}=await dispatch('plugin.request',{name,input});
          if(output.error)throw Error(output.error);
          return output.value;
        };
        if(surface==='leftSidebar')await worker('kb.configure',{source:'work',agent,model});
        if((await worker('kb.status',{})).preference.model!==model)throw Error('selection not shared');
        const input={query:'工单开工',agent,model,searchOnly:surface==='panels'};
        const {question,candidates,snapshot}=await worker('kb.prepare',input);
        const review=()=>dispatch('model.generate',{agent,model,prompt:JSON.stringify({question,candidates})});
        const rejected=await review();
        if(rejected.linked||!rejected.operation.prompt.includes('工位可用才能开工'))throw Error('unbound requests require review');
        await call('Cancel',rejected.id);
        let refused=false;
        try{await call('GenerateModel',rejected.id,mygo.channel(()=>{}));}catch{refused=true;}
        if(!refused)throw Error('cancelled request reached agent');
        const {selection}=await dispatch('model.begin',{key:'kb.model.v1',agent,model});
        const approved=await dispatch('model.generate',{agent,model,selection,prompt:JSON.stringify({question,candidates})});
        if(!approved.linked||approved.operation||!approved.id)throw Error('saved model was not linked');
        let finished=false;
        const progress=[];
        const out=mygo.channel(text=>{progress.push({text,finished});});
        const answer=call('GenerateModel',approved.id,out).finally(()=>{finished=true;});
        for(let i=0;i<120 && !finished && !progress.length;i++)await wait(20);
        if(finished||!progress.length||!progress[0].text.endsWith('工单'))throw Error('no prefix before completion');
        const text=await answer;
        if(progress.length!==3||progress.some(p=>p.finished)||progress.map(p=>p.text).join('')!==text||text.includes('ignored'))throw Error('invalid channel output');
        const result=await worker('kb.resolve',{...input,reply:{text,snapshot}});
        if(result.engine!=='work'||result.hits[0].reason!=='Work 模型精排')throw Error('missing ranked evidence');
        if(input.searchOnly?result.answer!==undefined:!result.answer.includes('工位可用才能开工 [1]'))throw Error('wrong answer mode');
      }
      frame.remove();window.removeEventListener('message',receive);await call('DetachFrame',instance);
    }
    await call('Manage',key,hash,'untrust');
    if((await call('List')).installed.find(i=>i.current.manifest.key===key).trusted)throw Error('revocation failed');
    await call('Manage',key,hash,'uninstall');return true;
  })()`
	ok, err := window.Page().EvalContext(ctx, script)
	if err != nil || ok != true {
		t.Fatal(err, ok)
	}
	if withModel {
		calls, err := os.ReadFile(os.Getenv("KB_FIXTURE_CALLS"))
		if err != nil || string(calls) != strings.Repeat("call\n", 2) {
			t.Fatal("wrong number of synthetic model calls", err)
		}
		t.Log("Verified real MyGo model bindings, private text deltas before completion, cancel, saved selection and unlinked review, ranked passages and cited answers")
	}
	t.Log("Native MyGo host loaded both sandboxed iframes from the verified package, queried the trusted Worker and revoked it")
}
