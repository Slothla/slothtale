/* Mizuki 内置兼容实现（非官方）。按公开行为独立实现，未复制 tavern_resource 代码。 */
function installMvuSchemaV0291(root,log,error){
 const z=makeZodV0291();
 let schema=null;
 function report(issues){
  return issues.slice(0,12).map(issue=>{
   const path=(issue.path||[]).map(part=>typeof part==='symbol'?'?':String(part).slice(0,72)).join('.')||'stat_data';
   return {path:path.slice(0,230),code:String(issue.code||'invalid_value').slice(0,50),message:'格式校验失败（'+String(issue.code||'invalid_value').slice(0,50)+'）'};
  });
 }
 function registerMvuSchema(input){
  const next=typeof input==='function'?input():input;
  if(!next||typeof next.safeParse!=='function')throw error('MVU_ZOD_UNSUPPORTED','Mizuki 内置兼容实现（非官方）：内置 mvu_zod 不支持此格式；可开启联网加载正版');
  // Unspecified stat_data fields are kept, as in a loose object.
  schema=typeof next.loose==='function'?next.loose():next;
 }
 function check(variables){
  if(!schema||!variables||typeof variables!=='object')return null;
  let result;
  try{result=schema.safeParse(variables.stat_data||{});}
  catch(e){return [{path:'stat_data',code:'MVU_ZOD_UNSUPPORTED',message:'Mizuki 内置兼容实现（非官方）：内置 mvu_zod 不支持异步或异常转换；可开启联网加载正版'}];}
  if(!result.success)return report(result.error.issues);
  if(!result.data||Array.isArray(result.data)||typeof result.data!=='object')return [{path:'stat_data',code:'invalid_root',message:'变量格式应输出对象'}];
  variables.stat_data=result.data;return [];
 }
 Object.defineProperty(root,'z',{value:z,writable:false,configurable:false});
 Object.defineProperty(root,'__mizukiMvuSchemaV0291',{value:registerMvuSchema,writable:false,configurable:false});
 return {check,active:()=>schema!==null,logIssues:issues=>{for(const issue of issues)log('warn','Mizuki 内置兼容实现（非官方） · '+issue.path+' · '+issue.message);}};
}

