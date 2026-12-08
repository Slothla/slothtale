  function create(options = {}) {
    if (!root.document?.createElement) throw failure('NO_DOM', '需要真实浏览器环境');
    const ownOrigin = root.location.origin, token = randomToken(), sandboxId = token.slice(0, 16);
    let p = permissions(options.permissions, ownOrigin), state = 'checking', reason = '', iframe = null, child = null;
    let lastSnapshot = '', height = 20, lastPong = performance.now(), nonce = 0, interval = null, alive = true, loaded = false;
    let logRows = [], times = [], generationTimes = [], cpuTimer = null, startupTimer = null, cpuTicks = [], loaderTicks = [], sentinelTicks = [], cpuDone = false;
    const work = new Map(), pushes = new Map(), lifecycle = new AbortController();let pushId=0, hookActive=false;
    let readyResolve; const ready = new Promise(r => { readyResolve = r; });
    const safeCallback = (name, ...args) => { try { options[name]?.(...args); } catch (_) { /* A UI callback cannot bypass the boundary. */ } };
    let initProgress={stage:'沙箱就绪',script:''},initFailure=null;
    function summary() { return {id:sandboxId,state,reason,height,initFailure,messageId:options.messageId ?? null,permissions:{...p,domains:[...p.domains]}}; }
    function log(level, message, code = '') {
      const row = {time:Date.now(),level,code,message:String(message).slice(0,2000)};
      logRows.push(row); if(logRows.length>LIMITS.logs)logRows.shift();safeCallback('onLog',row,controller);
    }
    function update(s, why = '') { state=s;reason=why;safeCallback('onState',summary(),controller); }
    function settle() { readyResolve(summary()); }
    function cleanup() {
      alive=false;lifecycle.abort();clearInterval(interval);clearInterval(cpuTimer);clearTimeout(startupTimer);root.removeEventListener('message',receive);
      for(const w of work.values()){clearTimeout(w.timer);w.abort.abort();}work.clear();
      for(const entry of pushes.values()){clearTimeout(entry.timer);entry.reject(failure('ABORTED','沙箱已关闭'));}pushes.clear();
      iframe?.remove();child=null;instances.delete(controller);
    }
    function stop(s, why) { if(!alive)return;cleanup();update(s,why);settle(); }
    function post(kind, fields = {}) { if(!alive || !child)return;child.postMessage({channel:CHANNEL,token,kind,...fields},'*'); }
    function respond(callId, value, err) {
      if(err)post('response',{id:callId,error:{code:err.code || 'FAILED',message:err.code ? String(err.message).slice(0,300) : '操作未完成，请查看应用提示'}});
      else post('response',{id:callId,value});
    }
    function noSecrets(value) {
      let secrets=[];try{secrets=typeof options.sensitiveValues==='function'?options.sensitiveValues():options.sensitiveValues||[];}catch(_){}
      const encoded=JSON.stringify(value);
      if(secrets.some(s=>typeof s==='string' && s.length>=4 && encoded.includes(s)))throw failure('SENSITIVE_RESULT','返回内容包含禁止信息');
      return value;
    }
    function ctx(signal,binding=null) { return {sandboxId,messageId:sourceMirror?.activeMessageId??options.messageId??null,signal,binding,permissions:{...p,domains:[...p.domains]}}; }
    async function guard(permission, method, args = [], context = {}) {
      const signal=context.signal||lifecycle.signal;
      if(!['generate','editHistory','injectPrompt','network'].includes(permission))throw failure('BAD_PERMISSION','未知权限');
      if(!alive||!p.run||signal.aborted||disabled)throw failure('ABORTED','操作已取消');
      if(!p[permission]) {
        const allowed=await options.authorize?.(permission,method,args,ctx(signal));
        if(allowed!==true&&allowed!=='once'&&allowed!=='always')throw failure('PERMISSION_DENIED','此操作需要额外授权');
        if(allowed==='always')p[permission]=true;
      }
      if(!alive||signal.aborted||!p.run)throw failure('ABORTED','操作已取消');
      if(permission==='generate'&&method!=='createChatMessages') {
        generationTimes=generationTimes.filter(t=>performance.now()-t<60000);
        if(generationTimes.length>=3) {
          const allowed=await options.authorize?.('rateLimit',method,args,ctx(signal));
          if(allowed!==true&&allowed!=='once')throw failure('GENERATION_LIMIT','每分钟最多生成 3 次；继续需要再次确认');
        }
        if(!alive||signal.aborted||!p.run)throw failure('ABORTED','操作已取消');
        generationTimes.push(performance.now());
      }
      return true;
    }
    async function call(d) {
      if(typeof d.id!=='string'||d.id.length>64||work.has(d.id))return;
      const abort=new AbortController();
      const w={abort,timer:setTimeout(()=>{if(!work.has(d.id))return;work.delete(d.id);abort.abort();respond(d.id,null,failure('TIMEOUT','脚本接口调用超时'));},LIMITS.rpcMs)};
      work.set(d.id,w);
      try {
        const args=validateCall(d.method,d.args), permission=PERMISSION[d.method];
        const binding=d.binding==null?null:jsonValue(d.binding,LIMITS.input);
        if(hookActive&&!['getMessages','getMessage','getCurrentMessageId','getVariables','getCharacter','getUserName','getChatId','substituteMacros','toast','setHeight','setPanelHtml'].includes(d.method))throw failure('HOOK_REENTRANT','变量事务期间禁止其他写入和联网');
        if(permission)await guard(permission,d.method,args,ctx(abort.signal));
        if(abort.signal.aborted||!alive)throw failure('ABORTED','操作已取消');
        if(permission==='network') {
          let u;try{u=new URL(args[0].url);}catch(_){throw failure('NETWORK_DENIED','网络地址无效');}
          const forbidden=new Set([ownOrigin,...(options.forbiddenOrigins||[])]);
          if(!['http:','https:'].includes(u.protocol)||u.username||u.password||forbidden.has(u.origin)||!p.domains.includes(u.origin))throw failure('NETWORK_DENIED','此域名没有获得联网授权');
          u.hash='';args[0].url=u.href;
        }
        if(abort.signal.aborted||!alive)throw failure('ABORTED','操作已取消');
        let value;
        if(d.method==='setHeight'){height=args[0];if(iframe)iframe.style.height=height+'px';safeCallback('onHeight',height,controller);value={height};}
        else value=await options.dispatch?.(d.method,args,ctx(abort.signal,binding));
        if(!work.has(d.id)||!alive||abort.signal.aborted)return;
        respond(d.id,noSecrets(responseValue(d.method,value)));
      } catch(e) { if(work.has(d.id)&&alive){log('warn',e.code?e.message:'脚本接口未完成',e.code||'DISPATCH_ERROR');respond(d.id,null,e.code?e:failure('FAILED','脚本接口未完成'));} }
      finally {if(work.get(d.id)===w){clearTimeout(w.timer);work.delete(d.id);}}
    }
    function initialize() {
      if(!alive)return;
      iframe.contentWindow.postMessage({channel:CHANNEL,token,kind:'isolation-complete'},'*');
      update('initializing');lastPong=performance.now();
      clearTimeout(startupTimer);startupTimer=setTimeout(()=>{if(alive&&state==='initializing')initStopV0291({...initProgress,code:'INIT_TIMEOUT',message:'初始化超过 15 秒'});},15000);
      interval=setInterval(()=>{
        if(!alive)return;
        post('ping',{nonce:++nonce});
        if(document.hidden){lastPong=performance.now();return;}
        if(performance.now()-lastPong>=LIMITS.pingMs&&state==='running'){
          log('warn','脚本 5 秒未响应，可停止该脚本','UNRESPONSIVE');
          update('unresponsive','脚本无响应');
        }
      },1000);
      post('init',{runtime:makeAcornV0291.toString()+';'+makeZodV0291.toString(),html:sourceHTML,scripts:sourceScripts,plugins:sourcePlugins,mirror:sourceMirror});
    }
    function isolationUnavailable(message){
      if(options.trustFallback===true)initialize();
      else stop('blocked',message);
    }
    function cleanInitV0291(value){
      const clean=(key,size)=>{const s=typeof value[key]==='string'?value[key].slice(0,size):'';try{return noSecrets(s);}catch{return '［已移除敏感内容］';}};
      return {stage:clean('stage',100),script:clean('script',120),code:clean('code',64),message:clean('message',400)};
    }
    function initStopV0291(value){
      initFailure=cleanInitV0291(value);
      const note=['初始化失败：'+(initFailure.stage||'沙箱就绪'),initFailure.script,initFailure.code,initFailure.message].filter(Boolean).join(' · ');
      log('warn',note,initFailure.code);stop('paused',note);
    }
    function receive(e) {
      if(!alive||!iframe)return;
      const d=e.data;
      if(e.source===iframe.contentWindow) {
        if(!plain(d)||d.channel!==CHANNEL||d.token!==token)return;
        if(d.kind==='loader-pulse'&&state==='probing')loaderTicks.push(performance.now());
        if(d.kind==='loader-ready'&&!loaded){loaded=true;iframe.contentWindow.postMessage({channel:CHANNEL,token,kind:'load',srcdoc:childDocument},'*');}
        if(d.kind==='child-created')try{child=iframe.contentWindow.frames[0];}catch(_){stop('blocked','无法验证子沙箱窗口');}
        return;
      }
      if(!child)try{child=iframe.contentWindow.frames[0]||null;}catch(_){}
      try{if(e.source===iframe.contentWindow.frames[1]){if(plain(d)&&d.channel===CHANNEL&&d.token===token&&d.kind==='sentinel-pulse'&&state==='probing')sentinelTicks.push(performance.now());return;}}catch(_){}
      if(e.source!==child)return;
      const ackV0281=plain(d)&&d.channel===CHANNEL&&d.token===token&&['mirror-ack','view-ack','hook-result'].includes(d.kind)&&pushes.get(d.id)?.kind===d.kind;
      const layoutV0281=!ackV0281&&plain(d)&&(['height','snapshot'].includes(d.kind)||(state==='initializing'&&d.kind==='init-stage'&&d.channel===CHANNEL&&d.token===token)),now=performance.now();
      if(layoutV0281){receive.layoutTimesV0281=(receive.layoutTimesV0281||[]).filter(t=>now-t<1000);receive.layoutTimesV0281.push(now);
      if(receive.layoutTimesV0281.length>LIMITS.perSecond*4){log('warn','脚本界面刷新过于频繁，已暂停','MESSAGE_FLOOD');stop('paused','脚本消息过于频繁');return;}}
      else if(!ackV0281){times=times.filter(t=>now-t<1000);times.push(now);
      if(times.length>LIMITS.perSecond){log('warn','脚本消息超过每秒 50 条，已暂停','MESSAGE_FLOOD');stop('paused','脚本消息过于频繁');return;}}
      if(!plain(d)||d.channel!==CHANNEL||d.token!==token)return;
      const envelope={boot:['networkBlocked'],'cpu-done':[],pong:['nonce'],running:[],'init-stage':['stage','script'],'init-error':['stage','script','code','message'],'init-diagnostic':['stage','script','code','message'],call:['id','method','args','binding'],cancel:['id'],'mirror-ack':['id','epoch','revision','viewEpoch','error'],'view-ack':['id','error'],'hook-result':['id','args','variables','handled','error','schemaIssues'],log:['level','message'],height:['height'],snapshot:['html']}[d.kind];
      if(!envelope||Object.keys(d).some(k=>!['channel','token','kind',...envelope].includes(k)))return;
      if(['mirror-ack','view-ack','hook-result'].includes(d.kind)){
        const item=pushes.get(d.id);if(!item||item.kind!==d.kind)return;
        pushes.delete(d.id);clearTimeout(item.timer);
        if(d.error)item.reject(failure(String(d.error.code||'FAILED').slice(0,80),String(d.error.message||'操作失败').slice(0,300)));
        else try{item.resolve(noSecrets(jsonValue(d,LIMITS.input,false)));}catch(x){item.reject(x);}return;
      }
      if(d.kind==='boot'&&state==='starting') {
        if(d.networkBlocked!==true){isolationUnavailable('浏览器未执行网络隔离策略，已保持静态显示');return;}
        update('probing');
        const probe=()=>new Promise(resolve=>{
          if(!alive){resolve();return;}
          const begin=performance.now();cpuTicks=[begin];loaderTicks=[begin];sentinelTicks=[begin];
          cpuTimer=setInterval(()=>cpuTicks.push(performance.now()),10);post('cpu-probe');
          setTimeout(()=>{
            clearInterval(cpuTimer);const end=performance.now();cpuTicks.push(end);loaderTicks.push(end);sentinelTicks.push(end);
            if(alive){
              const timely=ticks=>ticks.length>=15&&Math.max(...ticks.slice(1).map((t,i)=>t-ticks[i]))<=140;
              if(!cpuDone||!timely(cpuTicks))isolationUnavailable('当前浏览器无法隔离脚本 CPU，已保持静态显示');
              else if(!timely(loaderTicks)||!timely(sentinelTicks))isolationUnavailable('浏览器将多个沙箱放在同一 CPU 线程，无法保证单独停止，已保持静态显示');
              else {
                initialize();
              }
            }
            resolve();
          },430);
        });
        cpuProbeChain=cpuProbeChain.then(probe,probe);
      } else if(d.kind==='cpu-done'&&state==='probing')cpuDone=true;
      else if(d.kind==='pong'&&d.nonce===nonce){lastPong=now;if(state==='unresponsive')update('running');}
      else if(d.kind==='running'&&['initializing','unresponsive'].includes(state)){clearTimeout(startupTimer);update('running');settle();}
      else if(d.kind==='init-stage'&&state==='initializing')initProgress=cleanInitV0291(d);
      else if(d.kind==='init-diagnostic'&&['initializing','running'].includes(state)){initFailure=cleanInitV0291(d);safeCallback('onState',summary(),controller);}
      else if(d.kind==='init-error'&&state==='initializing')initStopV0291(d);
      else if(d.kind==='call'&&['running','initializing'].includes(state)){call(d);}
      else if(d.kind==='cancel'&&typeof d.id==='string'){const w=work.get(d.id);if(w){clearTimeout(w.timer);w.abort.abort();work.delete(d.id);}}
      else if(d.kind==='log'&&typeof d.message==='string'){try{log(['error','warn','info'].includes(d.level)?d.level:'info',noSecrets(d.message));}catch{log('warn','［已移除敏感内容］');}}
      else if(d.kind==='height'&&Number.isFinite(d.height)){height=Math.max(20,Math.min(LIMITS.height,Math.round(d.height)));iframe.style.height=height+'px';safeCallback('onHeight',height,controller);}
      else if(d.kind==='snapshot'&&typeof d.html==='string'&&d.html.length<=LIMITS.snapshot){lastSnapshot=d.html;safeCallback('onSnapshot',lastSnapshot,controller);}
    }
    let sourceHTML='', sourceScripts=[], sourcePlugins=[], childDocument='',sourceMirror=null;
    function requestPush(kind,fields,reply,timeout=LIMITS.rpcMs){
      if(!alive||!['running','initializing'].includes(state))return Promise.reject(failure('NOT_RUNNING','运行域尚未就绪'));
      const id='h'+(++pushId);return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{pushes.delete(id);if(kind==='hook')post('hook-cancel',{id});reject(failure('TIMEOUT','运行域响应超时'));},Math.max(1,Math.min(LIMITS.rpcMs,timeout)));pushes.set(id,{kind:reply,resolve,reject,timer});post(kind,{id,...fields});});
    }

    const controller={ready,get iframe(){return iframe;},getState:summary,getLogs:()=>logRows.map(x=>({...x})),getSnapshot:()=>lastSnapshot,guard,
      async updateMirror(value){sourceMirror=noSecrets(jsonValue(value,LIMITS.output,true));return requestPush('mirror',{value:sourceMirror},'mirror-ack');},
      async setView(html,mirror){sourceHTML=text(html,LIMITS.scripts);sourceMirror=noSecrets(jsonValue(mirror,LIMITS.output,true));return requestPush('view',{html:sourceHTML,mirror:sourceMirror},'view-ack');},
      async mutableEvent(name,args,{variables,timeout=LIMITS.rpcMs}={}){if(hookActive)throw failure('HOOK_REENTRANT','变量事务已在运行');hookActive=true;try{return await requestPush('hook',{name,args:noSecrets(jsonValue(args,LIMITS.input,false)),variables:variables===undefined?undefined:noSecrets(jsonValue(variables,LIMITS.input,false))},'hook-result',timeout);}finally{hookActive=false;}},
      destroy:(why='已停止')=>stop('destroyed',why),pause:(why='已暂停')=>stop('paused',why),
      setPermissions(next){p=permissions(next,ownOrigin);post('module-network',{value:{network:p.network,domains:p.domains}});if(!p.run)stop('paused','脚本权限已关闭');return summary();},
      event(name,value={}){if(alive&&['running','initializing'].includes(state))post('event',{name,value:noSecrets(eventValue(name,value))});}};
    instances.add(controller);
    startupTimer=setTimeout(()=>{if(alive&&['checking','starting','probing'].includes(state))stop('blocked','浏览器安全检查超时，已保持静态显示');},LIMITS.rpcMs);
    (async()=>{
      try {
        if(disabled||!p.run){stop('blocked',disabled?'全局脚本开关已关闭':'尚未允许此卡运行脚本');return;}
        if(!['http:','https:'].includes(root.location.protocol)){stop('blocked','此环境不能提供网络隔离响应头，已保持静态显示');return;}
        const programs=validateProgramsV028(options);sourceHTML=programs.html;sourceScripts=programs.scripts;sourcePlugins=programs.plugins;
        sourceMirror=noSecrets(jsonValue(options.mirror||{epoch:token,revision:0,viewEpoch:0,total:0,lastFloor:-1,activeFloor:null,activeMessageId:null,rows:[],snapshots:{},scopes:{chat:{},global:{}}},LIMITS.output,true));
        const url=new URL(options.loaderURL||'sandbox-v026',root.location.href);
        if(url.origin!==ownOrigin||url.search||url.hash)throw failure('LOADER_URL','必须使用本站的可信隔离载入页');
        const response=await root.fetch(url.href,{credentials:'same-origin',redirect:'error',cache:'no-store',signal:lifecycle.signal});
        if(!response.ok)throw failure('NETWORK_HEADER','无法读取本站隔离载入页');
        const strict=headerIsDenyAll(response.headers.get('Connection-Allowlist'));
        if(!strict&&options.trustFallback!==true)throw failure('NETWORK_HEADER','部署未提供严格的网络隔离响应头');
        const loaderText=await response.text();
        if(!loaderText.includes('MIZUKI_SANDBOX_LOADER_V026'))throw failure('LOADER_ASSET','隔离载入页不是本版本可信资源');
        const checkURL=url.href+'?mizuki-network-probe=1';
        const control=strict&&await controlProbe(checkURL,lifecycle.signal);
        if(!control&&options.trustFallback!==true)throw failure('NETWORK_CONTROL','无法建立可达的网络正对照，已保持静态显示');
        if(!alive)return;
        const probeURL=control?checkURL:'';
        const initialCSP=control?runtimeCSP().replace("connect-src 'none'",'connect-src '+ownOrigin):runtimeCSP();
        const cfg={token,probeURL,baseURL:root.location.href,methods:METHODS,events:EVENTS,runtimeCSP:runtimeCSP(),network:{network:p.network,domains:p.domains},shared:options.shared===true};
        childDocument='<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="'+attr(initialCSP)+'"><script>'+classifyMvuBundleUrlV028.toString()+';'+installSharedCoreV028.toString()+';'+createModuleLoaderV0291.toString()+';'+installMvuSchemaV0291.toString()+';('+bootstrap.toString()+')('+js(cfg)+');<\/script></head><body></body></html>';
        root.addEventListener('message',receive);
        iframe=document.createElement('iframe');iframe.className='mizuki-script-sandbox';iframe.title=options.title||'角色脚本隔离界面';
        // Only this fixed, trusted loader is same-origin. Origin-restricting it
        // would force nested srcdoc children into its renderer in Chromium,
        // defeating independent Stop. All card/plugin code lives exclusively
        // in the loader's strictly opaque sandbox="allow-scripts" child.
        iframe.setAttribute('sandbox','allow-scripts allow-same-origin');iframe.setAttribute('referrerpolicy','no-referrer');
        iframe.style.cssText='display:block;width:100%;height:20px;max-height:8000px;border:0;';
        iframe.src=url.href+'#'+token;
        update('starting');(options.container||document.body).appendChild(iframe);
      } catch(e) {if(alive){log('warn',e.code?e.message:'无法启动脚本隔离环境',e.code||'START_FAILED');stop('blocked',e.code?e.message:'无法启动脚本隔离环境');}}
    })();
    return controller;
  }

  function validateProgramsV028(options={}) {
    const codeText=code=>{if(typeof code!=='string')throw failure('BAD_ARGUMENT','脚本必须是文本');if(new TextEncoder().encode(code).byteLength>LIMITS.scripts)throw failure('CODE_LIMIT','单个脚本超过 4 MiB');return code;};
    const list=rows=>{if(!Array.isArray(rows)||rows.length>100)throw failure('CODE_LIMIT','脚本列表过大');return rows.map(s=>({id:String(s.id||''),name:String(s.name||''),code:codeText(s.code||'')}));};
    const html=codeText(options.html||''),scripts=list(options.scripts||[]),plugins=list(options.plugins||[]);
    if(new TextEncoder().encode(html).byteLength+[...scripts,...plugins].reduce((n,s)=>n+new TextEncoder().encode(s.code).byteLength,0)>LIMITS.totalCode)throw failure('CODE_LIMIT','脚本总大小超过 12 MiB');
    return {html,scripts,plugins};
  }

  function controlProbe(probeURL, signal) {
    // An ordinary opaque iframe must reach the SAME trusted URL. The restricted
    // child must fail. Offline/network-blocked environments cannot false-pass.
    return new Promise(resolve=>{
      const token=randomToken(),frame=document.createElement('iframe');
      frame.sandbox='allow-scripts';frame.style.display='none';frame.referrerPolicy='no-referrer';
      let finished=false;
      const done=value=>{if(finished)return;finished=true;clearTimeout(timer);root.removeEventListener('message',receive);signal?.removeEventListener('abort',abort);frame.remove();resolve(value);};
      const receive=e=>{if(e.source===frame.contentWindow&&plain(e.data)&&e.data.token===token&&e.data.kind==='network-control')done(e.data.ok===true);};
      const abort=()=>done(false),timer=setTimeout(()=>done(false),4000);
      root.addEventListener('message',receive);signal?.addEventListener('abort',abort,{once:true});
      if(signal?.aborted){done(false);return;}
      const origin=new URL(probeURL).origin;
      const code='fetch('+js(probeURL)+',{mode:"no-cors",credentials:"include",cache:"no-store"}).then(()=>parent.postMessage({kind:"network-control",token:'+js(token)+',ok:true},"*"),()=>parent.postMessage({kind:"network-control",token:'+js(token)+',ok:false},"*"))';
      frame.srcdoc='<!doctype html><meta http-equiv="Content-Security-Policy" content="'+attr("default-src 'none'; script-src 'unsafe-inline'; connect-src "+origin)+ '"><script>'+code+'<\/script>';
      document.body.appendChild(frame);
    });
  }
  function destroyAll(reason='已停止全部脚本'){for(const c of [...instances])c.destroy(reason);}
  function setDisabled(value){disabled=value===true;if(disabled)destroyAll('全局脚本开关已关闭');return disabled;}
  return Object.freeze({version:'0.28.0',apiVersion:1,create,destroyAll,setDisabled,isDisabled:()=>disabled,
    activeCount:()=>instances.size,LIMITS,EVENTS,METHODS,PERMISSION,normalizePermissions:permissions,normalizeDomains:domains,
    validateCall,responseValue,eventValue,headerIsDenyAll,runtimeCSP,classifyMvuBundleUrlV028,validateProgramsV028});
});


