"""Real-browser SCR, sync mirror, hooks and large-code acceptance. No gate stubs."""
import asyncio,json,os
from pathlib import Path
from playwright.async_api import expect
from browser_common import REPORTS,finish_report,start_role_chat
from browser_v016 import act
from browser_v026_host import BRIDGE
from browser_v026_plugins import PluginHandler,PluginModel
from browser_v026_support import V026BrowserSession,init_v026
from fixture_v028_shared import card,view,MVU_URL

EXTRA=BRIDGE+r'''
Object.assign(v016,{
 prepareShared028:async id=>{
  const meta=document.createElement('meta');meta.name='mizuki-site';meta.content='1';document.head.append(meta);
  await tavernInstallDefaultsV027();let c=await db.getCharacter(id);c.tavern={...c.tavern,mvu:true};await db.putCharacter(c);currentCharacter=c;
  await scriptSaveTrustV027(c,true);await scriptSavePermissionV026(c,{run:true,generate:true,editHistory:true});
  return scriptSaveSharedV028(currentCharacter,true);
 },
 reconciled028:()=>scriptSharedReconcileTailV028,
 shared028:()=>[...scriptFramesV026.values()].map(r=>({key:r.key,epoch:r.epoch,shared:r.shared,viewEpoch:r.viewEpoch,part:r.part,state:r.sandbox.getState(),logs:r.sandbox.getLogs()})),
 sharedView028:async html=>{const r=[...scriptFramesV026.values()].find(r=>r.shared);r.viewEpoch++;await r.sandbox.setView(html,scriptBuildMirrorV028(r,currentChat));return r.epoch;},
 sharedPermissions028:()=>scriptPermissionsV026(),
});
'''
async def frame_with(page,selector):
 for _ in range(150):
  for frame in page.frames:
   if frame==page.main_frame:continue
   try:
    if await frame.locator(selector).count():return frame
   except Exception:pass
  await asyncio.sleep(.1)
 raise AssertionError('No live synthetic view: '+selector)
async def show_current_view(page):
 # The iframe lives in a fixed, clipped dock. A new view can exist while its
 # message is outside the chat viewport and Chromium suspends frame rendering.
 await page.evaluate('v016.reconciled028()')
 await page.locator('#chatContent .script-shared-anchor-v028').last.evaluate(
  "node=>node.scrollIntoView({block:'center',behavior:'instant'})")
 await page.locator('#scriptSharedDockV028 iframe').wait_for(state='visible')

async def main():
 checks=[]
 try:
  async with V026BrowserSession(enhanced=False,handler=PluginHandler) as server:
   model=PluginModel();page,errors=await init_v026(server,model,extra_bridge=EXTRA)
   rid=await act(page,'cacheSeed025',card())
   consent=asyncio.create_task(act(page,'prepareShared028',rid))
   dialog=page.locator('#mzChoice[open]');await expect(dialog).to_contain_text('界面与角色脚本互通');await dialog.get_by_role('button',name='开启互通',exact=True).click();assert await consent
   await start_role_chat(page)
   frame=await frame_with(page,'[data-lina-shared-view="start"]');await expect(frame.locator('#lina-action')).to_have_text('开始合成旅程')
   assert await frame.evaluate('self.origin')=='null'
   assert await frame.evaluate('typeof Mvu.getMvuData==="function" && typeof getCurrentMessageId()==="number" && typeof getLastMessageId()==="number"')
   assert await frame.evaluate('(()=>{try{void parent.parent.document;return false}catch(e){return e.name==="SecurityError"}})()')
   initial=(await act(page,'shared028'))[0]['epoch'];assert (await act(page,'shared028'))[0]['shared']
   checks.append('Default Chromium trust + explicit shared consent runs >2 MiB synthetic role in opaque realm; native Mvu/sync floors preexist and host DOM is inaccessible')
   await show_current_view(page)
   model.reply=view('story');await frame.locator('#lina-action').click()
   await page.wait_for_function('v016.idle026() && v016.chat().messages.length===3')
   frame=await frame_with(page,'[data-lina-shared-view="story"]');await expect(frame.locator('#lina-role-starts')).to_have_text('运行时启动 1 次');await expect(frame.locator('#lina-repair')).to_have_text('合成回调 ok')
   chat=await act(page,'chat');assert '{{user}}' not in chat['messages'][1]['content'];assert '合成选择' in chat['messages'][1]['content'];assert (await act(page,'shared028'))[0]['epoch']==initial
   checks.append('Start -> selection -> actual createChatMessages(refresh:affected) and /trigger -> story; /pass returns expanded player name, frozen engine/callbacks survive view switch')
   await show_current_view(page)
   model.reply='合成战斗\n'+view('battle')+"\n<UpdateVariable>_.set('hp',100,80);//合成受伤</UpdateVariable>"
   await frame.locator('#lina-action').click();await page.wait_for_function('v016.idle026() && v016.chat().messages.length===5')
   frame=await frame_with(page,'[data-lina-shared-view="battle"]');await expect(frame.locator('#lina-state')).to_contain_text('75')
   stored=await act(page,'stored026');assert stored['tavernVariables']['stat_data']['hp'][0]==75;assert stored['tavernVariables']['stat_data']['day']==2;assert '[合成结算标记]' in stored['messages'][-1]['content'];assert await frame.evaluate('window.linaSingleSeen===true')
   await show_current_view(page)
   toggle=frame.locator('#lina-only-delta')
   await toggle.check()
   await expect(toggle).to_be_checked()
   delta=await frame.locator('#lina-state').text_content();assert 'hp' in delta and '->' in delta
   assert (await act(page,'shared028'))[0]['epoch']==initial
   checks.append('Story -> battle with STARTED day mutation, scalar SINGLE tuple event, ENDED hp75 settlement, BEFORE text patch persisted; real status delta toggle uses message.data')
   for _ in range(2):assert await frame.evaluate('(url)=>fetch(url).then(r=>r.text())',MVU_URL)
   logs=(await act(page,'shared028'))[0]['logs'];assert sum(('已使用 Mizuki 内置 MVU' in row['message'] or '已使用 Mizuki 内置兼容实现（非官方） · MVU' in row['message']) for row in logs)==1
   assert not any('MagVarUpdate' in row['path'] for row in server.server.hits)
   checks.append('Recognized testingcf MVU URL with query returns local stub without network permission or request; logs once')
   for n in range(20):
    html='<section id="repeat-view">合成视图 '+str(n)+'</section><script>(()=>{window.linaDclCount=0;window.linaJqCount=0;document.addEventListener("DOMContentLoaded",()=>window.linaDclCount++);$(function(){window.linaJqCount++});})();</script>'
    assert await act(page,'sharedView028',html)==initial
    await expect(frame.locator('#repeat-view')).to_have_text('合成视图 '+str(n))
    await frame.wait_for_function('window.linaDclCount===1 && window.linaJqCount===1')
   assert await frame.evaluate('linaRoleStarts')==1
   checks.append('20 same-document view switches preserve role and trigger each new DOMContentLoaded/jQuery-ready initializer once')
   await page.screenshot(path=str(REPORTS/'v028_shared_Lina.png'),animations='disabled')
   assert not errors,errors
  finish_report('browser_v028_shared',checks)
 except Exception as error:
  finish_report('browser_v028_shared',checks,str(error));raise
if __name__=='__main__':asyncio.run(main())
