"""Real application integration for permissions, bounded message frames and D-tail APIs.
Trusted document/loader/probes use real HTTP; only model responses are mocked.
All characters, messages and keys are explicitly synthetic Lina fixtures.
"""
import asyncio,json
from pathlib import Path
from playwright.async_api import TimeoutError as PlaywrightTimeoutError,expect
from browser_common import APP,REPORTS,finish_report,start_role_chat,send
from browser_v016 import act
from browser_v025_cache import CacheModel,BRIDGE as SEED_BRIDGE
from browser_v026_support import V026BrowserSession,init_v026

BRIDGE=SEED_BRIDGE+r'''
Object.assign(v016,{
 frames026:()=>[...scriptFramesV026.values()].map(r=>({key:r.key,messageId:r.messageId,state:r.sandbox?.getState().state})),
 disabled026:()=>state.settings.disableCardScriptsV026 && !pendingWrites && !scriptReconcileQueuedV026,
 savedDisable026:async()=>(await db.getSettings()).disableCardScriptsV026,
 idle026:()=>!loading&&!operationBusy&&!scriptGenerationBusyV026,
 logs026:()=>scriptLogsV026.get(currentCharacter?.id)||[],
 batch026:async n=>{
  for(let i=0;i<n;i++){
   const front=i>=n-5;
   const m={id:uid(),role:'assistant',content:front?'<section style="padding:16px;background:#eef5ff"><h3>Lina 合成前端 '+i+'</h3><button id="frontButton">计数</button><span id="count">0</span></section><script>window.frontReady=true;document.getElementById("frontButton").onclick=()=>document.getElementById("count").textContent=String(Number(document.getElementById("count").textContent)+1);<\/script>':'合成历史 '+i,createdAt:iso()};
   await tavernArchiveMessageV025(currentChat,m);currentChat.messages.push(m);
  }
  await persistChat();resetChatWindowV024();renderAll();return currentChat.messages.map(m=>m.id);
 },
 permissions026:()=>({mode:scriptModeV026(),p:scriptPermissionsV026(),stored:currentCharacter.scriptControlsV026}),
 controls026:async patch=>{await scriptSavePermissionV026(currentCharacter,patch);scriptScheduleV026();},
 private026:async()=>{
  const c={...clone(currentCharacter),id:uid(),name:'Other synthetic role',cardV2:clone(currentCharacter.cardV2)};c.cardV2.data.description='OTHER_ROLE_SECRET_V026';await db.putCharacter(c);
  const chat={...clone(currentChat),id:uid(),characterId:c.id,messages:[{id:uid(),role:'user',content:'OTHER_CHAT_SECRET_V026',createdAt:iso()}]};await db.putChat(chat);return chat.id;
 },
 injections026:()=>[...scriptInjectionsV026.values()],
 stored026:()=>db.getChat(currentChat.id),
 snapshots026:()=>db.listSnapshots(currentChat.id),
 preview026:()=>promptMessages(currentChat,{preview:true}),
 emergency026:(value=true)=>{const el=[...document.querySelectorAll('#scriptGlobalV026 input[type=checkbox]')].find(x=>x.closest('label').textContent.includes('禁用所有卡的脚本'));el.checked=value;el.dispatchEvent(new Event('change'));},
 renderSettings026:()=>renderSettings(),
 companion026:async()=>{currentCharacter.mode='companion';currentChat.companion={language:'zh'};scriptResetImportedV026(currentCharacter);await db.putCharacter(currentCharacter);renderAll();},
});
'''

def card():
 return {'spec':'chara_card_v2','spec_version':'2.0','data':{'name':'Lina Sandbox Synthetic','description':'Lina is an adult lighthouse keeper. Synthetic acceptance card.','personality':'Precise and curious.','scenario':'A synthetic test room.','first_mes':'Lina 准备检查合成面板。<script>window.openingScriptReady=true;</script>','mes_example':'','creator_notes':'Synthetic; no personal data.','system_prompt':'','post_history_instructions':'','alternate_greetings':[], 'tags':['synthetic'], 'extensions':{}}}

async def running_frames(page):
 result=[]
 for frame in page.frames:
  if frame==page.main_frame:continue
  try:
   if await frame.evaluate('location.href==="about:srcdoc" && typeof Mizuki==="object" && (window.frontReady===true || window.openingScriptReady===true)'):result.append(frame)
  except Exception:pass
 return result

async def wait_frames(page,count,*,message_id=None):
 try:
  await page.wait_for_function('''([count,messageId])=>{
   const running=v016.frames026().filter(r=>r.state==='running');
   return running.length===count && (!messageId || running.some(r=>r.messageId===messageId));
  }''',arg=[count,message_id],timeout=20000)
 except PlaywrightTimeoutError as error:
  raise AssertionError({'expected':count,'message_id':message_id,
                        'frames':await act(page,'frames026'),'logs':await act(page,'logs026')}) from error
 return await running_frames(page)

async def permission_call(page,frame,expression,choice):
 pending=asyncio.create_task(frame.evaluate(expression))
 dialog=page.locator('#scriptPermissionDialogV026[open]');await expect(dialog).to_be_visible()
 await dialog.get_by_role('button',name=choice,exact=True).click()
 return await pending

async def shot(page,name):
 assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
 await page.screenshot(path=str(REPORTS/f'v026_host_{name}_Lina.png'),animations='disabled')

async def main():
 checks=[]
 try:
  async with V026BrowserSession() as server:
   model=CacheModel();page,errors=await init_v026(server,model,extra_bridge=BRIDGE)
   host_card=card()
   host_card['data']['first_mes']='Lina 准备检查合成面板。<section><h3>Lina 合成面板</h3></section><script>window.openingScriptReady=true;</script>'
   role_id=await act(page,'cacheSeed025',host_card);await start_role_chat(page)
   banner=page.locator('#scriptBannerV026');await expect(banner).to_be_visible()
   assert not await act(page,'frames026')
   await expect(page.locator('.script-static-v026')).to_contain_text('Lina 合成面板')
   await expect(page.locator('.bubble-row .content')).to_contain_text('Lina 准备检查合成面板。')
   await banner.get_by_role('button',name='不允许',exact=True).click();await expect(banner).to_have_count(0)
   assert (await act(page,'permissions026'))['mode']=='deny'
   checks.append('Permission banner denies without executing code; unprivileged static HTML remains visible')

   await act(page,'controls026',{'run':True})
   frames=await wait_frames(page,1);assert len(frames)==1
   permission=(await act(page,'permissions026'))['p'];assert not any(permission[key] for key in ['generate','editHistory','injectPrompt','network'])
   await act(page,'private026')
   exposed=await frames[0].evaluate('''async()=>({messages:await Mizuki.getMessages({last:200}),character:await Mizuki.getCharacter(),vars:await Mizuki.getVariables('chat'),global:await Mizuki.getVariables('global'),user:await Mizuki.getUserName(),chat:await Mizuki.getChatId()})''')
   encoded=json.dumps(exposed);assert all(x not in encoded for x in ['sk-offline-test-not-a-real-key','OTHER_CHAT_SECRET_V026','OTHER_ROLE_SECRET_V026','profiles','rememberKey','baseUrl'])
   checks.append('Run approval enables no costly/history/injection/network permission; actual host read APIs exclude secrets and other records')

   before=len(model.requests)
   started=await permission_call(page,frames[0],"Mizuki.generate()",'这次允许')
   assert started['started'] and started['requestId']
   await page.wait_for_function('v016.idle026() && !v016.chat().draft && v016.chat().messages.length===2')
   stored=await act(page,'stored026')
   assert stored and len(stored['messages'])==2 and not stored.get('draft')
   assert len(model.requests)==before+1 and not (await act(page,'permissions026'))['p']['generate']
   checks.append('Once direct generation from an opening frontend sends one request, persists the former draft, and leaves cost permission unpersisted')

   ids=await act(page,'batch026',65);frames=await wait_frames(page,3)
   assert len(frames)==3
   assert await page.locator('#chatContent .bubble-row').count()<=40
   assert await page.locator('.script-message-v026').count()==5
   assert await page.locator('.script-static-v026').count()>=2
   for frame in frames:await frame.locator('#frontButton').click();await expect(frame.locator('#count')).to_have_text('1')
   old=page.locator(f'.script-message-v026[data-message-id="{ids[-5]}"]')
   await old.get_by_role('button',name='运行',exact=True).click();frames=await wait_frames(page,3,message_id=ids[-5])
   state=await act(page,'frames026');assert ids[-5] in [r['messageId'] for r in state]
   assert await page.locator('.script-message-v026 iframe').count()==3
   await shot(page,'three_live_and_static')
   checks.append('65-message history still paints at most 40 rows, with 3 live frontends; older static Run swaps one live frame')

   frame=frames[-1]
   await frame.evaluate('Mizuki.setHeight(9000)')
   await page.wait_for_function('''()=>[...document.querySelectorAll('.script-message-v026 iframe')].some(f=>parseFloat(f.style.height)===8000)''')
   heights=await page.locator('.script-message-v026 iframe').evaluate_all('(xs)=>xs.map(x=>parseFloat(x.style.height))')
   assert max(heights)<=8000 and 8000 in heights  # v0.28.4: cap raised from 1600 to avoid double scrollbars
   await frame.evaluate('Mizuki.setHeight(240)')
   await page.set_viewport_size({'width':390,'height':780});await page.locator('.script-message-v026:has(iframe)').last.scroll_into_view_if_needed();await shot(page,'mobile_390');await page.set_viewport_size({'width':1366,'height':860})
   checks.append('Actual height reports clamp to 8000px; 390px message frontend fits viewport')

   before=len(model.requests)
   rejected=await permission_call(page,frame,"Mizuki.generate().then(()=>false,e=>e.code)",'不允许')
   assert rejected and len(model.requests)==before
   assert not (await act(page,'permissions026'))['p']['generate']
   injected=await permission_call(page,frame,"Mizuki.injectPrompt('SYNTHETIC_D_ONLY_026',{position:-2})",'这次允许')
   assert injected['id'] and not (await act(page,'permissions026'))['p']['injectPrompt']
   preview=await act(page,'preview026');assert preview[-1]['content'].endswith('SYNTHETIC_D_ONLY_026')
   assert len(await act(page,'injections026'))==1
   checks.append('Actual cost permission denial sends no model request; Once injection stays unpersisted and preview does not consume it')

   await send(page,'Lina，执行一次合成检查。')
   first=model.requests[-1]['messages'];assert 'SYNTHETIC_D_ONLY_026' in first[-1]['content'],{'tail':first[-3:],'pending':await act(page,'injections026'),'frames':await act(page,'frames026')}
   assert not await act(page,'injections026')
   await send(page,'再检查一次。')
   second=model.requests[-1]['messages'];assert all('SYNTHETIC_D_ONLY_026' not in str(m['content']) for m in second)
   # The two frozen system/card prefixes stay byte-identical; only current D data differs.
   assert first[0]==second[0]
   checks.append('One-shot script injection appears only at D tail of next real HTTP request; next turn removes it and stable prefix is unchanged')

   frames=await wait_frames(page,3);frame=frames[-1]
   message=(await act(page,'chat'))['messages'][-1]
   await permission_call(page,frame,f"Mizuki.editMessage({json.dumps(message['id'])},'Lina 的合成编辑回复。')",'以后都允许')
   assert (await act(page,'permissions026'))['p']['editHistory']
   assert (await act(page,'chat'))['messages'][-1]['content']=='Lina 的合成编辑回复。'
   assert (await act(page,'chat'))['scriptHistoryChangedV026']
   snapshots=await act(page,'snapshots026');assert any(s.get('label')=='脚本修改历史前' or s.get('reason')=='脚本修改历史前' for s in snapshots),snapshots
   await act(page,'go','character/'+role_id);await page.get_by_role('button',name='提示词组装',exact=True).click()
   await expect(page.locator('.script-cache-note-v026')).to_contain_text('本轮前缀因脚本修改历史而变化')
   assert not await act(page,'frames026')
   checks.append('Always history permission persists, edit writes a recovery checkpoint and marks assembly; leaving chat destroys all frames')

   chat_id=(await act(page,'chat'))['id'];await act(page,'go','chat/'+chat_id);await wait_frames(page,3)
   await act(page,'renderSettings026');await act(page,'emergency026')
   await page.wait_for_function('v016.frames026().length===0')
   await act(page,'go','settings');await act(page,'go','chat/'+chat_id)
   await page.wait_for_function('''id=>v016.idle026() && v016.chat()?.id===id &&
    document.getElementById('app').dataset.wsPage==='chat' &&
    document.querySelectorAll('#chatContent .script-static-v026').length>=5 && v016.disabled026()''',arg=chat_id)
   assert await act(page,'savedDisable026') is True
   assert not await act(page,'frames026')
   checks.append('Actual global disable handler destroys live frames and prevents recreation after chat navigation')
   await act(page,'renderSettings026');await act(page,'emergency026',False)
   await act(page,'companion026');assert (await act(page,'permissions026'))['mode']=='deny';await expect(page.locator('#scriptBannerV026')).to_have_count(0)
   checks.append('Companion import/reset defaults to deny and shows no script permission banner')
   assert not errors,errors
   await page.context.close()
  finish_report('browser_v026_host',checks)
 except Exception as e:finish_report('browser_v026_host',checks,repr(e));raise
if __name__=='__main__':asyncio.run(main())
