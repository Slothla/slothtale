/* Show a per-device estimate before a user action starts a model request. */
const costlyRequestSeenV030=new Map();
const costlyRequestPreferenceV030='sloth-cost-reminder:disabled';
let costlyRequestPendingV030=false,costlyRequestDisabledV030=false;
function costlyRequestThresholdV030(){
 const saved=state.settings.costlyRequestThresholdV030;
 return typeof saved==='number'&&Number.isFinite(saved)&&saved>=0?saved:.1;
}
function costlyRequestTokensV030(chat,mode,input,rerollNote){
 const preview=clone(chat);
 if(mode==='reroll'){
  while(preview.messages.length&&preview.messages.at(-1).role==='assistant'&&preview.messages.at(-1).kind!=='greeting')preview.messages.pop();
  if(input!==undefined&&preview.messages.at(-1)?.role==='user')preview.messages.at(-1).content=input;
 }else if(mode==='send'&&input!==undefined)preview.messages.push({id:'cost-preview',role:'user',content:input,createdAt:iso()});
 const messages=promptMessages(preview,{preview:true,showLore:false,rerollNote});
 return CacheLayoutV029.tokens(CacheLayoutV029.serialize(messages));
}
// Hotfix 0.31: families that stay cheap even when no price is known do not get an unknown-price prompt.
const costlyCheapModelV031=/^(?:deepseek|xiaomi\/mimo|z-ai\/glm|zhipu)/i;
function costlyUnknownPromptV031(p){
 const flavor=p.apiFlavor||p.id;
 return flavor==='openrouter'&&!costlyCheapModelV031.test(String(p.model||'').trim());
}
// The reasoning reserve buildRequest would add for this profile (0 when reasoning is off).
function costlyReasoningReserveV031(p,chat){
 try{
  const info=API.buildRequest({profile:p,settings:chatRequestSettings(chat,p),kind:'chat',messages:[{role:'user',content:'…'}]}).budgetInfo;
  return info.reserve>0?info.reserve:0;
 }catch{return 0;}
}
function costlyRequestEstimateV030(chat,p,mode,input,rerollNote){
 const model=p.model,windowSize=cachePrefsV029().n,rates=eventEstimateRates[model];
 const price=cachePriceV029(p)||(rates?null:openRouterCatalogPriceV031(p));
 const records=chat.messages.flatMap(message=>{
  const record=Usage.recordsFor(message).filter(row=>!row.kind||row.kind==='chat').at(-1);
  if(!record||record.estimated||record.usage?.estimated||(record.model||message.cacheEstimateV029?.model)!==model)return [];
  return [{usage:Usage.total([record]),local:message.cacheEstimateV029?.totalTokens,cost:record.cost}];
 }).slice(-windowSize);
 const previous=records.at(-1);
 const hasCost=previous?.local>0&&Number.isFinite(previous.cost)&&previous.cost>=0;
 const unknown=!price&&!rates&&!hasCost;
 if(unknown&&!costlyUnknownPromptV031(p))return null;
 if(unknown&&p.id==='openrouter')refreshAttachmentVision(p);
 const local=costlyRequestTokensV030(chat,mode,input,rerollNote);
 const coefficient=cacheUsageCoefficientV030(chat,model,windowSize);
 const tokens=Math.round(local*(coefficient??1));
 if(hasCost)return {cost:previous.cost*local/previous.local,tokens,calibrated:true};
 const reserve=costlyReasoningReserveV031(p,chat);
 if(unknown)return {cost:null,unknown:true,tokens,reasoning:reserve>0,calibrated:coefficient!==null};
 const cacheHit=previous?.usage.prompt_cache_hit_tokens,priorTokens=previous?.usage.prompt_tokens;
 const hit=cacheHit>0&&priorTokens>0&&Number.isFinite(price?.read)?Math.min(1,cacheHit/priorTokens):0;
 const outputs=records.map(record=>record.usage.completion_tokens).filter(value=>value>0);
 const max=Math.max(1,Number(state.settings.maxTokens)||800);
 const average=outputs.length?outputs.reduce((sum,n)=>sum+n,0)/outputs.length:null;
 // completion_tokens already include thinking, so with reasoning on the prior average is used up to the
 // full output budget; without history the reserve buildRequest adds is counted on top of the reply.
 const output=reserve>0?Math.min(max+reserve,average??Math.min(max,800)+reserve):Math.min(max,average??800);
 const base=price?.input??rates[0];
 return {cost:(tokens*(base*(1-hit)+(price?.read??base)*hit)+output*(price?.output??rates?.[1]??0))/1e6,tokens,
  calibrated:coefficient!==null,...(reserve>0?{reasoning:true,output:Math.round(output)}:{})};
}
function costlyRequestDialogV030(estimate,p,action){
 const {dialog,body}=companionFeedbackDialog(estimate.unknown?t('这个模型的价格未知'):t('预计发出一条高费用请求'));
 const name=rerollModelLabel(p.model,p.id),sourceLabel=estimate.calibrated?t('按服务商用量校准'):t('本地估算');
 const tokens=t('约 {n} 输入 token',{n:fmtNumber(estimate.tokens)});
 if(estimate.unknown)wsEl(body,'p',t('查不到 {name} 的价格，这条消息可能很贵（{tokens}{reasoning}，{source}）。今天第一次用这个模型，提醒一次。',{name,tokens,reasoning:estimate.reasoning?t('，并且开着思考，思考也按输出计费'):'',source:sourceLabel}));
 else wsEl(body,'p',t('这条消息预计约 US${price}（{name}，{tokens}{reasoning}，{source}）。今天第一次用这个模型，提醒一次。',{price:estimate.cost.toFixed(2),name,tokens,reasoning:estimate.reasoning?t('，含思考在内约 {n} 输出 token',{n:fmtNumber(estimate.output)}):'',source:sourceLabel}));
 wsEl(body,'p',t('费用为估算，实际以服务商账单为准。'),'help');
 const remember=tavernCheckV025(body,t('以后不再提示'),false),actions=wsEl(body,'div',null,'actions');
 // The caller is awaiting this dialog inside runUI, so close it directly.
 const send=wsEl(actions,'button',action,'primary'),cancel=wsEl(actions,'button',t('取消'));
 send.type=cancel.type='button';
 send.onclick=()=>dialog.close('yes');
 cancel.onclick=()=>dialog.close('cancel');
 return new Promise(resolve=>{
  dialog.addEventListener('close',()=>resolve({value:dialog.returnValue,remember:remember.checked}),{once:true});
  dialog.showModal();cancel.focus();
 });
}
async function allowCostlyRequestV030(chat,mode,{input,rerollNote,model}={}){
 const threshold=costlyRequestThresholdV030();
 if(!threshold||costlyRequestDisabledV030||scriptGenerationBusyV026)return true;
 if(costlyRequestPendingV030)return false;
 const p=rerollTargetProfile(model),today=day(),key='sloth-cost-reminder:'+cachePriceKeyV029(p);
 try{if(localStorage.getItem(costlyRequestPreferenceV030)==='1'||localStorage.getItem(key)===today)return true;}catch{}
 if(costlyRequestSeenV030.get(key)===today)return true;
 let estimate;
 try{estimate=costlyRequestEstimateV030(chat,p,mode,input,rerollNote);}catch{return true;}
 if(!estimate||!estimate.unknown&&estimate.cost<threshold)return true;
 costlyRequestPendingV030=true;
 try{
  const result=await costlyRequestDialogV030(estimate,p,mode==='reroll'?t('重写'):mode==='continue'?t('继续生成'):t('发送'));
  if(result.value!=='yes'||currentChat!==chat||loading)return false;
  costlyRequestSeenV030.set(key,today);
  if(result.remember)costlyRequestDisabledV030=true;
  try{
   localStorage.setItem(key,today);
   if(result.remember)localStorage.setItem(costlyRequestPreferenceV030,'1');
  }catch{}
  return true;
 }finally{costlyRequestPendingV030=false;}
}
const costlyBeforeSendV030=send,costlyBeforeRerollV030=reroll,costlyBeforeGenerateV030=generate;
send=async function(resend=null){
 const chat=currentChat;
 if(loading||!chat||chat.sourceTranscript||!keyFor(chatProfile(chat)))return costlyBeforeSendV030.apply(this,arguments);
 const input=resend?resend.content:$('messageBox').value;
 const auto=!input.trim()&&!(resend?resend.attachments||[]:attachmentItems()).length;
 if(auto&&(state.settings.emptyInput!=='continue'||chat.companion&&chat.messages.at(-1)?.role!=='user'))return costlyBeforeSendV030.apply(this,arguments);
 if(!resend&&!tavernSendLiteralV025&&input.trimStart().startsWith('/')&&TavernQuickRepliesV025.parse(input).isCommand)return costlyBeforeSendV030.apply(this,arguments);
 const last=chat.messages.at(-1),character=currentCharacter;
 if(await allowCostlyRequestV030(chat,'send',{input:auto?(last?.role==='user'?undefined:AUTO_PLAYER_TEXT):input})&&currentChat===chat&&currentCharacter===character&&(resend||$('messageBox').value===input))return costlyBeforeSendV030.apply(this,arguments);
};
reroll=async function(note='',redraw=false,text,model=''){
 const chat=currentChat;
 if(loading||!chat?.messages.some(message=>message.role==='user')||!keyFor(chatProfile(chat)))return costlyBeforeRerollV030.apply(this,arguments);
 const character=currentCharacter;
 if(await allowCostlyRequestV030(chat,'reroll',{input:text,rerollNote:note,model})&&currentChat===chat&&currentCharacter===character)return costlyBeforeRerollV030.apply(this,arguments);
};
generate=async function(mode='reply',note='',restore=false,model=''){
 const chat=currentChat;
 if(mode!=='continue'||loading||chat?.messages.at(-1)?.role!=='assistant'||chat.sourceTranscript||!keyFor(chatProfile(chat)))return costlyBeforeGenerateV030.apply(this,arguments);
 const character=currentCharacter;
 if(await allowCostlyRequestV030(chat,'continue',{model})&&currentChat===chat&&currentCharacter===character)return costlyBeforeGenerateV030.apply(this,arguments);
};
// Load the public OpenRouter prices while the user types, so the reminder rarely has to fall back to "unknown".
try{$('messageBox')?.addEventListener?.('input',()=>{
 const p=chatProfile();
 let off=costlyRequestDisabledV030;try{off||=localStorage.getItem(costlyRequestPreferenceV030)==='1';}catch{}
 if(!off&&p?.id==='openrouter'&&costlyRequestThresholdV030()&&!eventEstimateRates[p.model]&&costlyUnknownPromptV031(p)&&!cachePriceV029(p))refreshAttachmentVision(p);
});}catch{}
const costlyBeforeSettingsV030=settingsLayoutV028;
settingsLayoutV028=function(){
 costlyBeforeSettingsV030.apply(this,arguments);
 const advanced=$('advancedCost');
 if(!advanced||$('costlyThresholdV030'))return;
 const field=wsEl(advanced,'label',null,'field');
 wsEl(field,'span',t('贵模型提醒阈值（美元/条）'));
 const input=wsEl(field,'input');input.type='number';input.min='0';input.step='.01';input.id='costlyThresholdV030';input.value=String(costlyRequestThresholdV030());
 wsEl(field,'small',t('填 0 关闭提醒。'),'help');
 input.onchange=()=>runUI(async()=>{
  const value=input.value===''?NaN:Number(input.value);
  state.settings.costlyRequestThresholdV030=Number.isFinite(value)&&value>=0?value:.1;
  input.value=String(costlyRequestThresholdV030());
  await persistSettings();
 });
};
