// A record holds at most one waiting snapshot and one in-flight push.
const mirrorJobsV0291=new WeakMap();
function queueMirrorV0291(record,chat){
 let job=mirrorJobsV0291.get(record);
 if(job){job.latest=chat;return job.done;}
 job={latest:chat,done:null};
 mirrorJobsV0291.set(record,job);
 job.done=Promise.resolve().then(async()=>{
  const sandbox=record.sandbox;
  if(sandbox.getState().state==='initializing')await sandbox.ready;
  while(job.latest&&scriptFramesV026.get(record.key)===record&&sandbox.getState().state==='running'){
   const pending=job.latest;job.latest=null;
   if(pending.id!==currentChat?.id)break;
   try{await sandbox.updateMirror(scriptBuildMirrorV028(record,pending));}
   catch(error){if(sandbox.getState().state==='running')scriptLogV026(record.characterId,{level:'warn',message:'同步镜像未确认：'+String(error?.code||'FAILED')});}
  }
 }).finally(()=>{mirrorJobsV0291.delete(record);});
 return job.done;
}
function showScriptInitV0291(status,state,record){
 const info=state.initFailure;
 if(!info)return false;
 const {key}=record;
 status.hidden=false;status.textContent=[t('初始化失败：{stage}',{stage:info.stage||t('沙箱就绪')}),info.script,info.code,info.message].filter(Boolean).join(' · ');
 wsButton(status,t('重新初始化'),()=>{scriptDestroyV026(key,'重新初始化');scriptStoppedV026.delete(key);scriptScheduleV026();});
 return true;
}


