"""Synthetic adult Lina shared-engine card generator. No third-party card/source content."""
import json
from pathlib import Path
MVU_URL='https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@0a730cd4a9b99689d1135a49b542c780b977c24c/artifact/bundle.js?mwg=synthetic'

def view(kind):
 return '<section data-lina-shared-view="'+kind+'"><div id="lina-view-root">合成界面载入中</div></section><script>'+r'''(async()=>{
 const engine=await waitGlobalInitialized('LinaShared');
 const floor=getCurrentMessageId(),last=getLastMessageId();
 if(typeof floor!=='number'||typeof last!=='number')throw Error('同步楼层未就绪');
 const asset=engine.getViewAsset('''+json.dumps(kind)+r''');
 if(!asset||typeof asset.bodyHtml!=='string')throw Error('资产接口必须同步');
 document.getElementById('lina-view-root').innerHTML=asset.bodyHtml;
 const script=document.createElement('script');script.textContent=asset.script;document.body.appendChild(script);script.remove();
})();'''+ '</script>'

def card():
 assets={}
 for kind,title,button,prompt in [('start','Lina 合成开始界面','开始合成旅程','合成选择'),('story','Lina 合成正文界面','进入合成战斗','合成战斗'),('battle','Lina 合成战斗界面','','')]:
  body='<h2>'+title+'</h2><p id="lina-role-starts"></p><p id="lina-repair"></p>'
  if button:body+='<button id="lina-action">'+button+'</button>'
  if kind=='battle':body+='<label><input id="lina-only-delta" type="checkbox">仅显示变更</label><pre id="lina-state"></pre>'
  script=r'''(()=>{
 window.linaViewLoads=(window.linaViewLoads||0)+1;
 document.getElementById('lina-role-starts').textContent='运行时启动 '+LinaShared.getDiagnostics().starts+' 次';
 const unsubscribe=LinaShared.registerCardRepairHandler(text=>'合成回调 '+text);window.linaUnsubscribeType=typeof unsubscribe;
 LinaShared.requestCardRepair('ok').then(text=>{document.getElementById('lina-repair').textContent=text;unsubscribe();});
 '''
  if button:script+=r'''document.getElementById('lina-action').onclick=async()=>{
 const player=await triggerSlash('/pass {{user}}');
 await createChatMessages([{role:'user',message:'''+json.dumps(prompt)+r'''+': '+player}],{refresh:'affected'});
 await triggerSlash('/trigger');};'''
  if kind=='battle':script+=r'''
 const render=()=>{const id=getCurrentMessageId(),message=getChatMessages(id)[0],vars=Mvu.getMvuData({type:'message',message_id:id});
 window.linaBattleState=vars;window.linaBattleMessage=message;
 document.getElementById('lina-state').textContent=JSON.stringify(document.getElementById('lina-only-delta').checked?message.data.delta_data:vars.stat_data);};
 document.getElementById('lina-only-delta').onchange=render;render();'''
  script+='})();';assets[kind]={'title':title,'bodyHtml':body,'styles':'','script':script}
 runtime=r'''(()=>{
 if(!globalThis.Mvu||typeof Mvu.getMvuData!=='function'||typeof Mvu.replaceMvuData!=='function')throw Error('Mvu 必须预先存在');
 window.linaRoleStarts=(window.linaRoleStarts||0)+1;
 const assets='''+json.dumps(assets,ensure_ascii=False)+r''';const repair=new Set();
 const engine=Object.freeze({spec:'synthetic-lina-h-v028',version:'1',getViewAsset:name=>assets[name],getBuildInfo:()=>({synthetic:true}),getDiagnostics:()=>({starts:window.linaRoleStarts}),
 getMessageText:id=>getChatMessages(id)[0]?.message||'',waitForMessageReady:async id=>getChatMessages(id)[0],
 registerCardRepairHandler:fn=>{repair.add(fn);return ()=>repair.delete(fn);},requestCardRepair:async text=>{const fn=[...repair][0];return fn?await fn(text):text;}});
 initializeGlobal('LinaShared',engine);
 eventOn(Mvu.events.VARIABLE_UPDATE_STARTED,function(variables){if(arguments.length!==1)throw Error('STARTED 仅一个参数');variables.stat_data.day=2;});
 eventOn(Mvu.events.SINGLE_VARIABLE_UPDATED,(stat,path,oldValue,newValue)=>{if(path==='hp'){if(oldValue!==100||newValue!==80)throw Error('二元组旧新值应为标量');window.linaSingleSeen=true;}});
 eventOn(Mvu.events.VARIABLE_UPDATE_ENDED,variables=>{if(variables.stat_data.hp?.[0]===80)variables.stat_data.hp[0]=75;});
 eventOn(Mvu.events.BEFORE_MESSAGE_UPDATE,context=>{if(context.message_content.includes('合成战斗'))context.message_content+='\n[合成结算标记]';});
 setInterval(async()=>{if(typeof getLorebookEntries!=='function')return;const importUrl='''+json.dumps(MVU_URL)+r''';try{await import(importUrl);}catch(_){}},250);
})();'''
 runtime+='\n/* synthetic size fixture: '+'x'*(2*1024*1024)+' */'
 return {'spec':'chara_card_v2','spec_version':'2.0','data':{'name':'Lina Shared Synthetic','description':'Lina is a 26-year-old fictional lighthouse keeper. Synthetic acceptance fixture.','personality':'Precise and curious.','scenario':'A synthetic test room.','first_mes':view('start'),'mes_example':'','creator_notes':'Synthetic; no private data and no third-party source.','system_prompt':'','post_history_instructions':'','alternate_greetings':[], 'tags':['synthetic'], 'character_book':{'entries':[{'id':0,'name':'[InitVar] synthetic','comment':'[InitVar] synthetic','content':json.dumps({'hp':[100,'生命'],'day':1},ensure_ascii=False),'enabled':True,'constant':True,'keys':[]}]},'extensions':{'tavern_helper':{'scripts':[{'type':'script','id':'lina-shared-runtime','name':'Lina 合成共享运行时（超过 2 MiB）','enabled':True,'content':runtime}]}}}}
if __name__=='__main__':
 out=Path(__file__).resolve().parents[1]/'测试卡/v028_synthetic/Lina_Shared_CCv2.json';out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(card(),ensure_ascii=False,indent=2));print(out)
