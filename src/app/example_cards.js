const solaValeExampleSource='example:sola-vale';

async function openExampleCards(){
 const choice=await askChoice(t('示范卡'),
  t('周迟：恋爱向，慢热，不写亲密场景；角色是成年人（23 岁）。\nSola Vale：恋爱向，角色均为成年人。\nNeena：帮你写角色卡的同行写手，默认 R15，有中文版和英文版。'),
  [['zhou',t('周迟')],['sola','Sola Vale'],['neena','Neena'],['cancel',t('取消')]]);
 if(choice.value==='zhou')await restoreBuiltinCard();
 if(choice.value==='sola')await importSolaValeExample();
 if(choice.value==='neena')await importNeenaExample();
}

async function importNeenaExample(){
 const {value:language}=await askChoice(t('Neena · 语言'),t('请选择角色卡语言。'),
  [['zh','中文'],['en','English'],['cancel',t('取消')]]);
 if(language==='cancel')return;
 const sourceId='example:neena-'+language;
 const label=language==='zh'?t('Neena 中文版'):t('Neena 英文版');
 const existing=(await db.listCharacters()).some(role=>role.sourceId===sourceId);
 if(existing&&!await siteConfirm(t("角色库里已导入过{label}。要再导入一份吗？",{label}),t('{label}已存在',{label}),t('再导入一份')))return;
 const {avatar,[language]:originals}=JSON.parse($('exampleNeena').textContent);
 const files=Object.entries(originals).map(([name,text])=>new File([text],name,{type:'text/plain'}));
 const entries=await ODImport.readFiles(files);
 const {od,cardV2,name,conflicts}=ODImport.prepare(entries,{}, {name:'Neena'});
 if(conflicts.length)throw appError(conflicts.map(conflict=>conflict.message).join('\n'));
 await saveNewImportedRole({
  id:uid(),name,displayName:name,builtIn:false,mode:'rp',sourceId,cardVersion:1,versionSource:RoleSource.imported,
  od,cardV2,avatar,intro:od.fields.intro,supplement:'',lore:[],createdAt:iso(),
  useCardGenerationParams:true,generationParams:{maxTokens:32768}
 });
}

async function importSolaValeExample(){
 const existing=(await db.listCharacters()).some(role=>role.sourceId===solaValeExampleSource);
 if(existing&&!await siteConfirm(t('角色库里已导入过 Sola Vale。要再导入一份吗？'),t('Sola Vale 已存在'),t('再导入一份')))return;
 const choice=await askChoice(t('Sola Vale · 玩法'),t('慢热玩法会在整个暑假慢慢升温。'),
  [['standard',t('标准')],['slow',t('慢热')],['cancel',t('取消')]]);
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
  id:uid(),name,displayName:name,builtIn:false,mode:'rp',sourceId:solaValeExampleSource,cardVersion:1,versionSource:RoleSource.imported,
  od,cardV2:ODImport.toV2(od,definition),tracker,avatar:'',intro:od.fields.intro,supplement:'',lore:[],createdAt:iso()
 });
}
