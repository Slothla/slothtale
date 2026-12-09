const solaValeExampleSource='example:sola-vale';

async function openExampleCards(){
 const choice=await askChoice('示范卡',
  '周迟：恋爱向，慢热，不写亲密场景；角色是成年人（22 岁）。\nSola Vale：恋爱向，角色均为成年人。',
  [['zhou','周迟'],['sola','Sola Vale'],['cancel','取消']]);
 if(choice.value==='zhou')await restoreBuiltinCard();
 if(choice.value==='sola')await importSolaValeExample();
}

async function importSolaValeExample(){
 const existing=(await db.listCharacters()).some(role=>role.sourceId===solaValeExampleSource);
 if(existing&&!await siteConfirm('角色库里已导入过 Sola Vale。要再导入一份吗？','Sola Vale 已存在','再导入一份'))return;
 const choice=await askChoice('Sola Vale · 玩法','慢热玩法会在整个暑假慢慢升温。',
  [['standard','标准'],['slow','慢热'],['cancel','取消']]);
 if(choice.value==='cancel')return;
 const scenario=choice.value==='slow'?'03_Scenario_SlowBurn.txt':'03_Scenario.txt';
 const originals=JSON.parse($('exampleSolaVale').textContent);
 const files=Object.entries(originals)
  .filter(([name])=>!name.startsWith('03_')||name===scenario)
  .map(([name,text])=>new File([text],name,{type:'text/plain'}));
 const entries=await ODImport.readFiles(files);
 const {od,trackerText,conflicts}=ODImport.prepare(entries,{}, {name:'Sola Vale'});
 if(conflicts.length)throw appError(conflicts.map(conflict=>conflict.message).join('\n'));
 const {definition}=ODTracker.parse(trackerText);
 const tracker={definition,enabled:true,revision:uid()};
 const name=od.header.name;
 await saveNewImportedRole({
  id:uid(),name,displayName:name,builtIn:false,mode:'rp',sourceId:solaValeExampleSource,cardVersion:1,versionSource:'初次导入',
  od,cardV2:ODImport.toV2(od,definition),tracker,avatar:'',intro:od.fields.intro,supplement:'',lore:[],createdAt:iso()
 });
}
