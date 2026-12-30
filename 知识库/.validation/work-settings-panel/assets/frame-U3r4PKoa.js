import{r as e}from"./rolldown-runtime-BLXQ4ufn.js";import{$p as t,Cl as n,Eo as r,Fa as i,Fi as a,Fu as o,Gl as s,Hl as c,Lp as l,Mu as u,Ni as d,Pc as f,Pi as p,Ul as m,Vl as h,Wl as g,Yd as _,_a as v,ci as y,df as b,fm as x,ga as S,gu as C,hm as ee,hu as te,ka as ne,oi as re,ou as ie,ru as ae,td as w,uu as oe,vf as T,wl as se,wu as E,zl as D}from"./index-DBgDWf6D.js";import{r as O}from"./debug-events-CdNbcUhF.js";import{a as k,c as ce,i as le,l as ue,o as de,r as A,s as et,t as tt}from"./page-lifecycle-BQFXY_JY.js";import{t as j}from"./app-window-FXTleT3n.js";import{t as nt}from"./model-picker-C_VTKfCV.js";var M=e(t(),1),N=e(_(),1),P=[`deepseek`,`gpt-5`,`gpt-6`,`qwen2.5-vl`,`qwen3-vl`,`qwen3.5`,`qwen3.6`,`qwen4`,`qwen3`,`vlm-ui-tars-doubao-1.5`,`vlm-ui-tars-doubao`,`vlm-ui-tars`,`doubao-vision`,`doubao-seed`,`gemini`,`kimi3`,`kimi`,`auto-glm-multilingual`,`auto-glm`,`glm-v`,`step`,`xiaomi-mimo`,`ant-ling`,`tencent-hy`,`muse-ember`];function rt({pending:{data:e,finish:t},scope:n,manifest:r}){let[a,o]=M.useState({protocol:`openai-chat`,family:P[0]}),[l,u]=M.useState(``),d=`webTicket`in e?e.review:null,f=d?.form===`model`,p=d?.form===`login`,_=p?!!a.username?.trim()&&!!a.password:!f||!!a.baseURL?.trim()&&!!a.name?.trim()&&!!a.key?.trim();function v(e,t,n=!1){return N.jsxs(`div`,{className:`grid gap-1`,children:[N.jsx(`span`,{className:`text-xs font-medium`,children:t}),N.jsx(i,{"aria-label":t,type:n?`password`:`text`,value:a[e]??``,spellCheck:!1,autoComplete:n?`new-password`:`off`,onChange:t=>o({...a,[e]:t.target.value})})]})}return N.jsx(D,{open:!0,onOpenChange:e=>{e||t()},children:N.jsxs(h,{"data-plugin-review":`web`,className:`plugin-security-chrome scrollbar-sleek max-h-[90dvh] max-w-2xl gap-4 overflow-y-auto`,children:[N.jsxs(g,{children:[N.jsxs(s,{className:`flex items-center gap-2 pr-6 text-base font-semibold`,children:[N.jsx(b,{className:`size-4`}),d?.title??`查看网页测试录屏`]}),N.jsxs(c,{className:`text-muted-foreground text-xs leading-5 wrap-anywhere`,children:[r.name,` · `,r.key,` · `,r.version,N.jsx(`br`,{}),n.project]})]}),d&&N.jsx(`pre`,{className:`scrollbar-sleek bg-muted max-h-[48dvh] overflow-auto rounded-lg p-3 font-mono text-xs leading-5 wrap-anywhere whitespace-pre-wrap`,dir:`ltr`,children:d.detail}),p&&N.jsxs(N.Fragment,{children:[v(`username`,`账号`),v(`password`,`密码`,!0)]}),f&&N.jsxs(N.Fragment,{children:[v(`baseURL`,`模型服务地址`),v(`name`,`模型 ID`),N.jsxs(`div`,{className:`grid gap-2 sm:grid-cols-2`,children:[N.jsx(ne,{label:`服务协议`,value:a.protocol,options:{"openai-chat":`OpenAI 兼容`,"openai-responses":`Responses`},change:e=>o({...a,protocol:e,...e===`openai-responses`?{family:`gpt-5`}:{}})}),N.jsx(ne,{label:`模型类型`,value:a.family,options:P.filter(e=>a.protocol!==`openai-responses`||[`gpt-5`,`gpt-6`].includes(e)).map(e=>({value:e,label:e})),change:e=>o({...a,family:e})})]}),v(`key`,`API 密钥`,!0)]}),f&&N.jsx(`p`,{className:`text-muted-foreground text-xs`,children:`模型密钥仅交给本机安全存储，插件无法读取。`}),`webMedia`in e&&N.jsxs(N.Fragment,{children:[N.jsx(`video`,{controls:!0,preload:`metadata`,className:`max-h-[58dvh] w-full rounded-lg`,src:e.webMedia,onLoadedMetadata:t=>{let n=t.currentTarget;e.offsetMs>0&&n.duration>e.offsetMs/1e3?n.currentTime=e.offsetMs/1e3:e.offsetMs>0&&u(`无法定位所选步骤，录屏将从头开始。`)},onError:()=>u(`当前系统无法播放这份录屏，仍可查看步骤与截图。`)}),l&&N.jsx(`p`,{className:`text-muted-foreground text-xs`,children:l})]}),N.jsxs(m,{children:[N.jsx(w,{size:`sm`,variant:`outline`,onClick:()=>t(),children:d?`取消`:`关闭`}),d&&N.jsxs(w,{size:`sm`,disabled:!_,onClick:()=>t(f||p?a:{}),children:[`确认`,d.title.replace(/^确认/,``)]})]})]})})}function it(e,t,n){let[r,i]=M.useState(),a=M.useRef(void 0),{snapshot:o}=oe(),s=C(o).find(e=>e.current.manifest.key===t.key&&e.current.manifest.hash===t.hash),c=!!s&&o?.epoch===t.epoch&&o.identity===t.identity&&o.project===t.project&&n.capabilities.some(e=>[`testing:trial`,`testing:web`].includes(e)),l=c&&E(s,t,n.capabilities.includes(`testing:web`)?`testing:web`:`testing:trial`),u=c&&n.capabilities.includes(`workspace:read`)&&!E(s,t,`workspace:read`),d=M.useCallback(()=>a.current?.finish(),[]);M.useEffect(()=>{let e=()=>{document.hidden&&d()};return document.addEventListener(`visibilitychange`,e),()=>{document.removeEventListener(`visibilitychange`,e),d()}},[d]),M.useEffect(()=>{r&&(e&&l||d())},[r,l,d,e]);let f=M.useCallback(async(e,t,n,r,o)=>{if(!r||typeof r!=`object`||!(`webMedia`in r||`webTicket`in r))return r;let s=r;if(!o()||a.current||`webMedia`in s&&n!==`testing.replay.openVideo`)throw Error(`审阅已失效或已有待确认操作`);let c=await new Promise(e=>{let t={data:s,finish:r=>{a.current===t&&(window.clearTimeout(n),a.current=void 0,i(void 0),e(r))}},n=window.setTimeout(()=>t.finish(),`webMedia`in s?18e5:175e3);a.current=t,i(t)});if(`webMedia`in s)return{opened:!0};let l=c!==void 0&&o(),u=JSON.stringify({ticket:s.webTicket,allow:l,...l&&s.review.form?{private:c}:{}}),d=await x.frameCall(e,`leftSidebar`,t,`work.reviewWebTest`,u);if(!l||!o())throw Error(`网页测试审阅已取消`);return JSON.parse(d)},[]);return{access:u?`workspace`:l?`granted`:`trial`,review:f,dismiss:d,dialog:r&&N.jsx(rt,{pending:r,scope:t,manifest:n},`webMedia`in r.data?`media`:r.data.webTicket)}}var at=`// Orca 6a8f7575584 · Copyright (c) 2026 Lovecast Inc. · MIT, see ./LICENSE

  function start() {
    if (helloSeen && latest) starting.splice(0).forEach(function (resolve) { resolve(latest) })
  }
  // Resolves with the latest document once hello brought theme and locale.
  function whenStarted() {
    return helloSeen && latest ? Promise.resolve(latest) : new Promise(function (resolve) { starting.push(resolve) })
  }
  function applyEdit(edit) {
    var base = edit && edit.baseVersion
    var content = edit && edit.content ? Object.assign({}, edit.content) : null
    // Copied: the caller may reuse its buffer, and get() must keep what Orca accepted.
    if (content && content.bytes instanceof ArrayBuffer) content.bytes = content.bytes.slice(0)
    return call(C.editor.applyEdit, edit).then(function (result) {
      // Accepted edits keep their version, so get() takes the content without a new version.
      if (latest && content && latest.version === base) {
        latest = Object.freeze(Object.assign({}, latest, { content: Object.freeze(content) }))
      }
      return result
    })
  }
  // Once: the editor asked for its document, so plugin shot knows it is wired.
  var documentSubscribed = false
  function markDocumentSubscribed() {
    if (!documentSubscribed) { documentSubscribed = true; post({ kind: 'evt', event: E.editorSubscribed }) }
  }
  if (C.surface === 'editor') {
    work.document = Object.freeze({
      get: function () {
        markDocumentSubscribed()
        return latest ? Promise.resolve(latest) : new Promise(function (resolve) { waiting.push(resolve) })
      },
      // Why replay: editors often subscribe after their bundle loads, when the first document is in.
      onDidChange: function (fn) {
        markDocumentSubscribed()
        var subscription = on(E.editorDocument, fn)
        var current = latest
        var live = true
        if (current) Promise.resolve().then(function () { if (live && latest === current) fn(current) })
        return Object.freeze({ dispose: function () { live = false; subscription.dispose() } })
      },
      applyEdit: applyEdit,
      session: documentSession,
      getViewState: function () { return viewState },
      // Why JSON text on the wire: the host keeps it as is, and one length rule holds on both sides.
      setViewState: function (state) {
        var json = state == null ? 'null' : JSON.stringify(state, function (key, value) {
          // JSON would store these as null, which silently forgets the view.
          if (typeof value === 'number' && !isFinite(value)) throw new TypeError('view state must be JSON, got ' + value)
          return value
        })
        if (json === undefined) throw new TypeError('view state must be JSON')
        // Refused here, before it is kept, so getViewState never shows a view Orca would drop.
        if (json.length > C.viewStateMaxChars) throw new RangeError('view state is over ' + C.viewStateMaxChars + ' characters of JSON')
        viewState = JSON.parse(json)
        post({ kind: 'evt', event: E.editorViewState, payload: viewState === null ? null : json })
      }
    })
  }
  function sameContent(a, b) {
    if (!a || !b || a.kind !== b.kind) return false
    if (a.kind === 'text') return a.text === b.text
    if (!(a.bytes instanceof ArrayBuffer) || !(b.bytes instanceof ArrayBuffer)) return false
    if (a.bytes.byteLength !== b.bytes.byteLength) return false
    var x = new Uint8Array(a.bytes), y = new Uint8Array(b.bytes)
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
    return true
  }
  function decodeText(content) {
    if (content.kind !== 'text') throw new TypeError('a bytes document needs session decode and encode')
    return content.text
  }
  function encodeText(value) { return { kind: 'text', text: String(value) } }
  function documentSession(options) {
    var o = options || {}
    var decode = typeof o.decode === 'function' ? o.decode : decodeText
    var encode = typeof o.encode === 'function' ? o.encode : encodeText
    var merge = typeof o.merge === 'function' ? o.merge : null
    // Why 250: the host takes 60 edits per 10 s, and typing must stay under that.
    var debounceMs = typeof o.debounceMs === 'number' && o.debounceMs >= 0 ? o.debounceMs : 250
    markDocumentSubscribed()
    return whenStarted().then(function (first) {
      var doc = first
      var base = decode(first.content)
      var baseContent = first.content
      var baseVersion = first.version
      var value = base
      var dirty = false
      // Bumped by change() only, so a reused object or buffer still counts as a new change.
      var generation = 0
      var sentGeneration = 0
      // Bumped when a conflict drops the draft for the outside document; a waiting flush rejects.
      var discards = 0
      var inFlight = null
      var timer = null
      var disposed = false
      var replaced = new Set()
      function emitReplace(next) {
        Array.from(replaced).forEach(function (fn) {
          try { fn(next) } catch (e) { console.error(e) }
        })
      }
      function clearTimer() { if (timer !== null) { clearTimeout(timer); timer = null } }
      function rebase(next) {
        doc = next
        base = decode(next.content)
        baseContent = next.content
        baseVersion = next.version
        return base
      }
      function refused(error) {
        if (disposed || !error || error.code !== 'conflict' || doc.version === baseVersion) throw error
        var previous = base
        var mine = value
        var outside = rebase(doc)
        // Without merge the outside document wins: an agent's write must never be lost silently.
        if (!merge) {
          value = outside
          dirty = false
          discards += 1
          emitReplace(outside)
          throw error
        }
        value = merge(previous, outside, mine)
        emitReplace(value)
        return send()
      }
      function snapshot(content) {
        return content && content.bytes instanceof ArrayBuffer
          ? { kind: content.kind, bytes: content.bytes.slice(0) }
          : content
      }
      // One edit in flight at a time: every send waits for the last to settle.
      function send() {
        clearTimer()
        if (disposed) return Promise.resolve()
        var sent = value
        var content
        try { content = snapshot(encode(sent)) } catch (e) { return Promise.reject(e) }
        sentGeneration = generation
        var mine = sentGeneration
        var attempt = applyEdit({ baseVersion: baseVersion, content: content }).then(function () {
          // Decoded from the sent snapshot, so a reused value buffer cannot change merge's base.
          base = decode(content)
          baseContent = content
          if (generation === mine) dirty = false
        }, refused)
        inFlight = attempt
        attempt.then(settled, settled)
        function settled() {
          if (inFlight === attempt) inFlight = null
          if (!disposed && dirty && generation !== sentGeneration && timer === null && inFlight === null) {
            send().catch(function () {})
          }
        }
        return attempt
      }
      // Settles once every change so far is accepted, or refused with nothing newer to send.
      function flush() {
        clearTimer()
        if (disposed) return Promise.resolve()
        var current = inFlight || (dirty && !doc.readOnly ? send() : null)
        if (!current) return Promise.resolve()
        var waited = sentGeneration
        var discarded = discards
        // Keeps draining: a change made while this edit was in flight must commit too.
        return current.then(function () {
          return generation !== waited ? flush() : undefined
        }, function (error) {
          if (!disposed && generation !== waited && discards === discarded) return flush()
          throw error
        })
      }
      var documents = on(E.editorDocument, function (next) {
        if (disposed || next.version === doc.version) return
        // A disk change under the tab's unsaved edits: merge it with them and send the result.
        // Nothing moves unless the merge succeeds, so a later edit never acknowledges a failed one.
        if (next.ancestor && merge) {
          var merged
          try {
            merged = merge(decode(next.ancestor), decode(next.content), value)
          } catch (error) {
            console.error(error)
            return
          }
          rebase(next)
          value = merged
          dirty = true
          generation += 1
          emitReplace(value)
          if (!inFlight) send().catch(function () {})
          return
        }
        doc = next
        // Unaccepted work waits for its edit's conflict, where merge runs.
        if (dirty || inFlight) return
        if (sameContent(next.content, baseContent)) { baseVersion = next.version; return }
        value = rebase(next)
        emitReplace(value)
      })
      // Orca drains its held edits during a save, so waiting here fits its deadline.
      var flushes = on(C.editor.flush, function () {
        return disposed || doc.readOnly ? undefined : flush()
      })
      // Orca then hands this session disk changes made under unsaved edits, instead of a banner.
      if (merge) post({ kind: 'evt', event: E.editorMerges, payload: {} })
      return Object.freeze({
        get value() { return value },
        get readOnly() { return doc.readOnly },
        change: function (next) {
          if (disposed || doc.readOnly) return
          value = next
          generation += 1
          dirty = true
          clearTimer()
          timer = setTimeout(function () {
            timer = null
            if (!inFlight) send().catch(function () {})
          }, debounceMs)
        },
        flush: function () { return flush().then(function () {}) },
        onReplace: function (fn) {
          if (typeof fn !== 'function') throw new TypeError('onReplace needs a handler')
          var entry = function (next) { fn(next) }
          replaced.add(entry)
          return Object.freeze({ dispose: function () { replaced.delete(entry) } })
        },
        dispose: function () {
          disposed = true
          clearTimer()
          documents.dispose()
          flushes.dispose()
          replaced.clear()
        }
      })
    })
  }
`,ot=String.raw`
(function(C){
  'use strict';
  for(const name of ['RTCPeerConnection','webkitRTCPeerConnection','open']){
    try{Object.defineProperty(window,name,{value:undefined,writable:false,configurable:false})}catch{}
  }
  window.navigation?.addEventListener('navigate',e=>{if(e.cancelable)e.preventDefault()});
  window.addEventListener('click',e=>{if(e.target?.closest?.('a[href]'))e.preventDefault()},true);
  window.addEventListener('submit',e=>e.preventDefault(),true);
  const channel=new MessageChannel(),port=channel.port1;
  const listeners=new Map(),pending=new Map(),subscriptions=new Set();
  const E={editorDocument:'editor.document',editorMerges:'editor.merges',editorSubscribed:'editor.subscribed',editorViewState:'editor.viewState'};
  let seq=0,helloSeen=false,latest=null,viewState=null;
  const waiting=[],starting=[];
  function on(name,fn){
    if(typeof fn!=='function')throw new TypeError('invalid listener');
    const rows=listeners.get(name)||new Set();rows.add(fn);listeners.set(name,rows);
    if(['workspace.changed','agent.status.changed','editor.typography.changed'].includes(name)&&!subscriptions.has(name)){
      subscriptions.add(name);
      void call('events.subscribe',{event:name}).catch(()=>subscriptions.delete(name));
    }
    return Object.freeze({dispose:()=>rows.delete(fn)});
  }
  async function emit(name,payload){await Promise.all(Array.from(listeners.get(name)||[],fn=>fn(payload)))}
  function post(message){port.postMessage({...message,context:C.nonce})}
  function has(method){return C.methods.includes(method)||C.panelMethods.includes(method)}
  // A linked model can start once during the actual submit gesture. Do not
  // carry the browser's activation window over to timers or background work.
  let submitEvent=null;
  const submit=e=>{
    if(!e.isTrusted||e.isComposing||e.repeat||(e.type==='keydown'&&e.key!=='Enter'))return;
    submitEvent=e;
    setTimeout(()=>{if(submitEvent===e)submitEvent=null},0);
  };
  window.addEventListener('click',submit,true);
  window.addEventListener('keydown',submit,true);
  function call(method,params={},opts={}){
    if(!has(method))return Promise.reject(new Error('Unsupported method '+method));
    if(opts?.signal?.aborted||pending.size>=32)return Promise.reject(new Error('Cancelled or busy'));
    if(method==='model.begin'||method==='model.pick'||method==='project.select'||method==='directory.select'||method==='directory.remove'){
      if(!submitEvent?.eventPhase)return Promise.reject(new Error('请在插件面板中主动操作'));
      submitEvent=null;
    }
    const id=++seq;
    return new Promise((ok,fail)=>{
      const cancel=error=>{
        if(method==='model.generate'||method==='model.pick')post({kind:'evt',event:'model.cancel',id});
        done({error});
      };
      const stop=()=>cancel('Cancelled');
      const timeout=setTimeout(()=>cancel('Host timed out'),method==='model.generate'||method==='model.pick'||method==='project.select'||method==='directory.select'||method==='directory.remove'||method==='worklog.generate'||method==='worklog.export'||method==='testing.desktop.select'||method.startsWith('testing.')?300000:method==='plugin.request'?125000:30000);
      function done(reply){
        pending.delete(id);clearTimeout(timeout);opts?.signal?.removeEventListener('abort',stop);
        if(reply.error)fail(new Error(reply.error));else ok(reply.result);
      }
      if(method==='model.generate' && typeof opts?.onDelta==='function')done.delta=opts.onDelta;
      pending.set(id,done);opts?.signal?.addEventListener('abort',stop,{once:true});
      try{post({kind:'req',id,method,params})}catch(e){done({error:e.message})}
    });
  }
  let visible=true, savedState=C.state, changed=false, stateTimer=0, scroll=C.scroll;
  const flushState=()=>{
    if(!stateTimer)return;
    clearTimeout(stateTimer);stateTimer=0;
    // Scroll notifications must not repeatedly copy large drafts across the port.
    post({kind:'evt',event:'page.state',data:changed?savedState:undefined,scroll});
    changed=false;
  };
  const queueState=()=>{if(!stateTimer)stateTimer=setTimeout(flushState,120)};
  const pageState=C.pageMemory ? Object.freeze({
    get:()=>JSON.parse(savedState),
    set(value){
      const text=JSON.stringify(value);
      if(!text || text.length>C.maxState)throw new Error('菜单临时状态过大');
      if(text!==savedState){savedState=text;changed=true;queueState()}
    }
  }) : null;
  function restoreScroll(){
    if(!pageState || !scroll || !visible || scrollY===scroll)return;
    // An async UI can mount after the load event. Stop trying when the user
    // scrolls, the view is hidden, or the original position is reachable.
    const target=scroll;
    const restore=()=>{
      if(!visible || scroll!==target || scrollY===target)return true;
      if(document.documentElement.scrollHeight-innerHeight<target)return false;
      window.scrollTo(0,target);
      return true;
    };
    if(restore())return;
    const observer=new ResizeObserver(()=>{if(restore())stop()});
    const timer=setTimeout(stop,2000);
    function stop(){clearTimeout(timer);observer.disconnect()}
    observer.observe(document.body);
  }
  if(pageState){
    window.addEventListener('scroll',()=>{
      // Chromium can report a spurious zero when the parent hides the iframe,
      // before the visibility notification reaches this port.
      if(!visible || scroll===scrollY || (!scrollY && !document.body?.scrollHeight))return;
      scroll=scrollY;queueState();
    },{passive:true});
    if(scroll>0) window.addEventListener('load',()=>requestAnimationFrame(restoreScroll),{once:true});
  }
  const work={api:Object.freeze(C.api),locale:'zh-CN',surface:C.surface,on,
    get visible(){return visible},...(pageState?{pageState}:{}),
    host:Object.freeze({call,has,get reviewsTestRuns(){
      return C.surface==='page'&&C.methods.includes('testing.runs.start')&&
        ['testing.trial.status','testing.desktop.select','testing.api.debug','testing.capture.start'].some(m=>C.methods.includes(m));
    }}),
    plugin:Object.freeze({
      request:async(name,input,options)=>(await call('plugin.request',{name,input},options)).output,
      on:(name,fn)=>on('post:'+name,fn),
    }),
    storage:Object.freeze({
      get:async key=>(await call('storage.get',{key})).value,
      keys:async()=>(await call('storage.keys')).keys,
      set:async(key,value)=>{await call('storage.set',{key,value})},
      delete:async key=>{await call('storage.delete',{key})},
      onDidChange:fn=>on('storage.changed',fn),
    }),
    settings:Object.freeze({
      get:async key=>{const {settings}=await call('settings.get');return key===undefined?settings:settings[key]},
      set:async(key,value)=>{await call('settings.set',{key,value})},
      onDidChange:fn=>on('settings.changed',fn),
    }),
  };
  /*__DOCUMENT__*/
  let appliedTokens=[];
  function theme(data){
    document.documentElement.classList.remove('light','dark');
    document.documentElement.classList.add(data.colorScheme);
    document.documentElement.style.colorScheme=data.colorScheme;
    for(const key of appliedTokens)if(!(key in data.tokens))document.documentElement.style.removeProperty(key);
    appliedTokens=Object.keys(data.tokens);
    for(const [k,v] of Object.entries(data.tokens))document.documentElement.style.setProperty(k,v);
    void emit('theme',{colorScheme:data.colorScheme});
  }
  port.onmessage=async({data:m})=>{
    if(m.kind==='projectChanging'){
      clearTimeout(stateTimer);stateTimer=0;changed=false;
      C.methods=[];
      for(const done of Array.from(pending.values()))done({error:'工作区项目已切换'});
      await emit('work.projectChanging');
      return;
    }
    if(m.kind==='projectChanged'){
      C.nonce=m.nonce;C.methods=m.methods;savedState=m.state;scroll=0;
      for(const name of subscriptions){
        void call('events.subscribe',{event:name}).catch(()=>{});
      }
      await emit('work.projectChanged');
      return;
    }
    if(m.kind==='evt'&&m.event==='visibility.changed'){
      visible=m.payload.visible;
      if(!visible)flushState();
      else if(scroll>0)requestAnimationFrame(restoreScroll);
    }
    if(m.kind==='panelMethods'){
      if(JSON.stringify(C.panelMethods)!==JSON.stringify(m.methods)){
        C.panelMethods=m.methods;
        await emit('host.methodsChanged');
      }
      return;
    }
    if(m.kind==='delta'){
      if(typeof m.text==='string')pending.get(m.id)?.delta?.(m.text);
      return;
    }
    if(m.kind==='res')return pending.get(m.id)?.(m);
    if(m.kind==='req'){
      try{await emit(m.method,m.params);post({kind:'res',id:m.id})}
      catch(e){post({kind:'res',id:m.id,error:String(e?.message||e)})}
      return;
    }
    if(m.event==='hello'){
      theme(m.payload.theme);helloSeen=true;
      if(m.payload.doc){latest=Object.freeze(m.payload.doc);waiting.splice(0).forEach(resolve=>resolve(latest));start();await emit(E.editorDocument,latest)}
    }else if(m.event==='theme')theme(m.payload);
    else await emit(m.event,m.payload);
  };
  if(C.surface==='editor')window.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.shiftKey&&!e.repeat&&e.key.toLowerCase()==='s'){
      e.preventDefault();post({kind:'evt',event:'editor.save'});
    }
  },true);
  Object.defineProperty(window,'work',{value:Object.freeze(work),writable:false,configurable:false});
  window.addEventListener('pagehide',()=>post({kind:'evt',event:'page.closed'}),{once:true});
  parent.postMessage({protocol:'work.plugin.1',nonce:C.nonce},'*',[channel.port2]);
})(/*__CONFIG__*/);
`;function st(e,t,n,r,i=[],a){let o={api:r===`editor`?{major:1,minor:0}:k,nonce:n,surface:r,panelMethods:i,methods:r===`editor`?[...t,`editor.applyEdit`]:t,pageMemory:!!a,state:a?.getSerialized()??`null`,scroll:a?.getScroll()??0,maxState:S,viewStateMaxChars:16384,editor:{applyEdit:`editor.applyEdit`,flush:`editor.flush`}};return`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"><meta name="referrer" content="no-referrer"><meta http-equiv="x-dns-prefetch-control" content="off"><script>`+ot.replace(`/*__DOCUMENT__*/`,()=>at).replace(`/*__CONFIG__*/`,()=>JSON.stringify(o).replaceAll(`<`,`\\u003c`))+`<\/script></head>`+e}function ct(e){let[t,n]=M.useState(null),r=M.useRef(null),i=M.useRef(e);return M.useLayoutEffect(()=>{i.current=e;let t=()=>{(!e||document.hidden)&&r.current?.finish()};return t(),document.addEventListener(`visibilitychange`,t),()=>document.removeEventListener(`visibilitychange`,t)},[e]),{chooseProjects:M.useCallback(async(e,t,a,o,s)=>{let c=e=>A(t,a,o,`work.projectLinks`,e,s),l=await c({});if(r.current||s.aborted||!i.current||document.hidden)return{changed:!1};let u=await new Promise(t=>{let i=()=>o.finish(),a=window.setTimeout(i,27e4),o={...l,name:e,finish(e){r.current===o&&(r.current=null,n(null),clearTimeout(a),s.removeEventListener(`abort`,i),t(e))}};r.current=o,s.addEventListener(`abort`,i,{once:!0}),n(o)});return!u||s.aborted||!i.current||document.hidden?{changed:!1}:{changed:(await c({before:l.selected,selected:u})).changed===!0}},[]),projectDialog:e&&t?N.jsx(lt,{...t}):null}}function lt({name:e,projects:t,selected:n,finish:r}){let[a,o]=M.useState(()=>t.filter(e=>n.includes(e.id)).map(e=>e.id)),[l,u]=M.useState(``),d=l.trim().toLowerCase(),p=t.filter(e=>(e.name+` `+e.path).toLowerCase().includes(d));return N.jsx(D,{open:!0,onOpenChange:e=>{e||r()},children:N.jsxs(h,{className:`plugin-security-chrome max-w-lg gap-3`,"data-plugin-project-links":``,children:[N.jsxs(g,{children:[N.jsx(s,{className:`text-base font-semibold`,children:`关联项目`}),N.jsxs(c,{className:`text-muted-foreground text-sm leading-5`,children:[`允许「`,e,`」的原生 Worker 获取所选项目的本机目录并读取文件。取消勾选并保存即可解除关联。`]})]}),t.length>5&&N.jsx(i,{placeholder:`搜索项目名称或路径`,"aria-label":`查找项目`,value:l,onChange:e=>u(e.target.value)}),N.jsxs(`div`,{className:`scrollbar-sleek max-h-[46vh] space-y-1 overflow-y-auto`,children:[!p.length&&N.jsx(`p`,{className:`text-muted-foreground p-3 text-sm`,children:t.length?`没有匹配的项目`:`请先在 Work 中添加本机项目`}),p.map(e=>N.jsxs(y,{className:`hover:bg-accent flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-2`,children:[N.jsx(f,{"aria-label":e.name,checked:a.includes(e.id),onCheckedChange:t=>o(n=>t===!0?[...n,e.id]:n.filter(t=>t!==e.id))}),N.jsxs(`span`,{className:`grid min-w-0 flex-1 gap-1`,children:[N.jsx(`span`,{className:`truncate text-sm`,children:e.name}),N.jsx(`span`,{className:`text-muted-foreground text-xs font-normal break-all`,children:e.path})]})]},e.id))]}),N.jsxs(m,{children:[N.jsxs(`span`,{className:`text-muted-foreground mr-auto text-xs`,children:[`已选 `,a.length,` 个项目`]}),N.jsx(w,{variant:`outline`,size:`sm`,onClick:()=>r(),children:`取消`}),N.jsx(w,{size:`sm`,onClick:()=>r(a),children:`保存关联`})]})]})})}function ut({pending:{data:e,finish:t},manifest:n,scope:r}){let[a,o]=M.useState(``),[u,d]=M.useState(``),f=e.review===`select`?e.choices.filter(e=>e.name.toLowerCase().includes(a.toLowerCase().trim())):[];return N.jsx(D,{open:!0,onOpenChange:e=>{e||t()},children:N.jsxs(h,{className:`plugin-security-chrome scrollbar-sleek max-h-[90dvh] max-w-lg gap-4 overflow-y-auto`,"data-plugin-review":`desktop.`+e.review,children:[N.jsxs(g,{children:[N.jsxs(s,{className:`flex items-center gap-2 pr-6 text-base font-semibold`,children:[N.jsx(b,{className:`size-4`}),e.review===`select`?`选择测试应用`:`允许 Work 操作这个窗口？`]}),N.jsxs(c,{className:`text-muted-foreground text-xs leading-5 wrap-anywhere`,children:[n.name,` · `,n.key,` · `,n.version,N.jsx(`br`,{}),r.project]})]}),e.review===`select`?N.jsxs(N.Fragment,{children:[N.jsxs(`div`,{className:`relative`,children:[N.jsx(T,{className:`text-muted-foreground absolute top-2.5 left-2.5 size-4`,"aria-hidden":!0}),N.jsx(i,{"aria-label":`搜索运行中的应用`,className:`pl-9`,placeholder:`搜索运行中的应用`,value:a,onChange:e=>{o(e.target.value),d(``)}})]}),N.jsxs(`div`,{className:`scrollbar-sleek max-h-[40dvh] space-y-1 overflow-y-auto`,children:[f.map(e=>N.jsxs(w,{variant:u===e.id?`secondary`:`ghost`,className:`h-auto w-full justify-start gap-2 py-2 text-left whitespace-normal`,"aria-pressed":u===e.id,onClick:()=>d(e.id),children:[N.jsx(j,{className:`size-4`}),N.jsx(`span`,{className:`min-w-0 flex-1 wrap-anywhere`,children:e.name}),u===e.id&&N.jsx(l,{className:`size-4`})]},e.id)),!f.length&&N.jsx(`p`,{className:`text-muted-foreground p-4 text-center text-xs`,children:`没有匹配的应用`})]}),N.jsx(`p`,{className:`text-muted-foreground text-xs leading-5`,children:`仅向插件提供选中的应用。点击读取后，插件可以看到当前窗口的标题、控件名称和静态文字。`})]}):N.jsxs(N.Fragment,{children:[N.jsxs(`div`,{className:`space-y-1 text-sm wrap-anywhere`,children:[N.jsx(`p`,{className:`font-semibold`,children:N.jsx(`bdi`,{children:e.app})}),N.jsx(`p`,{children:N.jsx(`bdi`,{children:e.window||`未命名窗口`})})]}),N.jsxs(`div`,{className:`bg-muted scrollbar-sleek max-h-[40dvh] space-y-2 overflow-y-auto rounded-lg p-3 text-sm leading-6 wrap-anywhere`,children:[N.jsxs(`p`,{className:`text-muted-foreground text-xs`,children:[e.version?`方案版本 `+e.version:`本次草稿`,e.modified&&` · 含未保存修改`,` · 共 `,e.steps.length,` 步`]}),e.steps.map((e,t)=>N.jsx(`p`,{children:N.jsx(`bdi`,{children:e})},t))]}),N.jsx(`p`,{className:`text-status-warning-text text-xs leading-5`,children:`填写会覆盖内容，点击可能提交数据。复测会从头执行，停止不会撤销已完成的操作。仅本次有效，不采集截图或视频。`})]}),N.jsxs(m,{children:[N.jsx(w,{variant:`outline`,size:`sm`,onClick:()=>t(),children:`取消`}),N.jsx(w,{size:`sm`,disabled:e.review===`select`&&!u,onClick:()=>t(u),children:e.review===`select`?`选择此应用`:`确认执行一次`})]})]})})}function dt(e){let{snapshot:t}=oe(),n=C(t).find(t=>t.current.manifest.key===e.key&&t.current.manifest.hash===e.hash);return!!n&&t?.epoch===e.epoch&&t.identity===e.identity&&E(n,e,`testing:desktop`)}function en(e,t,n){let[r,i]=M.useState(),a=M.useRef(void 0),o=dt(t),s=M.useCallback(()=>a.current?.finish(),[]);return M.useEffect(()=>()=>s(),[s]),M.useEffect(()=>{if(!r)return;e&&o||s();let t=window.setTimeout(s,9e4);return()=>window.clearTimeout(t)},[e,r,o,s]),{review:M.useCallback(async(e,t,n)=>{let r=t;if(!r?.ticket||r.review!==`select`&&r.review!==`run`||a.current||!n())throw Error(`本机测试审阅已失效`);let o=await new Promise(e=>{let t={data:r,finish:n=>{a.current===t&&(a.current=void 0,i(void 0),e(n))}};a.current=t,i(t)}),s=o!==void 0&&n()&&!document.hidden;return JSON.parse(await x.resolveDesktopReview(e,r.ticket,s?o:``,s))},[]),dismiss:s,dialog:r&&N.jsx(ut,{pending:r,manifest:n,scope:t},r.data.ticket)}}function tn(e,t){return{version:1,readOnly:!1,content:e.bytes?{kind:`bytes`,bytes:Uint8Array.from(atob(e.data),e=>e.charCodeAt(0)).buffer}:{kind:`text`,text:e.data},fileType:t.filter(t=>e.path.toLowerCase().endsWith(t.toLowerCase())).sort((e,t)=>t.length-e.length)[0]?.slice(1)}}function nn(e,t){let n=t,r=n?.content;if(n?.baseVersion!==1||!r)throw Error(`文档版本已失效`);if(!e&&r.kind===`text`&&typeof r.text==`string`&&!r.text.includes(`\0`)&&new TextEncoder().encode(r.text).byteLength<=2<<20)return r.text;if(e&&r.kind===`bytes`&&r.bytes instanceof ArrayBuffer&&r.bytes.byteLength<=8<<20){let e=[],t=new Uint8Array(r.bytes);for(let n=0;n<t.length;n+=16384)e.push(String.fromCharCode(...t.subarray(n,n+16384)));return btoa(e.join(``))}throw Error(`文档格式不匹配或内容过大`)}function rn({previewTheme:e,scope:t,extension:{manifest:i,item:s},page:c=!1,lifecycle:l,doc:f,ref:m,edit:h,save:g}){let{shell:_,actions:y}=r(`theme`),{theme:b}=v(),[S,C]=M.useState(``),[ne,oe]=M.useState(0),[T,E]=M.useState(!1),D=tt(l,T&&!S),k=M.useEffectEvent(()=>D),j=M.useEffectEvent(()=>l?.state),{approve:P,dismiss:rt,dialog:at}=re(D),{chooseProjects:ot,projectDialog:lt}=ct(D),{chooseModel:ut,modelPicker:rn}=nt(D),F=M.useRef(null),I=M.useRef(null);M.useLayoutEffect(()=>{let e=()=>{(!D||document.hidden)&&I.current?.ctrl.abort()};return e(),document.addEventListener(`visibilitychange`,e),()=>document.removeEventListener(`visibilitychange`,e)},[D]);let an=M.useEffectEvent(async(e,n,r)=>{if(!e.id||e.operation.kind!==`model.generate`||!e.operation.prompt)throw Error(`模型确认已失效，请重试`);let a=()=>rt(e.id);n.addEventListener(`abort`,a,{once:!0});try{return await P(i,t,e.operation,e,r)}finally{n.removeEventListener(`abort`,a)}}),{review:on,dismiss:L,dialog:sn}=en(D,t,i),R=M.useRef(``),{access:z,review:cn,dismiss:ln,dialog:un}=it(D,t,i);M.useLayoutEffect(()=>{let e=()=>{R.current&&(!D||document.hidden)&&(L(),x.hideDesktopFrame(R.current).catch(()=>{}))};return e(),document.addEventListener(`visibilitychange`,e),()=>document.removeEventListener(`visibilitychange`,e)},[D,L]);let dn=M.useEffectEvent(e=>{if(!e.id||e.operation.kind!==`worklog.generate`||!e.operation.worklog)throw Error(`工作日志确认已失效，请重新打开插件`);return P(i,t,e.operation,e)}),er=M.useRef(null),B=M.useRef(null),V=M.useRef(null),tr=M.useRef({}),nr=M.useRef(0);M.useLayoutEffect(()=>{tr.current={...h&&{edit:h},...g&&{save:g}}},[h,g]),M.useImperativeHandle(m,()=>({flush:()=>new Promise((e,t)=>{if(!B.current||V.current){t(Error(`插件编辑器未就绪`));return}let n=++nr.current,r=window.setTimeout(()=>V.current?.finish(`插件未及时返回编辑内容，未写入文件`),5e3);V.current={id:n,finish(n){clearTimeout(r),V.current=null,n?t(Error(n)):e()}},B.current.postMessage({kind:`req`,id:n,method:`editor.flush`})})}),[]),M.useEffect(()=>{B.current?.postMessage({kind:`evt`,event:`theme`,payload:le(e)})},[_.theme,b,e]);let{key:rr,hash:ir,project:H,epoch:U,identity:W}=t,ar=M.useRef(t),or=M.useRef(!1);M.useLayoutEffect(()=>{ar.current=t},[t]);let{kind:sr,id:G}=s,K=c?`leftSidebar`:sr,cr=JSON.stringify(s.extensions),lr=ue({manifest:i,item:s},c),q=M.useContext(d),J=!!(c&&l&&!e),Y=J&&!!u({manifest:i,item:s}),X=M.useMemo(()=>J?[...lr,...Y?a:[`work.setProjectSwitchBlocked`]]:lr,[lr,J,Y]),ur=M.useEffectEvent((e,r,i)=>{let a={scope:t,panel:G};if(!J||q?.key!==n(a)||!o(ae(),a))throw Error(`当前项目已变化，请重新打开插件`);if(r===`work.currentProject`)return q.displayName?{displayName:q.displayName}:null;if(r===`work.enableProjectUpdates`){q.enableUpdates(),or.current=!0;return}if(r===`work.setProjectSwitchBlocked`){let e=i?.blocked;if(typeof e!=`boolean`)throw Error(`无效的项目切换状态`);q.setBlocked(e);return}let s=`userActivation`in navigator&&navigator.userActivation.isActive;if(document.hidden||document.activeElement!==e||!e.getClientRects().length||!s)throw Error(`请在可见的插件页中点击切换项目`);return q.open(p(e,i)),{opened:!0}}),dr=M.useEffectEvent(()=>X),Z=ce(D,(e,t)=>B.current?.postMessage({kind:`evt`,event:e,payload:t})),Q=JSON.stringify([H,U,W]),ei=M.useRef({name:q?.displayName,binding:Q});M.useLayoutEffect(()=>{if(!D||!q)return;let e=ei.current;ei.current={name:q.displayName,binding:Q},T&&Y&&e.binding===Q&&e.name!==q.displayName&&Z(`host.methodsChanged`,{})},[T,D,Y,q,Q,Z]);let $=dt(t),ti=M.useRef(z);M.useLayoutEffect(()=>{ti.current!==z&&(ti.current=z,T&&i.capabilities.some(e=>[`testing:trial`,`testing:web`].includes(e))&&Z(`host.methodsChanged`,{}))},[z,T,i,Z]);let ni=M.useRef($);return M.useLayoutEffect(()=>{ni.current!==$&&(ni.current=$,T&&i.capabilities.includes(`testing:desktop`)&&Z(`host.methodsChanged`,{}))},[$,T,i,Z]),M.useEffect(()=>{T&&sr===`panels`&&B.current?.postMessage({kind:`panelMethods`,methods:X})},[X,T,sr]),M.useEffect(()=>{let t={key:rr,hash:ir,project:H,identity:W,epoch:U},n=JSON.stringify(t),r=performance.now(),o=er.current;if(!o)return;let s=B.current,l=new AbortController,u={signal:l.signal},d=Array.from(crypto.getRandomValues(new Uint32Array(4))).join(`-`),p=[],m=0,h=0,g=0,_=window.setTimeout(()=>v(`插件页面未在规定时间内连接`),15e3);function v(e,t=!1){l.signal.aborted||(ln(),clearTimeout(_),I.current?.ctrl.abort(),I.current=null,F.current?.ctrl.abort(),F.current=null,l.abort(),R.current===d&&(R.current=``,L()),t?B.current?.postMessage({kind:`projectChanging`}):(B.current?.close(),B.current=null),V.current?.finish(`插件页面已关闭`),x.detachFrame(d).catch(()=>{}),e&&(O(n,`错误`,`frame`,performance.now()-r),C(e),o?.removeAttribute(`srcdoc`)))}async function b(r,{data:s}){if(l.signal.aborted||r!==B.current||!s||typeof s!=`object`||s.context!==d)return;let _=performance.now();if(_-h>1e4&&(h=_,m=0),++m>180||g>=32){v(`插件请求过于频繁，已关闭页面`);return}if(s.kind===`evt`){if(s.event===`model.cancel`&&F.current&&F.current.id===s.id){F.current.ctrl.abort();return}if(s.event===`model.cancel`&&I.current&&I.current.id===s.id){I.current.ctrl.abort();return}if(s.event===`page.state`){let e=j();if(!e)return;if(typeof s.data==`string`&&s.data.length<=131072)try{JSON.parse(s.data),e.setSerialized(s.data)}catch{}e.setScroll(s.scroll);return}O(n,`事件`,s.event),s.event===`page.closed`?v(`插件页面已离开，连接已关闭`):f&&s.event===`editor.save`&&tr.current.save?.();return}if(!Number.isSafeInteger(s.id)||s.id<1)return;if(s.kind===`res`){s.id===V.current?.id&&V.current?.finish(s.error?`插件无法提交编辑缓冲区`:void 0);return}let{method:b,params:S}=s;if(!(s.kind!==`req`||typeof b!=`string`||b.length>128)){g++;try{if(!k())throw Error(`请在可见的插件页面中操作`);let m;if(o&&dr().includes(b))m=a.includes(b)?ur(o,b,S):de(o,t,G,b,S);else if(f&&b===`editor.applyEdit`){let e=nn(f.bytes,S);tr.current.edit?.(e),m={ok:!0}}else{if(!p.includes(b))throw Error(`此插件接口不可用`);if(b===`model.pick`&&(!navigator.userActivation?.isActive||document.activeElement!==o))throw Error(`请在可见的插件面板中点击选择模型`);if([`worklog.openSource`,`worklog.generate`,`worklog.export`].includes(b)&&(!o||document.hidden||document.activeElement!==o||!o.getClientRects().length))throw Error(`请在可见的工作日志面板中操作`);let n=R.current===d,a=(p.includes(`testing.trial.status`)||p.includes(`testing.runtime.status`))&&b.startsWith(`testing.`);if(a&&(!o||e||document.hidden||!o.getClientRects().length))throw Error(`请在可见的网页试跑页面操作`);if(a&&[`testing.drafts.importSelection`,`testing.runs.preview`,`testing.runs.start`,`testing.models.select`,`testing.runtime.ensure`,`testing.assets.save`,`testing.replay.openVideo`].includes(b)&&(!navigator.userActivation?.isActive||document.activeElement!==o))throw Error(`请在可见的网页试跑页面中点击操作`);if(!a&&[`testing.drafts.importSelection`,`testing.desktop.select`,`testing.desktop.read`,`testing.runs.preview`,`testing.runs.start`].includes(b)){if(!n)throw Error(`请从本机测试整页操作`);if(!o||document.hidden||document.activeElement!==o||!o.getClientRects().length||e||(b!==`testing.desktop.read`||!S?.cursor)&&!navigator.userActivation?.isActive)throw Error(`请在可见的本机测试整页中点击操作`)}let f=b===`model.list`&&S?.refresh===!0;if((f||b===`model.begin`||b===`model.generate`||b===`model.pick`||b===`project.select`||b===`directory.select`||b===`directory.remove`)&&(!o||e||document.hidden||document.activeElement!==o||!o.getClientRects().length))throw Error(`请在可见的插件面板中操作`);if(b===`model.begin`&&!navigator.userActivation?.isActive)throw Error(`请在插件面板中主动提交请求`);if(f){if(!navigator.userActivation?.isActive)throw Error(`请点击面板中的刷新按钮`);if(await y.refreshModels(),B.current!==r||!k()||document.hidden)throw Error(`插件面板已关闭`)}if(b===`model.pick`){let e=p.includes(`model.list`)?`model.list`:`worklog.models`,n=await A(t,K,d,e,{},l.signal);if(!Array.isArray(n)||B.current!==r||!k()||document.hidden)throw Error(`模型列表已失效，请重新打开插件`);if(F.current)throw Error(`请先关闭已打开的模型选择器`);let i={id:s.id,ctrl:new AbortController};F.current=i;try{m=await ut(o,S,n,i.ctrl.signal)}finally{F.current===i&&(F.current=null)}}else if(b===`directory.select`||b===`directory.remove`){if(!navigator.userActivation?.isActive)throw Error(`请在插件面板中点击目录操作`);m=await A(t,K,d,b,b===`directory.select`?{}:S,l.signal)}else if(b===`project.select`){if(!navigator.userActivation?.isActive)throw Error(`请在插件面板中点击关联项目`);m=await ot(i.name,t,K,d,l.signal)}else if(b===`model.generate`){if(I.current)throw Error(`上一次模型调用尚未结束`);let e={id:s.id,ctrl:new AbortController};I.current=e;let{signal:n}=e.ctrl,i=()=>!n.aborted&&B.current===r&&k()&&!document.hidden;try{let a=await A(t,K,d,b,S,l.signal),o=`linked`in a?a:await an(a,n,i);if(!o||!i())o&&await x.cancel(o.id),m={cancelled:!0};else{let t=new ee(t=>{i()&&r.postMessage({kind:`delta`,id:e.id,text:t})}),a=await x.generateModel.with({signal:n})(o.id,t);m=i()?{text:a}:{cancelled:!0}}}finally{I.current===e&&(I.current=null)}}else m=await A(t,K,d,b,S,l.signal);if(a&&c&&(m=await cn(t,d,b,m,()=>B.current===r&&k()&&!document.hidden&&!l.signal.aborted)),b===`testing.drafts.importSelection`){if(m!==!0||B.current!==r||!k()||document.hidden||l.signal.aborted)throw Error(`测试页面已失效`);m=te.take(ae(),{scope:t,panel:G})}if(n&&(b===`testing.desktop.select`||b===`testing.runs.start`)){let e=m?.runId;m=b===`testing.runs.start`&&typeof e==`string`?{runId:e}:await on(d,m,()=>B.current===r&&k()&&!document.hidden&&!l.signal.aborted)}if(b===`worklog.generate`){if(B.current!==r||!k())throw await x.cancel(m.id),Error(`已取消生成`);let e=await dn(m);if(!e)throw Error(`已取消生成`);if(B.current!==r||!k()||document.hidden)throw await x.cancel(e.id),Error(`请在可见的工作日志面板中操作`);m=JSON.parse(await x.generateWorklog.with(u)(e.id))}else if(b===`worklog.openSource`){if(B.current!==r||!k())throw Error(`请在可见的工作日志面板中操作`);await y.openWorklogSource(m),m={opened:!0}}}O(n,`调用`,b,performance.now()-_),!l.signal.aborted&&B.current===r&&r.postMessage({kind:`res`,id:s.id,result:m})}catch(e){O(n,`错误`,b,performance.now()-_),!l.signal.aborted&&B.current===r&&r.postMessage({kind:`res`,id:s.id,error:ie(e)})}finally{g--}}}window.addEventListener(`message`,function(t){if(B.current||t.origin!==`null`||!o?.contentWindow||t.source!==o.contentWindow||t.data?.protocol!==`work.plugin.1`||t.data?.nonce!==d||t.ports.length!==1)return;let i=t.ports[0];B.current=i,clearTimeout(_),i.onmessage=e=>void b(i,e),i.onmessageerror=()=>v(`插件页面消息无效`),i.postMessage({kind:`evt`,event:`hello`,payload:{theme:le(e),doc:f?tn(f,JSON.parse(cr)):null}}),O(n,`加载`,`hello`,performance.now()-r),E(!0)},u),s&&(s.onmessage=e=>void b(s,e));let S=et(t,G,d,(e,t)=>{!l.signal.aborted&&B.current&&Z(e,t)});return Promise.all([s?Promise.resolve(``):se(t,K,G,l.signal),x.methods.with(u)(t,K,G,d)]).then(([e,t])=>{l.signal.aborted?x.detachFrame(d).catch(()=>{}):(p=t.some(e=>e===`model.list`||e===`worklog.models`)?[...t,`model.pick`]:t,c&&t.includes(`testing.desktop.select`)&&(R.current=d),s?(clearTimeout(_),s.postMessage({kind:`projectChanged`,nonce:d,methods:p,state:j()?.getSerialized()??`null`})):o.srcdoc=st(e,p,d,f?`editor`:c?`page`:`panel`,dr(),j()))}).catch(e=>v(ie(e))),()=>{S();let e=ar.current;v(void 0,or.current&&(e.project!==H||e.epoch!==U||e.identity!==W)&&e.key===rr&&e.hash===ir)}},[rr,ir,H,U,W,K,G,cr,f,c,y,e,Z,i.name,ot,ut,ne,cn,ln,on,L]),N.jsxs(`div`,{className:`relative flex min-h-0 min-w-0 flex-1 flex-col`,"data-plugin-surface":K,"data-plugin-renderer":`iframe`,children:[at,lt,rn,sn,un,!T&&!S&&N.jsx(`p`,{className:`text-muted-foreground absolute inset-0 grid place-items-center p-4 text-xs`,role:`status`,children:`正在连接插件…`}),S?N.jsxs(`div`,{role:`alert`,className:`m-auto space-y-3 p-4 text-sm wrap-anywhere`,children:[N.jsx(`p`,{className:`text-destructive`,children:S}),!f&&N.jsx(w,{size:`sm`,variant:`outline`,onClick:()=>{E(!1),C(``),oe(e=>e+1)},children:`重试`})]}):N.jsx(`iframe`,{ref:er,title:i.name+` · `+(c?s.leftSidebarTitle:s.title),className:`min-h-0 w-full flex-1 border-none`,sandbox:`allow-scripts`,referrerPolicy:`no-referrer`,allow:`camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; payment 'none'; usb 'none'`})]})}export{rn as default};