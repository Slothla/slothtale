/* v0.8 integration: execute scripts extracted from delivered HTML.
 * Test-only in-memory instrumentation replaces start/UI, never the delivered file.
 * Actual API adapter + MizukiStore + send/generate/reroll/fork/delete/prompt/backup.
 * fetch, DOM and IndexedDB transport are deterministic test doubles, no network.
 */
'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const ROOT=path.resolve(__dirname,'..'),HTML_PATH=process.env.MIZUKI_HTML||path.join(ROOT,'Mizuki_SmallPack_v0.8.3/index.html'),HTML=fs.readFileSync(HTML_PATH,'utf8');
const CARD_DIR=process.env.MIZUKI_CARD||[path.join(ROOT,'dev081/Mizuki_v0.8.1_开发包/测试卡/Lina_Hart'),path.join(ROOT,'测试卡/Lina_Hart')].find(p=>fs.existsSync(p));
const SCRIPTS=[...HTML.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map(m=>({attrs:m[1],code:m[2]}));
const normalized=x=>JSON.parse(JSON.stringify(x)),cl=x=>structuredClone(x),lina=JSON.parse(fs.readFileSync(path.join(CARD_DIR,'07_Tracker.json'),'utf8'));
class Element{
 constructor(name='div'){this.tagName=name.toUpperCase();this.nodeType=name==='#text'?3:name==='#fragment'?11:1;this.childNodes=[];this.attrs={};this.dataset={};this.style={};this.listeners={};this._text='';this.value='';this.hidden=false;this.checked=false;this.disabled=false;this.open=false;this.scrollTop=0;this.scrollHeight=1000;this.clientHeight=600;this.parentElement=null;this.className='';const classes=()=>new Set(String(this.className||'').split(/\s+/).filter(Boolean));const change=fn=>{const c=classes();const value=fn(c);this.className=[...c].join(' ');return value};this.classList={add:(...names)=>change(c=>names.forEach(n=>c.add(n))),remove:(...names)=>change(c=>names.forEach(n=>c.delete(n))),contains:n=>classes().has(n),toggle:(n,force)=>change(c=>{const value=force===undefined?!c.has(n):force;if(value)c.add(n);else c.delete(n);return value})};}
 get children(){return this.childNodes.filter(n=>n.nodeType===1)}
 get firstChild(){return this.childNodes[0]||null}get lastChild(){return this.childNodes.at(-1)||null}
 get isConnected(){return !!this._root||!!this.parentElement?.isConnected}
 get nextSibling(){return this.parentElement?.childNodes[this.parentElement.childNodes.indexOf(this)+1]||null}
 get nextElementSibling(){let node=this.nextSibling;while(node&&node.nodeType!==1)node=node.nextSibling;return node}
 get previousElementSibling(){if(!this.parentElement)return null;const i=this.parentElement.childNodes.indexOf(this);return this.parentElement.childNodes.slice(0,i).findLast(n=>n.nodeType===1)||null}
 append(...nodes){for(let n of nodes){if(typeof n==='string'){const t=new Element('#text');t.textContent=n;n=t}if(n.nodeType===11){this.append(...n.childNodes);continue}if(n.parentElement)n.remove();n.parentElement=this;this.childNodes.push(n)}}
 prepend(...nodes){for(const node of nodes.reverse())this.insertBefore(node,this.firstChild)}
 insertBefore(node,ref){if(node===ref)return node;if(node.parentElement)node.remove();const i=ref==null?this.childNodes.length:this.childNodes.indexOf(ref);if(i<0)throw Error('Missing reference child');node.parentElement=this;this.childNodes.splice(i,0,node);return node}
 replaceWith(node){const parent=this.parentElement;if(!parent)return;parent.insertBefore(node,this);this.remove()}
 replaceChildren(...nodes){for(const n of this.childNodes)n.parentElement=null;this.childNodes=[];this._text='';this.append(...nodes)}
 remove(){if(this.parentElement){const p=this.parentElement;p.childNodes=p.childNodes.filter(n=>n!==this);this.parentElement=null}}
 set textContent(v){for(const n of this.childNodes)n.parentElement=null;this.childNodes=[];this._text=String(v)}get textContent(){return this._text+this.childNodes.map(n=>n.textContent).join('')}
 setAttribute(k,v){this.attrs[k]=String(v)}getAttribute(k){return this.attrs[k]??null}
 addEventListener(k,f){(this.listeners[k]||=[]).push(f)}removeEventListener(k,f){this.listeners[k]=(this.listeners[k]||[]).filter(x=>x!==f)}
 matches(selector){return selector.split(',').some(s=>{s=s.trim();if(s[0]==='.')return this.classList.contains(s.slice(1));if(s[0]==='#')return this.id===s.slice(1);const data=s.match(/^\[data-([\w-]+)(?:="([^"]*)")?\]$/);if(data){const key=data[1].replace(/-([a-z])/g,(_,ch)=>ch.toUpperCase());return Object.hasOwn(this.dataset,key)&&(data[2]===undefined||String(this.dataset[key])===data[2])}return this.tagName?.toLowerCase()===s})}
 closest(selector){return this.matches(selector)?this:this.parentElement?.closest(selector)||null}
 querySelector(selector){if(selector==='.content'&&this._content)return this._content;return this.querySelectorAll(selector)[0]||null}querySelectorAll(selector){const out=[];const walk=n=>{for(const c of n.childNodes||[]){if(c.matches(selector))out.push(c);walk(c)}};walk(this);return out}
 getBoundingClientRect(){return {top:0,left:0,width:600,height:400}}focus(){}showModal(){this.open=true}close(v){if(v!==undefined)this.returnValue=v;this.open=false;for(const f of this.listeners.close||[])f({target:this})}click(){this.onclick?.({target:this})}
}
class MemoryDatabase{
 constructor(){this.maps=Object.fromEntries(['meta','chatIndex','chats','characters','secrets','snapshots','roleAssets','assetBlobs'].map(n=>[n,new Map()]));this.events=[];this.name='test-double-memory-idb';}
 close(){}
 transaction(storeNames,mode='readonly'){
  const names=Array.isArray(storeNames)?storeNames:[storeNames],db=this,writable=mode==='readwrite';
  const local=Object.fromEntries(names.map(n=>[n,writable?new Map([...db.maps[n]].map(([k,v])=>[k,cl(v)])):db.maps[n]]));
  const tx={active:true,pending:0,error:null,objectStore(name){if(!names.includes(name))throw Error('Unknown store '+name);const map=local[name],keyPath=({roleAssets:'roleId',assetBlobs:'hash'})[name]||(['meta','secrets'].includes(name)?'key':'id');return {
   getKey:key=>request(()=>map.has(key)?key:undefined),getAllKeys:()=>request(()=>[...map.keys()]),
   get:key=>request(()=>cl(map.get(key))),getAll:()=>request(()=>cl([...map.values()])),put:value=>request(()=>{if(!writable)throw Error('Readonly write');const v=cl(value);if(v[keyPath]===undefined)throw Error('Missing '+keyPath);map.set(v[keyPath],v);return v[keyPath]}),
   add:value=>request(()=>{
    if(!writable)throw Error('Readonly write');
    const record=cl(value),key=record[keyPath];
    if(key===undefined)throw Error('Missing '+keyPath);
    if(map.has(key))throw Object.assign(Error('Record already exists'),{name:'ConstraintError'});
    map.set(key,record);return key;
   }),
   delete:key=>request(()=>{map.delete(key)}),clear:()=>request(()=>map.clear()),index:key=>({getAll:value=>request(()=>cl([...map.values()].filter(v=>v[key]===value)))})};},
   abort(){if(!this.active)return;this.active=false;this.error=Error('Transaction aborted');setImmediate(()=>this.onabort?.({target:this}))}
  };
  function complete(){if(!tx.active||tx.pending)return;tx.active=false;if(writable)for(const n of names)db.maps[n]=local[n];db.events.push({type:'transaction',stores:names,mode});tx.oncomplete?.({target:tx})}
  function request(action){if(!tx.active)throw Error('Inactive test transaction');const req={result:undefined,error:null};tx.pending++;setImmediate(()=>{if(!tx.active)return;try{req.result=action();req.onsuccess?.({target:req})}catch(error){req.error=error;tx.error=error;req.onerror?.({target:req});tx.abort()}finally{tx.pending--;setImmediate(complete)}});return req;}
  setImmediate(complete);return tx;
 }
}
function jsonResponse(payload,spec={}){
 if(spec.status&&spec.status!==200)return new Response(JSON.stringify({error:{message:spec.error||'Injected server failure'}}),{status:spec.status,headers:{'content-type':'application/json'}});
 if(spec.sse){const events=[{choices:[{index:0,delta:{content:spec.text||'Streaming fictional reply.'}}]},{choices:[{index:0,delta:{},finish_reason:spec.finishReason||'stop'}]},{choices:[],usage:spec.usage}];return new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+'data: [DONE]\n\n',{status:200,headers:{'content-type':'text/event-stream'}})}
 if(spec.sseIncomplete){const event={choices:[{index:0,delta:{content:spec.text||'partial body'}}]};return new Response('data: '+JSON.stringify(event)+'\n\n',{status:200,headers:{'content-type':'text/event-stream'}})}
 return new Response(JSON.stringify({id:'mock-result',object:'chat.completion',model:payload.model,choices:[{index:0,message:{role:'assistant',content:spec.text??'A complete fictional test reply.',...(spec.refusal?{refusal:spec.refusal}:{})},finish_reason:spec.finishReason||'stop'}],usage:spec.usage===undefined?{prompt_tokens:111,completion_tokens:22,total_tokens:133}:spec.usage}),{status:200,headers:{'content-type':'application/json'}});
}
function simulateState(body){const out={},v=body.currentState,e=body.evidence.content||'',has=k=>body.fields.some(f=>f.key===k),set=(k,x)=>{if(has(k))out[k]=x};if(has('pings'))set('pings',v.pings+1);if(has('clock')){const [h,m]=v.clock.split(':').map(Number),n=(h*60+m+10)%1440;set('clock',String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0'))}if(/KEY=(\w+)/.test(e))set('probe',e.match(/KEY=(\w+)/)[1]);set('trust_step',/help/i.test(e)?1:0);if(/CHECK/.test(e))set('watch',v.watch+(e.match(/CHECK/g)||[]).length);return out;}
async function createEnv(options={}){
 const activeScripts=options.htmlPath?[...fs.readFileSync(options.htmlPath,'utf8').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)].map(m=>({attrs:m[1],code:m[2]})):SCRIPTS;
 const ui={},get=id=>ui[id]||(ui[id]=Object.assign(new Element(),{id,_root:true})),document={getElementById:get,createElement:n=>new Element(n),createTextNode:t=>{const e=new Element('#text');e.textContent=t;return e},createDocumentFragment:()=>new Element('#fragment'),documentElement:Object.assign(new Element('html'),{_root:true}),body:Object.assign(new Element('body'),{_root:true}),activeElement:null};
 // Document is an EventTarget in browsers. Keep lifecycle listeners in the DOM
 // double so installing the foreground plugin-update hook does not fail startup.
 // No browser visibility or network behavior is claimed by this Node harness.
 document.listeners={};document.visibilityState='hidden';
 document.addEventListener=Element.prototype.addEventListener;
 document.removeEventListener=Element.prototype.removeEventListener;
 document.dispatchEvent=event=>{for(const fn of [...document.listeners[event.type]||[]])fn.call(document,event);return true;};
 document.querySelectorAll=selector=>[...document.documentElement.querySelectorAll(selector),...document.body.querySelectorAll(selector)];
 document.querySelector=selector=>document.querySelectorAll(selector)[0]||null;
 for(const s of activeScripts){const id=s.attrs.match(/id="([^"]+)"/)?.[1];if(id)get(id).textContent=s.code;}
 const env={calls:[],chatResponses:[],summaryResponses:[],importResponses:[],trackerFailures:[],errors:[],toasts:[],ui,dom:document,db:new MemoryDatabase(),trackerHandler:null,usageMode:options.usageMode||'deepseek'};
 const defaultUsage=()=>({prompt_tokens:1000,completion_tokens:100,total_tokens:1100,...(env.usageMode==='deepseek'?{prompt_cache_hit_tokens:900,prompt_cache_miss_tokens:100}:env.usageMode==='openrouter'?{prompt_tokens_details:{cached_tokens:850}}:{})});let sequence=0;
 const context=vm.createContext({console,structuredClone,TextEncoder,TextDecoder,Blob,File,Uint8Array,ArrayBuffer,DataView,DecompressionStream,btoa,atob,AbortController,DOMException,URL,Response,Headers,ReadableStream,Date,Math,Map,Set,document,CSS:{escape:s=>String(s)},AbortSignal,
  crypto:{randomUUID:()=>`test-id-${++sequence}`,subtle:crypto.webcrypto.subtle},navigator:{userAgent:'Node integration harness',storage:{}},matchMedia:()=>({matches:false,addEventListener(){}}),innerHeight:900,location:{protocol:'https:',hostname:'test.invalid',origin:'https://test.invalid'},localStorage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},
  setTimeout,clearTimeout,setInterval,clearInterval,queueMicrotask,requestAnimationFrame:f=>f(),confirm:()=>true,
  fetch:async(url,opts)=>{if(opts.signal?.aborted)throw new DOMException('Stopped','AbortError');const payload=JSON.parse(opts.body);const stateCall=payload.messages[0]?.content?.startsWith('You update an external fictional state tracker.');let body=null;if(stateCall)body=JSON.parse(payload.messages[1].content);const summaryCall=/continuity archivist|Compress this factual summary/.test(payload.messages[0]?.content||'');const importCall=/convert an imported roleplay chat log/.test(payload.messages[0]?.content||'');const kind=stateCall?'tracker-'+body.side:summaryCall?'summary':importCall?'import':'chat';const call={kind,url,payload:normalized(payload),method:opts.method,credentials:opts.credentials,redirect:opts.redirect,hasAuth:!!opts.headers.Authorization};if(body){call.body=body;call.rawRequest=opts.body}call.rawRequest=opts.body;env.calls.push(call);
   if(stateCall){call.persistedAssistant=[...env.db.maps.chats.values()].some(c=>c.messages.at(-1)?.role==='assistant'&&c.messages.at(-1)?.kind!=='greeting');const fail=env.trackerFailures.findIndex(x=>x===body.side);if(fail>=0){env.trackerFailures.splice(fail,1);return jsonResponse(payload,{status:503,error:'Injected state model failure'})}const updates=env.trackerHandler?env.trackerHandler(body):simulateState(body);return jsonResponse(payload,{text:JSON.stringify(updates),usage:defaultUsage()})}
   const spec=(summaryCall?env.summaryResponses:importCall?env.importResponses:env.chatResponses).shift()||(summaryCall?{text:'Factual memory #'+env.calls.filter(c=>c.kind==='summary').length}:importCall?{text:JSON.stringify({character_name:'Lina Hart',character_definition:'Adult lighthouse keeper.',scenario:'Lighthouse.',plot_memory:'Synthetic chronological memory.',lore:[],uncertain:''})}:{});if(spec.usage===undefined)spec.usage=defaultUsage();if(spec.throw)throw Error(spec.throw);return jsonResponse(payload,spec);
  },
  testUI:{row:()=>{const row=new Element('article');row._content=new Element('div');row.append(row._content);return row},error:e=>env.errors.push({message:e.message,name:e.name,code:e.code}),toast:s=>env.toasts.push(s)}
 });context.window=context;
 const instrumentation=`
 const originalUI={messageNode,renderChat,renderMemory,renderSettings,renderTrackerHUD,renderText};
 if(typeof siteConfirm==='function')siteConfirm=async()=>true;
 ${options.importAsCopy ? "askChoice=async(title,message,choices)=>{if(!choices.some(([key])=>key==='copy'))throw Error('Missing import copy choice');return {value:'copy'}};" : ''}
 if(typeof sitePrompt==='function')sitePrompt=async()=>null;
 renderAll=function(){};renderList=function(){};renderCharacters=function(){};renderChat=function(){};renderTrackerHUD=function(){};updateButtons=function(){};renderSettings=function(){};renderMemory=function(){};
 messageNode=function(){return testUI.row()};renderText=function(el,raw){el.textContent=raw};scrollBottom=function(){};showError=function(e){testUI.error(e)};showToast=function(s){testUI.toast(s)};
 globalThis.AppTest={send,generate,reroll,forkAt,deleteFromMessage,promptMessages,createChat,selectChat,fullBackup,importBackup,retryTrackerState,editTrackerValue,prepareTrackerRound,finishTrackerRound,ODImport,ODTracker,API,Content,originalUI,odParseText,readChatExport,loadImportFile,runImport,applyImport,renderModelPreset,MODEL_PRESETS,editMessage,normalizeSettings,defaultSettings,summarizeMemory,repairMemory,persistChat,completedReplies,rewindMemoryBeforeIndex,
 ...(typeof ensureContextWindow==='function'?{ensureContextWindow}:{}),...(typeof ContextWindow!=='undefined'?{ContextWindow}:{}),...(typeof CacheUsage!=='undefined'?{CacheUsage}:{}),
 async setChat(chat){currentChat=chat;await db.putChat(chat)}, async reloadChat(){const id=currentChat.id;currentChat=null;await selectChat(id)},
 get chat(){return currentChat},get character(){return currentCharacter},get settings(){return state.settings},get store(){return db},get loading(){return loading},get rawCard(){return CARD},
 async seed(character,settings,store){db=store;state.settings=normalizeSettings({provider:'custom',streaming:false,autoMemoryInterval:'0',backupPreset:'off',contentCalibration:false,...settings,profiles:{...defaultSettings.profiles,custom:{id:'custom',baseUrl:'https://api.test.invalid/v1',model:'chat-test',apiFlavor:'generic',rememberKey:false}}});characters=[character];currentCharacter=character;currentChat=null;uiReady=true;homeVisible=false;liveKeys.set(secretId(profile()),'test-key-not-real');await db.putCharacter(character);await db.putSettings(state.settings);await db.setMeta('defaultCharacterId',character.id);await createChat();}
 };
 `;
 for(const s of activeScripts){
  if(/type=["']application\/ld\+json["']/i.test(s.attrs)){JSON.parse(s.code);continue}
  if(/application\/json/.test(s.attrs)||!s.code.trim())continue;let code=s.code;if(code.includes('const CARD=JSON.parse')){assert.ok(/\nstart\(\);\s*\n\}\)\(\);/.test(code),'Production bootstrap marker changed');code=code.replace(/\nstart\(\);\s*\n\}\)\(\);/,instrumentation+'\n})();')}vm.runInContext(code,context,{filename:'production-index-script.js'});}
 env.api=context.AppTest;env.context=context;env.store=new context.MizukiStore(env.db);
 const entries=[];for(const n of ['01_APD.txt','02_ED.txt','03_Scenario.txt','04_Intro.txt','05_Greeting.txt','05_Greeting_zh.txt','06_Notes.txt','07_Tracker.json']){const b=fs.readFileSync(path.join(CARD_DIR,n));entries.push(env.api.ODImport.entryFromBytes(n,b,entries.length))}
 const prep=env.api.ODImport.prepare(entries,{}, {name:'Lina Hart',personality:'Dry humor of {{char}}.',age:'27',occupation:'Lighthouse keeper',relationship:'Rescued {{user}}',hobby:'Radios',fetish:''});assert.equal(prep.conflicts.length,0);
 const character={id:'lina',name:'Lina Hart',displayName:'Lina Hart',builtIn:false,od:normalized(prep.od),cardV2:normalized(env.api.ODImport.toV2(prep.od,lina)),tracker:{definition:cl(lina),enabled:options.trackerEnabled!==false,revision:'rev-lina'},intro:prep.od.fields.intro,supplement:'',lore:[],createdAt:new Date().toISOString()};
 await env.api.seed(character,{userName:'Alex',userPersona:'I am {{user}}.',...(options.settings||{})},env.store);
 env.send=async text=>{get('messageBox').value=text;await env.api.send()};env.values=()=>normalized(env.api.chat.tracker.values);env.lastReply=()=>env.api.chat.messages.filter(m=>m.role==='assistant'&&m.kind!=='greeting').at(-1);
 return env;
}

module.exports={createEnv,Element,MemoryDatabase,normalized,HTML,HTML_PATH,SCRIPTS,ROOT,CARD_DIR};
