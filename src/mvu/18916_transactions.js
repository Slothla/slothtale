/* v0.28 native MVU transactions. Independently implemented from public behavior;
 * no upstream code or card code is embedded here. JSON literals only, never eval.
 * Reference: MagVarUpdate 0a730cd, src/function/update_variables.ts.
 */
(function(root,factory){const api=factory(root.MvuV026||(typeof require==='function'?require('./mvu-v026.js'):null));root.MvuV028=api;if(typeof module==='object'&&module.exports)module.exports=api;})(typeof globalThis!=='undefined'?globalThis:this,function(M){
 'use strict';
 const events=Object.freeze({VARIABLE_INITIALIZED:'mag_variable_initialized',VARIABLE_UPDATE_STARTED:'mag_variable_update_started',COMMAND_PARSED:'mag_command_parsed',SINGLE_VARIABLE_UPDATED:'mag_variable_updated',VARIABLE_UPDATE_ENDED:'mag_variable_update_ended',BEFORE_MESSAGE_UPDATE:'mag_before_message_update'});
 const own=(v,k)=>v!=null&&Object.prototype.hasOwnProperty.call(v,k),equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
 const clone=v=>M.clone(v,30),unwrap=v=>M.isTuple(v)?v[0]:v;
 function error(code,message){return Object.assign(new Error(message),{code});}
 // Only the leading/trailing quote, backslash, backtick and ASCII-space run is
 // removed. Interior escapes and Unicode whitespace are intentionally retained.
 function trimBoundary(value){if(typeof value!=='string')return value;let a=0,b=value.length;const edge=c=>c==='\\'||c==='"'||c==="'"||c==='`'||c===' ';while(a<b&&edge(value[a]))a++;while(b>a&&edge(value[b-1]))b--;return value.slice(a,b);}
 function pathText(parts){return M.parsePath(parts).map((part,i)=>/^[A-Za-z_$\u0080-\uffff][\w$\u0080-\uffff]*$/u.test(part)?(i?'.':'')+part:'['+JSON.stringify(part)+']').join('');}
 function toOfficial(parsed){return (parsed.commands||parsed||[]).map(cmd=>({type:cmd.type,full_match:String(cmd.raw||''),args:cmd.args.map((v,i)=>i===0||cmd.type==='move'&&i===1?JSON.stringify(Array.isArray(v)?pathText(v):String(v)):JSON.stringify(v)),reason:String(cmd.reason||'')}));}
 function fromOfficial(commands){
  if(!Array.isArray(commands)||commands.length>M.LIMITS.commands)throw error('command_limit','脚本返回的变量命令数量无效。');
  return commands.map((cmd,index)=>{
   if(!cmd||!['set','insert','delete','add','move'].includes(cmd.type)||!Array.isArray(cmd.args)||cmd.args.some(v=>typeof v!=='string'))throw error('command_shape','变量命令必须使用官方 type/full_match/字面量字符串 args/reason 格式。');
   if(!((cmd.type==='set'||cmd.type==='insert')?[2,3].includes(cmd.args.length):cmd.type==='delete'?[1,2].includes(cmd.args.length):cmd.args.length===2))throw error('command_arity','脚本变量命令参数数量无效。');
   const pathArg=v=>{if(v.length>M.LIMITS.path)throw error('path_limit','变量路径过长。');const t=v.trim();const value=/^["'`]/.test(t)?M.parseLiteral(t):trimBoundary(t);if(typeof value!=='string')throw error('path_syntax','变量路径必须是字符串。');return value;};
   const args=cmd.args.map((value,i)=>i===0||cmd.type==='move'&&i===1?pathArg(value):M.parseLiteral(value));
   const reason=typeof cmd.reason==='string'?cmd.reason.slice(0,2048):'';
   return {type:cmd.type,args,parts:M.parsePath(args[0]),...(cmd.type==='move'?{to:M.parsePath(args[1])}:{}),reason,raw:String(cmd.full_match||'').slice(0,2048),source:'hook',offset:0,end:0,line:1,column:1,command:index};
  });
 }
 function validate(variables){
  const out=clone(variables);if(!out||Array.isArray(out)||typeof out!=='object')throw error('state_root','MVU 变量必须是对象。');
  if(!out.stat_data||Array.isArray(out.stat_data)||typeof out.stat_data!=='object')throw error('state_root','stat_data 必须是对象。');
  out.stat_data=M.clone(out.stat_data);if(out.schema!==undefined)out.schema=M.clone(out.schema,M.LIMITS.schemaDepth);
  delete out.stat_data.$internal;return out;
 }
 function start(variables){const out=validate(variables);out.display_data=clone(out.stat_data);out.delta_data={};return out;}
 function putDisplay(variables,parts,text){
  // JSON snapshots use explicit nulls for holes in sparse array deltas,
  // matching the serialized upstream lodash path shape without undefined.
  const write=(root)=>{if(!parts.length)return text;const path=M.parsePath(parts);let node=root&&typeof root==='object'?clone(root):{};const result=node;for(let i=0;i<path.length-1;i++){const key=path[i];if(Array.isArray(node)&&/^\d+$/.test(key))while(node.length<Number(key))node.push(null);if(!own(node,key)||!node[key]||typeof node[key]!=='object')Object.defineProperty(node,key,{value:/^\d+$/.test(path[i+1])?[]:{},writable:true,configurable:true,enumerable:true});node=node[key];}const key=path.at(-1);if(Array.isArray(node)&&/^\d+$/.test(key))while(node.length<Number(key))node.push(null);Object.defineProperty(node,key,{value:text,writable:true,configurable:true,enumerable:true});return result;};
  variables.display_data=write(variables.display_data);variables.delta_data=write(variables.delta_data);
 }
 function displayString(command,before,after,variablesBefore){
  const path=typeof command.args[0]==='string'?command.args[0]:pathText(command.parts),reason=command.reason?'('+command.reason+')':'',args=command.args;
  if(command.type==='set'){const tuple=M.isTuple(before)&&!variablesBefore.schema?.strictSet;const a=tuple?before[0]:before,b=tuple&&M.isTuple(after)?after[0]:after;return `${trimBoundary(JSON.stringify(a))}->${trimBoundary(JSON.stringify(b))} ${reason}`;}
  if(command.type==='add')return `${JSON.stringify(unwrap(before))}->${JSON.stringify(unwrap(after))} ${reason}`;
  if(command.type==='insert'){
   if(Array.isArray(before)){const index=args.length===2||args[1]==='-'?before.length:args[1]<0?Math.max(0,before.length+args[1]):args[1],value=JSON.stringify(after[index]);return args.length===2?`ASSIGNED ${value} into array '${path}' ${reason}`:`ASSIGNED ${value} into '${path}' at index ${args[1]==='-'||args[1]===-1?'tail':args[1]} ${reason}`;}
   return args.length===2?`MERGED object ${JSON.stringify(args[1])} into object '${path}' ${reason}`:`ASSIGNED key '${args[1]}' with value ${JSON.stringify(after[String(args[1])])} into object '${path}' ${reason}`;
  }
  if(command.type==='delete'){
   if(args.length===1){const parent=M.readPath(variablesBefore.stat_data,command.parts.slice(0,-1)).value;if(Array.isArray(parent))return null;return `REMOVED path '${path}' ${reason}`;}
   if(Array.isArray(before))return `REMOVED item from '${path}' ${reason}`;
   return typeof args[1]==='number'?`REMOVED ${args[1]+1}th entry ('${Object.keys(before)[args[1]]}') from object '${path}' ${reason}`:`REMOVED key '${args[1]}' from object '${path}' ${reason}`;
  }
  // The pinned upstream parser names move, but its update switch has no move
  // branch. Mizuki retains its existing atomic JSONPatch move support; this
  // explicit display annotation is a documented Mizuki extension.
  if(command.type==='move')return `MOVED to '${typeof args[1]==='string'?args[1]:pathText(args[1])}' ${reason}`;
  return null;
 }
 function step(variables,command){
  const before=validate(variables),found=M.readPath(before.stat_data,command.parts),result=M.applyUpdates(before.stat_data,{commands:[command],diagnostics:[]},{schema:before.schema});
  const next=clone(variables);
  if(!result.success)return {variables:next,report:result,event:null};
  next.stat_data=result.stat_data;next.schema=result.schema;
  const after=M.readPath(next.stat_data,command.parts),display=displayString(command,found.value,after.value,before);
  if(display!==null)putDisplay(next,command.parts,display);
  if(command.type==='move'){const to=command.to||M.parsePath(command.args[1]);putDisplay(next,to,`MOVED from '${pathText(command.parts)}' ${command.reason?'('+command.reason+')':''}`);}
  let eventPath=command.parts,eventBefore=found.value,eventAfter=after.value;
  if(command.type==='delete'&&command.args.length===1&&Array.isArray(M.readPath(before.stat_data,eventPath.slice(0,-1)).value)){eventPath=eventPath.slice(0,-1);eventBefore=M.readPath(before.stat_data,eventPath).value;eventAfter=M.readPath(next.stat_data,eventPath).value;}
  return {variables:next,report:result,event:{path:pathText(eventPath),before:eventBefore===undefined?null:clone(unwrap(eventBefore)),after:eventAfter===undefined?null:clone(unwrap(eventAfter)),beforeMissing:eventBefore===undefined,afterMissing:eventAfter===undefined}};
 }
 function diff(before,after,parts=[],out=[]){
  if(equal(before,after))return out;
  const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
  if(object(before)&&object(after)){for(const key of new Set([...Object.keys(before),...Object.keys(after)]))diff(before[key],after[key],[...parts,key],out);}
  else out.push({path:parts,beforeMissing:before===undefined,...(before===undefined?{}:{before:clone(before)}),remove:after===undefined,...(after===undefined?{}:{value:clone(after)})});
  if(out.length>512)throw error('hook_patch_limit','脚本单轮修改路径超过 512，已放弃本轮脚本修改。');return out;
 }
 function settle(previous,variables){
  const next=validate(variables);next.display_data=clone(previous.display_data??previous.stat_data);next.delta_data=clone(previous.delta_data??{});
  for(const change of diff(previous.stat_data,next.stat_data))putDisplay(next,change.path,`${trimBoundary(JSON.stringify(unwrap(change.before)))}->${trimBoundary(JSON.stringify(unwrap(change.value)))} (脚本结算)`);
  return next;
 }
 function apply(variables,input){
  const parsed=typeof input==='string'?M.parseUpdates(input):input;let next=start(variables),report={success:0,skipped:parsed.skipped||0,diagnostics:[...(parsed.diagnostics||[])],changes:[]};
  for(const cmd of parsed.commands||[]){const result=step(next,cmd);next=result.variables;report.success+=result.report.success;report.skipped+=result.report.skipped;report.diagnostics.push(...result.report.diagnostics);report.changes.push(...result.report.changes);}
  return {variables:next,report};
 }
 function applyPatches(variables,patches){
  let next=clone(variables);
  if(!Array.isArray(patches)||patches.length>512)throw error('hook_patch_limit','结算记录超过上限。');
  for(const change of patches){const read=M.readPath(next,change.path);if(read.error||read.found!==!change.beforeMissing||read.found&&!equal(read.value,change.before))throw error('hook_replay_conflict','历史变量已变化，旧脚本结算未重放。');const r=change.remove?M.deletePath(next,change.path):M.writePath(next,change.path,change.value,{create:true});if(!r.ok)throw error('hook_patch_invalid','脚本结算记录无效。');next=r.data;}
  return validate(next);
 }
 return Object.freeze({events,trimBoundary,pathText,toOfficial,fromOfficial,validate,start,step,settle,apply,diff,applyPatches,error});
});


