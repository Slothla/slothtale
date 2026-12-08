  // This function is serialized into the opaque srcdoc. It contains only trusted
  // bootstrap code; untrusted HTML/plugins arrive after the host's safety gates.
  function bootstrap(cfg) {
    'use strict';
    const host = parent.parent, channel = 'mizuki-sandbox-v1', token = cfg.token;
    try{const blockedV0283=()=>{throw new DOMException('Blocked a frame from accessing a cross-origin frame.','SecurityError');};const realmParentV0283=new Proxy(window,{get(t,k){if(k==='location'||k==='document'||k==='frameElement'||k==='opener')blockedV0283();const v=Reflect.get(t,k,t);return typeof v==='function'&&!/^[A-Z]/.test(String(k))?v.bind(t):v;},set(t,k,v){if(k==='location'||k==='document')blockedV0283();return Reflect.set(t,k,v,t);},defineProperty(t,k,d){if(k==='location'||k==='document')blockedV0283();return Reflect.defineProperty(t,k,d);}});Object.defineProperty(window,'parent',{configurable:true,enumerable:true,get(){return realmParentV0283;}});}catch(_){}
    const nativeFetch = fetch.bind(window), pending = new Map(), listeners = new Map();
    const send = (kind, fields = {}) => host.postMessage({channel, token, kind, ...fields}, '*');
    const error = (code, message) => Object.assign(new Error(message || code), {code});
    let callId = 0, initialized = false, applying = false, snapshotTimer = 0, sharedCore = null, viewEpoch = 0, viewHead = [], currentViewOwner='';
    function rpc(method, args, signal) {
      const intercepted=sharedCore?.intercept(method,args);if(intercepted?.handled)return intercepted.value;
      return new Promise((resolve, reject) => {
        const id = String(++callId);
        const timer = setTimeout(() => { pending.delete(id); send('cancel', {id}); reject(error('TIMEOUT', '脚本接口调用超时')); }, 10000);
        const abort = () => { clearTimeout(timer); pending.delete(id); send('cancel', {id}); reject(error('ABORTED', '操作已取消')); };
        if (signal?.aborted) { abort(); return; }
        signal?.addEventListener('abort', abort, {once:true});
        pending.set(id, {resolve, reject, timer, signal, abort,owner,viewEpoch});
        send('call', {id, method, args, binding:sharedCore?.binding()||null});
      });
    }
    function log(level, value) {
      let message; try { message = typeof value === 'string' ? value : String(value?.message || value); } catch (_) { message = '脚本错误'; }
      send('log', {level, message: message.slice(0, 2000)});
    }
    let schemaCompat=null;
    const api = {};
    for (const method of cfg.methods) if (method !== 'networkRequest') api[method] = (...args) => rpc(method, args);
    api.setPanelHtml = async html => {
      const result = await rpc('setPanelHtml', [html]);
      let panel = document.getElementById('mizuki-panel');
      if (!panel) { panel = document.createElement('div'); panel.id = 'mizuki-panel'; document.body.appendChild(panel); }
      panel.innerHTML = html; scanResources(panel); report(); return result;
    };
    api.on = (name, fn) => {
      if (!cfg.events.includes(name) || typeof fn !== 'function') throw error('UNKNOWN_EVENT', '不支持的脚本事件');
      if (!listeners.has(name)) listeners.set(name, new Set());
      const callback=withOwnerCallback(fn);listeners.get(name).add(callback);
      return registerViewCleanup(()=>listeners.get(name)?.delete(callback));
    };
    const decode = s => Uint8Array.from(atob(s || ''), c => c.charCodeAt(0));
    async function fetchShim(input, init = {}) {
      const req = new Request(input instanceof Request ? input : new URL(String(input), cfg.baseURL).href, init);
      if(classifyMvuBundleUrlV028(req.url))return new Response(sharedCore.mvuStub(),{status:200,headers:{'content-type':'text/javascript'}});
      const headers = {};
      req.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
      let body = null;
      if (!['GET', 'HEAD'].includes(req.method)) body = await req.text();
      const r = await rpc('networkRequest', [{url: req.url, method: req.method, headers, body}], req.signal);
      const out = new Response(['HEAD'].includes(req.method) || [204, 205, 304].includes(r.status) ? null : decode(r.bodyBase64), {status:r.status, statusText:r.statusText || '', headers:r.headers || {}});
      Object.defineProperty(out, 'url', {value:r.url || req.url});
      return out;
    }
    api.fetch = fetchShim;
    api.registerViewCleanup=fn=>registerViewCleanup(fn);api.captureCallback=fn=>withOwnerCallback(fn);
    sharedCore=installSharedCoreV028(api,{root:window,schema:()=>schemaCompat,error,rpc,log,trackCleanup:fn=>registerViewCleanup(fn),captureCallback:fn=>withOwnerCallback(fn)});
    Object.defineProperty(window, 'Mizuki', {value:Object.freeze(api), writable:false, configurable:false});
    // These are compatibility adapters, never the security boundary. The native
    // implementation remains denied by the inherited network policy in any realm.
    window.fetch = fetchShim;
    class BrokerXHR extends EventTarget {
      constructor() { super(); this.readyState=0; this.status=0; this.responseType=''; this.response=null; this.responseText=''; this.headers={}; this.withCredentials=false; }
      emit(type) { const e=new Event(type); this.dispatchEvent(e); if(typeof this['on'+type]==='function') this['on'+type](e); }
      open(method,url,async=true) { if(async===false) throw error('UNSUPPORTED','同步 XMLHttpRequest 不受支持'); this.method=method; this.url=url; this.readyState=1; this.emit('readystatechange'); }
      setRequestHeader(k,v) { this.headers[String(k).toLowerCase()]=String(v); }
      getAllResponseHeaders() { return this.responseHeaders || ''; }
      getResponseHeader(k) { return this.loadedHeaders?.get(k) || null; }
      abort() { this.controller?.abort(); this.emit('abort'); }
      async send(body=null) {
        this.controller=new AbortController();
        try {
          const r=await fetchShim(this.url,{method:this.method,headers:this.headers,body,signal:this.controller.signal});
          this.status=r.status;this.statusText=r.statusText;this.responseURL=r.url;this.loadedHeaders=r.headers;
          this.responseHeaders=Array.from(r.headers,(p)=>p.join(': ')).join('\r\n');this.readyState=2;this.emit('readystatechange');
          if(this.responseType==='arraybuffer')this.response=await r.arrayBuffer();
          else if(this.responseType==='blob')this.response=await r.blob();
          else {this.responseText=await r.text();this.response=this.responseType==='json'?JSON.parse(this.responseText):this.responseText;}
          this.readyState=4;this.emit('readystatechange');this.emit('load');this.emit('loadend');
        } catch(e) {this.readyState=4;this.emit('readystatechange');this.emit('error');this.emit('loadend');log('warn',e);}
      }
      overrideMimeType() { /* Response MIME type is authoritative. */ }
    }
    window.XMLHttpRequest=BrokerXHR;
    let executeError=null;
    addEventListener('error', e => {executeError=e.error||error('SCRIPT_ERROR',e.message);log('error',e.message);});
    let cspMvuLogged=false;addEventListener('securitypolicyviolation',e=>{if(classifyMvuBundleUrlV028(e.blockedURI)&&!cspMvuLogged){cspMvuLogged=true;log('info','MVU 动态模块由 CSP 阻止；已提供 Mizuki 内置兼容实现（非官方） · MVU');}});
    addEventListener('unhandledrejection', e => log('error', e.reason));
    for(const level of ['warn','error']) { const original=console[level].bind(console); console[level]=(...args)=>{original(...args);log(level,args.map(String).join(' '));}; }

    // Lifecycle tracking is a compatibility aid. Isolation remains the opaque document + CSP.
    let owner='host',viewWindowLoad=null,priorWindowLoad=null;const timerOwners=new Map(),eventRows=[],viewCleanups=new Map(),rafOwners=new Map();
    const nativeTimeout=window.setTimeout.bind(window),nativeInterval=window.setInterval.bind(window),nativeClearTimeout=window.clearTimeout.bind(window),nativeClearInterval=window.clearInterval.bind(window);
    const nativeAdd=EventTarget.prototype.addEventListener,nativeRemove=EventTarget.prototype.removeEventListener;
    const withOwner=(next,fn)=>{const prev=owner;owner=next;try{return fn();}finally{owner=prev;}};
    function withOwnerCallback(fn){const own=owner;return function(...args){return withOwner(own,()=>fn.apply(this,args));};}
    function registerViewCleanup(fn){if(typeof fn!=='function')throw error('BAD_CALLBACK','清理操作必须是函数');if(owner.startsWith('view:')){if(!viewCleanups.has(owner))viewCleanups.set(owner,[]);viewCleanups.get(owner).push(fn);}return fn;}
    const nativeRAF=window.requestAnimationFrame.bind(window),nativeCancelRAF=window.cancelAnimationFrame.bind(window);
    window.requestAnimationFrame=fn=>{const own=owner;let id;id=nativeRAF(time=>{rafOwners.delete(id);withOwner(own,()=>fn(time));});rafOwners.set(id,own);return id;};
    window.cancelAnimationFrame=id=>{rafOwners.delete(id);nativeCancelRAF(id);};
    for(const [name,native,repeat] of [['setTimeout',nativeTimeout,false],['setInterval',nativeInterval,true]])window[name]=(fn,delay,...args)=>{
      const own=owner;if(typeof fn!=='function')throw error('UNSUPPORTED','计时器只接受函数');
      let id;id=native(()=>{if(!repeat)timerOwners.delete(id);withOwner(own,()=>fn(...args));},delay);timerOwners.set(id,{owner:own,repeat});return id;
    };
    window.clearTimeout=id=>{timerOwners.delete(id);nativeClearTimeout(id);};window.clearInterval=id=>{timerOwners.delete(id);nativeClearInterval(id);};
    EventTarget.prototype.addEventListener=function(type,fn,opt){
      if(!fn)return nativeAdd.call(this,type,fn,opt);const capture=typeof opt==='boolean'?opt:!!opt?.capture;
      if(eventRows.some(r=>r.target===this&&r.type===type&&r.fn===fn&&r.capture===capture))return;
      const row={target:this,type,fn,capture,opt,owner};
      row.wrap=event=>{if(row.opt?.once){const i=eventRows.indexOf(row);if(i>=0)eventRows.splice(i,1);}return withOwner(row.owner,()=>typeof fn==='function'?fn.call(this,event):fn.handleEvent(event));};
      eventRows.push(row);return nativeAdd.call(this,type,row.wrap,opt);
    };
    EventTarget.prototype.removeEventListener=function(type,fn,opt){const capture=typeof opt==='boolean'?opt:!!opt?.capture;const row=eventRows.find(r=>r.target===this&&r.type===type&&r.fn===fn&&r.capture===capture);if(row){eventRows.splice(eventRows.indexOf(row),1);return nativeRemove.call(this,type,row.wrap,opt);}return nativeRemove.call(this,type,fn,opt);};
    function cleanupView(){
      if(!currentViewOwner)return;
      for(const [id,p] of [...pending])if(p.owner===currentViewOwner||p.viewEpoch===viewEpoch){clearTimeout(p.timer);pending.delete(id);p.signal?.removeEventListener('abort',p.abort);send('cancel',{id});p.reject(error('VIEW_CHANGED','交互界面已切换，旧操作已取消'));}
      for(const fn of viewCleanups.get(currentViewOwner)||[])try{fn();}catch(e){log('warn',e);}viewCleanups.delete(currentViewOwner);
      if(viewWindowLoad&&window.onload===viewWindowLoad)window.onload=priorWindowLoad;viewWindowLoad=null;priorWindowLoad=null;
      for(const [id,own] of rafOwners)if(own===currentViewOwner){nativeCancelRAF(id);rafOwners.delete(id);}
      for(const [id,t] of timerOwners)if(t.owner===currentViewOwner){(t.repeat?nativeClearInterval:nativeClearTimeout)(id);timerOwners.delete(id);}
      for(const row of [...eventRows])if(row.owner===currentViewOwner){nativeRemove.call(row.target,row.type,row.wrap,row.capture);eventRows.splice(eventRows.indexOf(row),1);}
      for(const node of viewHead)node.remove();viewHead=[];
      document.getElementById('mizuki-shared-view')?.remove();currentViewOwner='';
    }
    function fireViewReady(first){
      if(first){document.dispatchEvent(new Event('DOMContentLoaded',{bubbles:true}));window.dispatchEvent(new Event('load'));return;}
      if(viewWindowLoad&&window.onload===viewWindowLoad)withOwner(currentViewOwner,()=>viewWindowLoad.call(window,new Event('load')));
      for(const [target,type] of [[document,'DOMContentLoaded'],[window,'load']])for(const row of [...eventRows])if(row.owner===currentViewOwner&&row.target===target&&row.type===type){const ev=new Event(type);row.wrap(ev);if(row.opt?.once)nativeRemove.call(target,type,row.wrap,row.capture);}
    }
    let moduleLoader;
    addEventListener('pagehide',()=>moduleLoader?.dispose(),{once:true});
    const seenResources=new WeakMap();
    async function execute(code,name,type='',base=null) {
      const scriptOwner=owner;
      const prepared=await moduleLoader.prepare(String(code),type,base);
      const source=prepared.code+'\n//# sourceURL=mizuki-'+String(name||'card').replace(/[^a-zA-Z0-9_.-]/g,'_')+'.js';
      if(prepared.module){
        const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
        const previous=owner;owner=scriptOwner;let timer;
        try{
          await Promise.race([import(url),new Promise((_,reject)=>{timer=nativeTimeout(()=>reject(error('MODULE_TIMEOUT','模块脚本加载超时')),10000);})]);
        }finally{nativeClearTimeout(timer);owner=previous;URL.revokeObjectURL(url);}
      }else withOwner(scriptOwner,()=>{
        const tag=document.createElement('script');tag.textContent=source;executeError=null;
        document.head.appendChild(tag);tag.remove();if(executeError)throw executeError;
      });
    }
    async function remote(node, kind) {
      const url=node.getAttribute(kind==='style'?'href':'src');
      if(!url || /^(?:data:|blob:|#)/i.test(url) || seenResources.get(node)===url)return;
      seenResources.set(node,url);
      try {
        const r=await fetchShim(url);
        if(!r.ok)throw error('NETWORK_HTTP','外部资源返回 '+r.status);
        if(kind==='script') {await execute(await r.text(),'external',node.type,r.url||new URL(url,cfg.baseURL).href);node.remove();}
        else if(kind==='style') {const s=document.createElement('style');s.textContent=await r.text();node.replaceWith(s);}
        else {const b=await r.blob();if(!b.type.startsWith('image/'))throw error('NETWORK_TYPE','图片响应类型无效');node.removeAttribute('srcset');node.src=URL.createObjectURL(b);}
      } catch(e) {log('warn',e);}
    }
    function scanResources(start) {
      for(const [selector,kind] of [['img[src]','image'],['link[rel="stylesheet"][href]','style'],['script[src]','script']]) {
        if(start.matches?.(selector))remote(start,kind);
        start.querySelectorAll?.(selector).forEach(n=>remote(n,kind));
      }
    }
    function report() {
      if(!initialized || applying || !document.body)return;
      send('height',{height:Math.min(8000,Math.max(20,document.body.scrollHeight,document.documentElement.scrollHeight))});
      const copy=(cfg.shared?document.getElementById('mizuki-shared-view')||document.body:document.body).cloneNode(true);copy.querySelectorAll('script').forEach(n=>n.remove());
      send('snapshot',{html:copy.innerHTML.slice(0,262144)});
    }
    function changed() { clearTimeout(snapshotTimer); snapshotTimer=setTimeout(report,250); }
    async function mountView(html,{initial=false,epoch=0}={}) {
      cleanupView();currentViewOwner='view:'+epoch;viewEpoch=epoch;applying=true;priorWindowLoad=window.onload;
      const parsed=new DOMParser().parseFromString(html||'', 'text/html');
      const scripts=Array.from(parsed.querySelectorAll('script')).map(s=>({src:s.getAttribute('src'),code:s.textContent,type:s.getAttribute('type')}));
      parsed.querySelectorAll('script,base,meta').forEach(n=>n.remove());
      for(const n of Array.from(parsed.head.children)){const imported=document.importNode(n,true);document.head.appendChild(imported);viewHead.push(imported);}
      const view=document.createElement('main');view.id='mizuki-shared-view';view.append(...Array.from(parsed.body.childNodes,n=>document.importNode(n,true)));
      if(cfg.shared)document.body.appendChild(view);else document.body.replaceChildren(view);
      for(const s of scripts){
        if(s.type&&!['text/javascript','application/javascript','module'].includes(s.type))continue;
        if(s.src){try{const r=await fetchShim(s.src);if(r.ok){const code=await r.text();await withOwner(currentViewOwner,()=>execute(code,'external',s.type,r.url||new URL(s.src,cfg.baseURL).href));}else log('warn','外链脚本请求失败');}catch(e){log('warn',e);}}
        else await attemptInitV0291('界面脚本','inline',()=>withOwner(currentViewOwner,()=>execute(s.code,'inline',s.type)));
      }
      if(window.onload!==priorWindowLoad)viewWindowLoad=window.onload;
      if(!initial)fireViewReady(false);applying=false;scanResources(view);report();
    }
    async function attemptInitV0291(stage,script,task){
      stageV0291(stage,script);try{return await task();}catch(e){const detail=diagnosticV0291(e);send('init-diagnostic',detail);log('warn',detail.code+' · '+detail.stage+' · '+detail.script+' · '+detail.message);}
    }
    let initStage={stage:'沙箱就绪',script:''};
    function stageV0291(stage,script=''){
      initStage={stage,script:String(script).slice(0,120)};
      if(!initialized||applying)send('init-stage',initStage);
    }
    function diagnosticV0291(e){return {...initStage,code:String(e?.code||'INIT_FAILED').slice(0,64),message:String(e?.message||e||'初始化未完成').slice(0,400)};}
    async function init(data) {
      if(initialized)return;
      initialized=true;applying=true;stageV0291('共享对象和镜像');sharedCore.seed(data.mirror);
      const meta=document.createElement('meta');meta.httpEquiv='Content-Security-Policy';meta.content=cfg.runtimeCSP;document.head.prepend(meta);
      const runtime=document.createElement('script');runtime.textContent=data.runtime;document.head.appendChild(runtime);runtime.remove();
      moduleLoader=createModuleLoaderV0291({cfg,fetchShim,sharedCore,error,log});
      schemaCompat=installMvuSchemaV0291(window,log,error);
      const style=document.createElement('style');style.textContent='html,body{margin:0;max-width:100%;overflow-wrap:anywhere}body{box-sizing:border-box;padding:8px}img{max-width:100%;height:auto}';document.head.appendChild(style);
      for(const p of data.plugins || [])await attemptInitV0291('插件加载',p.name||p.id||'plugin',()=>withOwner('plugin',()=>execute(p.code,p.id||p.name||'plugin')));
      window.registerVariableSchema=window.__mizukiMvuSchemaV0291;
      const jq=window.jQuery;if(jq?.fn?.on){for(const key of ['on','one']){const old=jq.fn[key];jq.fn[key]=function(...args){const result=old.apply(this,args),collection=this,events=args[0],selector=typeof args[1]==='string'?args[1]:undefined,handler=args.at(-1);if(typeof events==='string'&&(typeof handler==='function'||handler===false))registerViewCleanup(()=>collection.off(events,selector,handler));else if(events&&typeof events==='object')for(const [event,fn] of Object.entries(events))registerViewCleanup(()=>collection.off(event,selector,fn));return result;};}}
      if(cfg.shared)for(const s of data.scripts||[])await attemptInitV0291('角色脚本',s.name||s.id||'card',()=>withOwner('role',()=>execute(s.code,s.id||s.name||'card')));
      stageV0291('界面挂载');await mountView(data.html,{initial:true,epoch:data.mirror.viewEpoch||0});
      if(!cfg.shared)for(const s of data.scripts||[])await attemptInitV0291('角色脚本',s.name||s.id||'card',()=>withOwner('role',()=>execute(s.code,s.id||s.name||'card')));
      stageV0291('事件派发');try{fireViewReady(true);}catch(e){send('init-diagnostic',diagnosticV0291(e));log('warn',e);}
      applying=false;
      new MutationObserver(records=>{for(const r of records){if(r.type==='attributes')scanResources(r.target);for(const n of r.addedNodes)scanResources(n)}changed()}).observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['src','href','style','class']});
      new ResizeObserver(changed).observe(document.body);
      scanResources(document);report();send('running');
    }
    addEventListener('message',async e=>{
      const d=e.data;
      if(e.source!==host || !d || d.channel!==channel || d.token!==token)return;
      if(d.kind==='module-network'){cfg.network=d.value;return;}
      if(d.kind==='ping'){send('pong',{nonce:d.nonce});return;}
      if(d.kind==='cpu-probe'){setTimeout(()=>{const until=performance.now()+220;while(performance.now()<until){}send('cpu-done');},25);return;}
      if(d.kind==='init'){try{await init(d)}catch(x){log('error',x);send('init-error',diagnosticV0291(x));}return;}
      if(d.kind==='mirror'){try{const ack=sharedCore.seed(d.value);send('mirror-ack',{id:d.id,...ack});}catch(x){send('mirror-ack',{id:d.id,error:{code:x.code||'BAD_MIRROR',message:x.message}});}return;}
      if(d.kind==='view'){try{if(sharedCore.hasHook())throw error('HOOK_BUSY','变量事务尚未完成');sharedCore.seed(d.mirror);await mountView(d.html,{epoch:d.mirror.viewEpoch});send('view-ack',{id:d.id});}catch(x){log('error',x);send('view-ack',{id:d.id,error:{code:x.code||'VIEW_ERROR',message:x.message}});}return;}
      if(d.kind==='hook'){try{const result=await sharedCore.runMutable(d.name,d.args,d.variables,d.id);send('hook-result',{id:d.id,...result});}catch(x){send('hook-result',{id:d.id,error:{code:x.code||'HOOK_ERROR',message:x.message}});}return;}
      if(d.kind==='hook-cancel'){sharedCore.cancelHook(d.id);return;}
      if(d.kind==='response'){
        const p=pending.get(d.id);if(!p)return;pending.delete(d.id);clearTimeout(p.timer);p.signal?.removeEventListener('abort',p.abort);
        if(d.error)p.reject(error(d.error.code,d.error.message));else p.resolve(d.value);return;
      }
      if(d.kind==='event' && cfg.events.includes(d.name))for(const fn of listeners.get(d.name)||[])try{await fn(d.value)}catch(x){log('error',x)}
      if(d.kind==='snapshot')report();
    });
    (async()=>{
      if(document.readyState==='loading')await new Promise(r=>document.addEventListener('DOMContentLoaded',r,{once:true}));
      if(!cfg.probeURL){send('boot',{networkBlocked:false});return;}
      let blocked=false, cspBlocked=false;
      const violation=()=>{cspBlocked=true};
      addEventListener('securitypolicyviolation',violation);
      try{await nativeFetch(cfg.probeURL,{mode:'no-cors',credentials:'include',cache:'no-store'});}catch(_){blocked=true;}
      // A CSP rejection (including an authentication redirect) is not evidence
      // that the network-layer header is enforced. Let queued CSP events arrive.
      await new Promise(r=>setTimeout(r,40));removeEventListener('securitypolicyviolation',violation);
      send('boot',{networkBlocked:blocked&&!cspBlocked});
    })();
  }

