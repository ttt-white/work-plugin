//go:build plugin_native

package backend

import (
	"context"
	"encoding/json"
	"github.com/egoist/mygo"
	"os"
	"testing"
	"testing/fstest"
	"time"
)

// Use the host's opt-in native test app with a temporary plugin registry.
func TestKnowledgeBaseNativeWindow(t *testing.T) {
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
	script := "(async()=>{const folder=" + string(folder) + ";\n" + string(shell) + `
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
	t.Log("Native MyGo host loaded both sandboxed iframes from the verified package, queried the trusted Worker and revoked it")
}
