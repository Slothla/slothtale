/* F/G logic and integration from the delivered HTML. Node DOM/IDB doubles;
   real layout, focus, checkbox activation and sandbox are separate Chromium gates. */
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {createEnv,HTML_PATH,normalized}=require('./app-harness.cjs');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'mizuki-v029-ui-'));
const bridge=`
globalThis.UI029={decision:statusLayoutDecisionV029,placement:statusPlacementV029,controls:statusControlsV029,
 roleControls:statusRoleControlsV029,preview:photoReferencePreviewV029,previewButton:photoReferencePreviewButtonV029,
 picker:renderPhotoReferencePick,selected:()=>[...photoReferenceSelection?.selected||[]],
 request:async()=>JSON.stringify(await promptMessages(currentChat,{showLore:false})),
 character:()=>currentCharacter,save:async c=>{await db.putCharacter(c,'card-save');currentCharacter=c;},
};
`;
const target=path.join(tmp,'ui.html');fs.writeFileSync(target,fs.readFileSync(HTML_PATH,'utf8').replace('\nstart();',bridge+'\nstart();'));
const checks=[];async function check(name,fn){await fn();checks.push(name);console.log('PASS '+name);}
const node=(tag,type='',hidden=false,role='')=>({tagName:tag.toUpperCase(),getAttribute:key=>({type,role}[key]||null),closest:()=>hidden?{}:null});
(async()=>{
 const e=await createEnv({htmlPath:target,trackerEnabled:false}),api=e.context.UI029;
 await check('F defaults and mobile preserve the previous layout, including explicit desktop overrides',async()=>{
  assert.equal(api.placement({}),'auto');assert.equal(api.placement({tavern:{statusPlacementV029:'bad'}}),'auto');
  for(const preference of ['auto','sidebar','chat'])assert.equal(api.decision({desktop:false,preference,height:2000,viewportHeight:780,form:true}),'mobile');
 });
 await check('F exact 1.2-viewport threshold, interactive controls and user overrides choose correctly',async()=>{
  const context={desktop:true,viewportHeight:800};
  assert.equal(api.decision({...context,height:960}),'sidebar');assert.equal(api.decision({...context,height:961}),'chat');
  assert.equal(api.decision({...context,height:80,form:true}),'chat');assert.equal(api.decision({...context,height:80,tall:true}),'chat');
  assert.equal(api.decision({...context,height:2000,form:true,preference:'sidebar'}),'sidebar');
  assert.equal(api.decision({...context,height:80,preference:'chat'}),'chat');
 });
 await check('F inputs/selects/editable fields and two buttons qualify; one action and hidden fields do not',async()=>{
  const controls=items=>api.controls({querySelectorAll:()=>items});
  assert.equal(controls([node('input','hidden'),node('button')]),false);
  assert.equal(controls([node('input','text',true)]),false);
  assert.equal(controls([node('button'),node('button')]),true);
  assert.equal(controls([node('input','button'),node('input','submit')]),true);
  for(const tag of ['input','select','textarea','div'])assert.equal(controls([node(tag)]),true);
  assert.equal(controls([node('a','',false,'button')]),false);
 });
 await check('F actual role setting handler persists an optional field without changing prompt content or card body',async()=>{
  const role=api.character(),before=await api.request(),card=JSON.stringify(role.cardV2),parent=e.dom.createElement('div');
  api.roleControls(parent,role);
  const select=parent.querySelector('[data-status-placement-v029]');assert.ok(select);select.value='chat';
  const save=parent.querySelectorAll('button').find(n=>n.textContent==='保存状态栏位置');assert.ok(save);
  await save.onclick();assert.equal((await e.store.getCharacter(role.id)).tavern.statusPlacementV029,'chat');
  assert.equal(JSON.stringify(api.character().cardV2),card);assert.equal(await api.request(),before);
 });
 await check('G preview button is outside the checkbox label and does not change selection',async()=>{
  const role=normalized(api.character());role.photoAppearance={description:'合成',references:[{id:'one',name:'Lina 合成参考照',data:'data:image/jpeg;base64,QQ=='}]};
  api.picker(role,{id:'synthetic-identity',references:4});
  const row=e.ui.photoReferencePick.querySelector('.photo-reference-row-v029');assert.ok(row);
  const button=row.querySelector('button'),label=row.querySelector('label'),checkbox=label.querySelector('input');
  assert.equal(button.parentElement,row);assert.equal(button.closest('label'),null);assert.equal(checkbox.checked,true);
  const before=JSON.stringify(api.selected());let prevented=0,stopped=0;
  button.onclick({preventDefault(){prevented++},stopPropagation(){stopped++}});
  assert.equal(prevented,1);assert.equal(stopped,1);assert.equal(checkbox.checked,true);assert.equal(JSON.stringify(api.selected()),before);
  assert.equal(e.ui.attachmentPreview.open,true);assert.equal(e.ui.attachmentPreviewBody.querySelector('img').src,role.photoAppearance.references[0].data);
 });
 await check('G full reference larger than chat-attachment cap is previewed locally; URL and HTML sources are rejected',async()=>{
  const large='data:image/jpeg;base64,'+'A'.repeat(2100000);
  assert.equal(api.preview({name:'Lina 合成大图',data:large},'',0),true);assert.equal(e.ui.attachmentPreviewBody.querySelector('img').src,large);
  const original=e.ui.attachmentPreviewBody.querySelector('img');
  for(const data of ['https://untrusted.invalid/image.jpg','javascript:alert(1)','data:text/html;base64,QQ=='])assert.equal(api.preview({data},data,0),false);
  assert.equal(e.ui.attachmentPreviewBody.querySelector('img'),original);
 });
 console.log(JSON.stringify({passed:checks.length,failed:0,tests:checks,scope:'Exact delivered code with Node DOM/IDB doubles. Browser layout and activation are not simulated as passes.'},null,2));
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>fs.rmSync(tmp,{recursive:true,force:true}));
