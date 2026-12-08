function installSharedCoreV028(api, helpers) {
  'use strict';
  const {root, error, rpc, log} = helpers;
  const schema=()=>helpers.schema?.();
  const events = Object.freeze({VARIABLE_INITIALIZED:'mag_variable_initialized', VARIABLE_UPDATE_STARTED:'mag_variable_update_started',
    COMMAND_PARSED:'mag_command_parsed', SINGLE_VARIABLE_UPDATED:'mag_variable_updated', VARIABLE_UPDATE_ENDED:'mag_variable_update_ended', BEFORE_MESSAGE_UPDATE:'mag_before_message_update'});
  const eventNames = new Set(Object.values(events)), registry = new Map(), waiting = new Map(), mutableListeners = new Map();
  let mirror = null, activeHook = null, nativeLogged = false;
  const forbidden = /^(?:__proto__|prototype|constructor)$/;
  function copy(value, maximum = 3145728) {
    let nodes=0,size=0;const seen=new Set();
    function walk(v,depth) {
      if(++nodes>12000||depth>20)throw error('PAYLOAD_LIMIT','数据层级或项数过多');
      if(v===null||typeof v==='boolean'){size+=8;return v;}
      if(typeof v==='number'&&Number.isFinite(v)){size+=24;return v;}
      if(typeof v==='string'){size+=v.length*2;if(size>maximum)throw error('PAYLOAD_LIMIT','数据过大');return v;}
      if(!v||typeof v!=='object'||seen.has(v)||(!Array.isArray(v)&&Object.getPrototypeOf(v)!==Object.prototype&&Object.getPrototypeOf(v)!==null))throw error('BAD_PAYLOAD','只接受有限 JSON 数据');
      seen.add(v);const out=Array.isArray(v)?[]:{};
      for(const k of Object.keys(v)){if(forbidden.test(k))throw error('FORBIDDEN_FIELD','禁止的变量字段');if(!Array.isArray(v))size+=k.length*2;out[k]=walk(v[k],depth+1);}seen.delete(v);return out;
    }
    const out=walk(value,0);if(size>maximum)throw error('PAYLOAD_LIMIT','数据过大');return out;
  }
  function seed(value) {
    if(!value||typeof value.epoch!=='string'||!Number.isSafeInteger(value.revision)||!Array.isArray(value.rows))throw error('BAD_MIRROR','宿主镜像无效');
    if(mirror&&value.epoch===mirror.epoch&&(value.revision<mirror.revision||value.viewEpoch<mirror.viewEpoch))throw error('STALE_MIRROR','忽略过期镜像');
    mirror=copy(value);return {epoch:mirror.epoch,revision:mirror.revision,viewEpoch:mirror.viewEpoch};
  }
  function requireMirror() {if(!mirror)throw error('MIRROR_NOT_READY','读取镜像尚未就绪');return mirror;}
  function indexOf(value, defaultFloor) {
    const m=requireMirror();let n=value;
    if(n===undefined||n==='latest')n=defaultFloor===undefined?m.lastFloor:defaultFloor;
    if(typeof n==='string'&&/^-?\d+$/.test(n.trim()))n=Number(n.trim());
    if(Number.isSafeInteger(n)&&n<0)n=m.total+n;
    if(!Number.isSafeInteger(n)||n<0||n>=m.total)throw error('MESSAGE_OUT_OF_RANGE','消息楼层超出当前对话范围');return n;
  }
  function rowAt(n) {
    const row=requireMirror().rows.find(x=>x.index===n);
    if(!row)throw error('MIRROR_MISS','这条消息不在同步镜像中，请用 getChatMessagesAsync 读取');return row;
  }
  function snapshot(n) {
    const row=rowAt(n),m=requireMirror();
    if(!Object.prototype.hasOwnProperty.call(m.snapshots||{},row.id))throw error('MIRROR_MISS','这条消息的变量快照不在同步镜像中，请用 getVariablesAsync 读取');
    return copy(m.snapshots[row.id]);
  }
  function schemaReadV0291(value){const out=copy(value);schema()?.check(out);return out;}
  function getVariablesSync(option) {
    option=option===undefined?{type:'chat'}:option;
    if(typeof option==='string')option={type:option};
    if(!option||typeof option!=='object'||Array.isArray(option)||!['chat','global','message'].includes(option.type)||Object.keys(option).some(k=>!['type','message_id','messageId'].includes(k)))throw error('INVALID_SCOPE','仅支持 chat / global / message 变量');
    if(activeHook&&option.type!=='global')return copy(activeHook.variables);
    const m=requireMirror();
    if(option.type==='message'){
      const target=option.message_id??option.messageId;
      const floor=typeof target==='string'&&m.rows.some(x=>x.id===target)?m.rows.find(x=>x.id===target).index:indexOf(target);
      return snapshot(floor);
    }
    if(option.type==='chat'&&typeof m.scopes?.chatRef==='string'){
      if(!Object.prototype.hasOwnProperty.call(m.snapshots||{},m.scopes.chatRef))throw error('MIRROR_MISS','当前变量未进入镜像，请用 getVariablesAsync');
      return schemaReadV0291(m.snapshots[m.scopes.chatRef]);
    }
    if(!Object.prototype.hasOwnProperty.call(m.scopes||{},option.type))throw error('MIRROR_MISS','此变量表未进入同步镜像，请用 getVariablesAsync');
    return option.type==='chat'?schemaReadV0291(m.scopes.chat):copy(m.scopes[option.type]);
  }
  function getChatMessagesSync(range, option={}) {
    const m=requireMirror();
    if(range&&typeof range.then==='function')return Promise.resolve(range).then(value=>getChatMessagesSync(value,option));
    if(!option||typeof option!=='object'||Array.isArray(option)||Object.keys(option).some(k=>!['role','hide_state','include_swipes'].includes(k)))throw error('UNSUPPORTED_MESSAGE_OPTION','不支持这个消息查询选项');
    if(option.include_swipes)throw error('UNSUPPORTED_SWIPES','没有历史 swipe 副本');
    const role=option.role||'all',hidden=option.hide_state||'all';
    if(!['all','user','assistant','system'].includes(role)||!['all','hidden','unhidden'].includes(hidden))throw error('INVALID_MESSAGE_FILTER','消息筛选无效');
    if(m.total===0)return [];
    let from,to;
    if(range===undefined){from=to=m.lastFloor;}
    else if(typeof range==='number')from=to=indexOf(range);
    else {
      const value=String(range).replace(/\{\{lastMessageId\}\}/g,String(m.lastFloor)).trim(),pair=value.match(/^(-?\d+)\s*-\s*(-?\d+)$/);
      if(pair){from=indexOf(pair[1]);to=indexOf(pair[2]);}else from=to=indexOf(value);
    }
    if(from>to||to-from>=200)throw error('MESSAGE_RANGE_LIMIT','一次最多读取 200 条递增楼层');
    const rows=[];
    for(let n=from;n<=to;n++){
      const row=rowAt(n);if(role!=='all'&&row.role!==role)continue;if(hidden!=='all'&&(hidden==='hidden')!==!!row.isHidden)continue;
      rows.push({message_id:n,name:row.name||row.displayName||'',role:row.role,is_hidden:!!row.isHidden,message:row.content||'',data:snapshot(n),extra:{}});
    }
    return rows;
  }
  const reserved = new Set(['Mizuki','TavernHelper','window','self','top','parent','document','location','globalThis','Mvu']);
  function globalName(name) {if(typeof name!=='string'||!name||name.length>200||forbidden.test(name))throw error('GLOBAL_NAME','共享对象名称无效');return name;}
  function initializeGlobal(name,value) {
    globalName(name);
    if(registry.has(name)){if(registry.get(name)===value)return value;throw error('GLOBAL_ALREADY_INITIALIZED','共享对象已登记；替换需要重启这张卡');}
    if(reserved.has(name)||Object.prototype.hasOwnProperty.call(root,name))throw error('GLOBAL_RESERVED','此共享名称已由运行环境占用');
    Object.defineProperty(root,name,{value,writable:false,configurable:false,enumerable:true});registry.set(name,value);
    for(const waiter of waiting.get(name)||[]){root.clearTimeout(waiter.timer);waiter.resolve(value);}waiting.delete(name);return value;
  }
  function waitGlobalInitialized(name,timeout=10000) {
    globalName(name);if(registry.has(name))return Promise.resolve(registry.get(name));
    if(!Number.isFinite(timeout)||timeout<1||timeout>60000)return Promise.reject(error('GLOBAL_TIMEOUT','等待时间须为 1–60000 ms'));
    return new Promise((resolve,reject)=>{const waiter={resolve,reject};waiter.timer=root.setTimeout(()=>{waiting.get(name)?.delete(waiter);reject(error('GLOBAL_TIMEOUT','等待共享对象超时：'+name+'（若这张卡的界面要用角色脚本的对象，请在角色主页“酒馆兼容”里开启“界面与角色脚本互通”）'));},timeout);if(!waiting.has(name))waiting.set(name,new Set());waiting.get(name).add(waiter);});
  }
  function onMutable(name,fn,hasListeners) {
    if(!eventNames.has(name)||typeof fn!=='function')throw error('UNKNOWN_EVENT','不支持的 MVU 事件');
    if(!mutableListeners.has(name))mutableListeners.set(name,new Set());const callback=helpers.captureCallback?helpers.captureCallback(fn):fn,entry={callback,hasListeners};mutableListeners.get(name).add(entry);const stop=()=>mutableListeners.get(name)?.delete(entry);if(helpers.trackCleanup)helpers.trackCleanup(stop);return stop;
  }
  function assignObject(target,next){for(const k of Object.keys(target))delete target[k];Object.assign(target,next);}
  function updateDraft(next) {
    if(!activeHook)throw error('NO_TRANSACTION','没有活动的变量事务');const clean=copy(next,262144);
    if(!clean||Array.isArray(clean)||typeof clean!=='object')throw error('BAD_PAYLOAD','变量必须是对象');
    assignObject(activeHook.variables,clean);
    if(activeHook.name===events.SINGLE_VARIABLE_UPDATED){assignObject(activeHook.args[0],copy(clean.stat_data||{}));activeHook.variables.stat_data=activeHook.args[0];}
    return copy(clean);
  }
  async function runMutable(name,args,variables,id) {
    if(activeHook)throw error('HOOK_REENTRANT','不允许嵌套变量事务');if(!eventNames.has(name)||!Array.isArray(args))throw error('UNKNOWN_EVENT','未知 MVU 事件');
    const entries=[...(mutableListeners.get(name)||[])].filter(item=>typeof item.hasListeners!=='function'||item.hasListeners());
    const shouldCheck=schema()?.active()&&[events.VARIABLE_INITIALIZED,events.VARIABLE_UPDATE_ENDED,events.BEFORE_MESSAGE_UPDATE].includes(name);
    if(!entries.length&&!shouldCheck)return {handled:false,args:copy(args,262144),variables:copy(variables||{},262144)};
    const data=copy(args,262144);let draft;
    if(name===events.BEFORE_MESSAGE_UPDATE)draft=data[0].variables;
    else if(name===events.SINGLE_VARIABLE_UPDATED){draft=copy(variables||getVariablesSync());draft.stat_data=data[0];}
    else draft=data[0];
    activeHook={name,args:data,variables:draft,id,cancelled:false};const ownHook=activeHook;
    try{
      for(const item of entries){if(ownHook.cancelled)throw error('ABORTED','变量事务已取消');await item.callback(...data);}
      if(ownHook.cancelled)throw error('ABORTED','变量事务已取消');
      const schemaIssues=shouldCheck?schema().check(ownHook.variables):null;
      if(schemaIssues?.length)schema().logIssues(schemaIssues);
      return {handled:true,args:copy(data,262144),variables:copy(ownHook.variables,262144),...(schemaIssues?.length?{schemaIssues}:{})};
    }finally{if(activeHook===ownHook)activeHook=null;}
  }
  function intercept(method,args) {
    if(!activeHook)return null;
    if(method==='getVariables')return {handled:true,value:Promise.resolve(getVariablesSync(args[0]))};
    if(method==='setVariables'){
      const scope=typeof args[0]==='string'?args[0]:args[0]?.type;
      if(scope==='global')throw error('HOOK_WRITE_DENIED','变量事务内不能写全局变量');
      return {handled:true,value:Promise.resolve(updateDraft(args[2]?.replace?args[1]:{...activeHook.variables,...args[1]}))};
    }
    if(!['getMessages','getMessage','getCurrentMessageId','getCharacter','getUserName','getChatId','substituteMacros','toast','setHeight','setPanelHtml'].includes(method))throw error('HOOK_REENTRANT','变量事务内不能生成、联网或修改聊天历史');
    return null;
  }
  const Mvu=Object.freeze({events,getMvuData:getVariablesSync,replaceMvuData:(data,option={type:'chat'})=>{
    const clean=copy(data,262144);
    if(activeHook)return Promise.resolve(updateDraft(clean));
    const issues=schema()?.check(clean);
    if(issues?.length){schema().logIssues(issues);return Promise.reject(error('MVU_SCHEMA_INVALID',issues[0].path+' · '+issues[0].message));}
    let scope=option.type||'chat';if(scope==='message'){const m=requireMirror(),row=rowAt(indexOf(option.message_id));if(row.index!==m.lastFloor)return Promise.reject(error('HISTORICAL_VARIABLE_WRITE','历史变量快照只读'));scope={type:'message',messageId:row.id};}
    return rpc('setVariables',[scope,clean,{replace:true,expectedRevision:requireMirror().revision}]);
  }});
  Object.defineProperty(root,'Mvu',{value:Mvu,writable:false,configurable:false,enumerable:true});registry.set('Mvu',Mvu);
  root.initializeGlobal=initializeGlobal;root.waitGlobalInitialized=waitGlobalInitialized;
  Object.assign(api,{getVariablesSync,getChatMessagesSync,getCurrentMessageIdSync:()=>requireMirror().activeFloor,
    getLastMessageIdSync:()=>requireMirror().lastFloor,mirrorRevision:()=>requireMirror().revision,initializeGlobal,waitGlobalInitialized,onMutable,
    refreshOneMessage:id=>rpc('refreshOneMessage',[rowAt(indexOf(id)).id]),createChatMessages:(rows,options)=>rpc('createChatMessages',[rows,options||{}])});
  function mvuStub(){if(!nativeLogged){nativeLogged=true;log('info','已使用 Mizuki 内置兼容实现（非官方） · MVU');}return '/* Mizuki native MVU already initialized. */';}
  return {seed,runMutable,intercept,mvuStub,hasHook:()=>!!activeHook,cancelHook:id=>{if(activeHook?.id===id)activeHook.cancelled=true;},
    binding:()=>mirror?{epoch:mirror.epoch,revision:mirror.revision,viewEpoch:mirror.viewEpoch,messageId:mirror.activeMessageId}:null,
    dispose:()=>{for(const waiters of waiting.values())for(const w of waiters){root.clearTimeout(w.timer);w.reject(error('DISPOSED','共享运行域已关闭'));}waiting.clear();mutableListeners.clear();}};
}

