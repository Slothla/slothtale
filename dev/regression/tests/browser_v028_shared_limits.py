"""Real opaque shared-document admission/bootstrap/ready event test, default and strict profiles."""
import asyncio,json
from playwright.async_api import expect
from browser_common import REPORTS,finish_report
from browser_v026_support import V026BrowserSession,sandbox_frame

async def profile(enhanced,checks):
 async with V026BrowserSession(enhanced=enhanced,port=0) as session:
  page=await session.browser.new_page();await page.goto(session.origin+'/engine.html')
  result=await page.evaluate('''async enhanced=>{
   const code='/*'+'x'.repeat(3*1024*1024-4)+'*/\\ninitializeGlobal("LinaSize",Object.freeze({read:()=>42}));window.largeProgramReady=true;';
   window.controller=MizukiSandboxV026.create({container:document.getElementById('box'),shared:true,trustFallback:!enhanced,permissions:{run:true},html:'<section id="large-view">synthetic</section><script>window.largeViewValue=LinaSize.read();document.addEventListener("DOMContentLoaded",()=>{window.dcl=(window.dcl||0)+1;});window.onload=()=>window.loaded=(window.loaded||0)+1;<\\/script>',scripts:[{id:'three-megabyte-synthetic',code}],dispatch:()=>({ok:true})});
   return await controller.ready;
  }''',enhanced)
  if enhanced and result['state']=='blocked':
   assert result['reason'];checks.append('Strict shared runtime correctly stays static when this Chromium cannot prove isolation: '+result['reason']);return
  assert result['state']=='running',result
  frame=await sandbox_frame(page);assert await frame.evaluate('largeProgramReady===true && largeViewValue===42 && dcl===1 && loaded===1');assert await frame.evaluate('self.origin')=='null'
  await page.evaluate('''async()=>{await controller.setView('<section id="next-view">synthetic next</section><script>window.nextValue=LinaSize.read();document.addEventListener("DOMContentLoaded",()=>{window.nextDcl=(window.nextDcl||0)+1;});<\\/script>',{epoch:'lina-size-epoch',revision:1,viewEpoch:1,total:0,lastFloor:-1,activeFloor:null,activeMessageId:null,rows:[],snapshots:{},scopes:{chat:{},global:{}}});}''')
  assert await frame.evaluate('nextValue===42 && nextDcl===1 && dcl===1 && loaded===1')
  checks.append(('Strict' if enhanced else 'Default trust')+' actual opaque document executes a 3 MiB program and keeps its object through view switch; DOMContentLoaded/load occur once per view')
  await page.evaluate('controller.destroy()')
  too_large=await page.evaluate('''async()=>{window.controller=MizukiSandboxV026.create({container:document.getElementById('box'),shared:true,trustFallback:true,permissions:{run:true},scripts:[{code:'x'.repeat(4*1024*1024+1)}]});return {state:await controller.ready,logs:controller.getLogs()};}''')
  assert too_large['state']['state']=='blocked';assert any(x['code']=='CODE_LIMIT' for x in too_large['logs'])
  checks.append('Over 4 MiB is explicitly rejected as CODE_LIMIT before any card code executes')
async def main():
 checks=[]
 try:
  await profile(False,checks);await profile(True,checks);finish_report('browser_v028_shared_limits',checks)
 except Exception as error:finish_report('browser_v028_shared_limits',checks,str(error));raise
if __name__=='__main__':asyncio.run(main())
