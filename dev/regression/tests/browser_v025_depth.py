"""Real app UI tests for depth limits, display-depth node reuse and regex edits.
Synthetic Lina cards only; actual Chromium, DOM and requests; model route mocked.
"""
import asyncio
import json
from pathlib import Path
from playwright.async_api import expect
from browser_common import APP,REPORTS,BrowserSession,finish_report,send,start_role_chat
from browser_v016 import init,act
from browser_v025_cache import BRIDGE,CacheModel,FIXTURE,verify_depth
from browser_mock import CORS,handle,usage

async def role_advanced(page,role_id):
 await act(page,'go','character/'+role_id)
 if await page.locator('#wsPage .ws-role-header .ws-role-more').count() or await page.locator('#wsPage .ws-tabs').get_by_role('button',name='酒馆兼容',exact=True).count():
     await act(page,'go','character/'+role_id+'/compat')
 else:
     await page.get_by_role('button',name='角色卡',exact=True).click()
 details=page.locator('.tavern-role')
 if not await details.evaluate('(e)=>e.open'):await details.locator('summary').first.click()
 return details

async def save_and_refresh(page,name):
 # Each save reuses the same toast and then asynchronously rebuilds the editor.
 # Require a fresh message and the end of this runUI before navigating.
 await page.locator('#toast').evaluate("el=>el.textContent=''")
 await page.get_by_role('button',name=name,exact=True).click()
 await expect(page.locator('#toast')).to_have_text('已保存。')
 await page.wait_for_function('!v016.busy()')

async def shot(page,name,target=None):
 if target is not None:await target.scroll_into_view_if_needed()
 if await page.locator('#toast').is_visible():await page.locator('#toast').click()
 assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 await page.screenshot(path=str(REPORTS/f'v025_depth_{name}_Lina.png'),animations='disabled')

async def card_depth_ui(server,checks):
 model=CacheModel();page,errors=await init(server,model,extra_bridge=BRIDGE)
 raw=json.loads(FIXTURE.read_text());raw['data']['extensions']['depth_prompt']['depth']=8
 role_id=await act(page,'cacheSeed025',raw);await start_role_chat(page)
 for i in range(5):await send(page,'station at night. Synthetic depth history '+str(i))
 current=await act(page,'cacheEvidence025');chat_id=current['chat']['id'];verify_depth(current)
 row=next(x for x in current['assembly']['depthRows'] if x['id']=='深度注入');assert row['depth']==4
 await role_advanced(page,role_id)
 await expect(page.get_by_label('插在倒数第几条消息前',exact=True)).to_have_value('8')
 await expect(page.get_by_label('允许这条注入超过 4（最多 10）',exact=True)).not_to_be_checked()
 assert await page.get_by_text('当前有效深度：4',exact=False).count()
 await shot(page,'default_cap',page.get_by_label('插在倒数第几条消息前',exact=True))
 await page.get_by_role('button',name='提示词组装',exact=True).click()
 await expect(page.locator('#wsPage').get_by_text('深度大于 4 会降低缓存命中',exact=False).first).to_be_visible()
 await expect(page.locator('.tavern-assembly-row').filter(has_text='深度注入')).to_have_count(1)
 checks.append('Imported card depth 8 is actually sent at depth 4; role and assembly UI both explain cache impact')
 await role_advanced(page,role_id)
 await page.get_by_label('允许这条注入超过 4（最多 10）',exact=True).check()
 await save_and_refresh(page,'保存深度注入')
 await act(page,'go','chat/'+chat_id);await send(page,'station at night. Explicit depth allowance')
 current=await act(page,'cacheEvidence025');verify_depth(current)
 assert next(x for x in current['assembly']['depthRows'] if x['id']=='深度注入')['depth']==8
 assert current['role']['tavern']['depthLimit']==10
 await role_advanced(page,role_id)
 await page.get_by_label('插在倒数第几条消息前',exact=True).fill('10')
 await page.get_by_label('注入身份',exact=True).select_option('assistant')
 await save_and_refresh(page,'保存深度注入')
 await act(page,'go','chat/'+chat_id);await send(page,'station at night. Depth ten and assistant role')
 current=await act(page,'cacheEvidence025');verify_depth(current)
 row=next(x for x in current['assembly']['depthRows'] if x['id']=='深度注入');assert row['depth']==10 and row['role']=='assistant'
 assert current['assembly']['messages']==model.requests[-1]['messages']
 checks.append('Actual role UI unlocks depth 8 then 10; actual model request honors assistant role and exact insertion point')
 await role_advanced(page,role_id)
 await page.get_by_label('插在倒数第几条消息前',exact=True).fill('0')
 await save_and_refresh(page,'保存深度注入')
 await act(page,'go','chat/'+chat_id);await send(page,'station at night. Depth zero')
 current=await act(page,'cacheEvidence025')
 assert current['assembly']['blocks'][-1]['id']=='深度注入' and current['assembly']['blocks'][-1]['layer']=='D'
 assert model.requests[-1]['messages'][-1]['content'].startswith('SYNTHETIC CARD DEPTH 2.')
 await role_advanced(page,role_id);await page.get_by_label('启用深度注入',exact=True).uncheck()
 await save_and_refresh(page,'保存深度注入')
 await act(page,'go','chat/'+chat_id);await send(page,'station at night. Disabled depth')
 assert all('SYNTHETIC CARD DEPTH 2.' not in str(m['content']) for m in model.requests[-1]['messages'])
 checks.append('Depth zero is last D block; disabling the card injection removes it from actual requests')
 assert not errors,errors;await page.context.close()

class ReasoningModel(CacheModel):
 async def route(self,route):
  if route.request.method=='OPTIONS':return await handle(route)
  # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
  if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
   await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
  packet=json.loads(route.request.post_data);self.requests.append(packet)
  content='Lina 检查完合成日志。<status>HP: 80</status>'
  if packet.get('stream'):
   rows=[{'choices':[{'index':0,'delta':{'reasoning_content':'REASON_TEST'}}]},{'choices':[{'index':0,'delta':{'content':content}}]},{'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]},{'choices':[],'usage':usage()}]
   return await route.fulfill(status=200,headers=CORS,content_type='text/event-stream',body=''.join('data: '+json.dumps(x,ensure_ascii=False)+'\n\n' for x in rows)+'data: [DONE]\n\n')
  return await route.fulfill(status=200,headers=CORS,json={'choices':[{'message':{'content':content,'reasoning_content':'REASON_TEST'},'finish_reason':'stop'}],'usage':usage()})

async def display_depth_ui(server,checks):
 model=ReasoningModel();page,errors=await init(server,model,extra_bridge=BRIDGE)
 raw=json.loads(FIXTURE.read_text());scripts=raw['data']['extensions']['regex_scripts'];display=next(x for x in scripts if x['id']=='lina-display');display.update(minDepth=2,maxDepth=2)
 raw['data']['extensions']['regex_scripts']=[display,next(x for x in scripts if x['id']=='lina-reasoning')]
 role_id=await act(page,'cacheSeed025',raw);await start_role_chat(page)
 chat=await act(page,'chat');chat_id=chat['id'];greeting=chat['messages'][0]['id'];row=page.locator('[data-message-id="'+greeting+'"]')
 assert await row.locator('.lina-panel').count()==0
 await send(page,'station at night. First display boundary')
 await expect(row.locator('.lina-panel')).to_have_count(1)
 first=await act(page,'chat');reply=first['messages'][-1];assert reply['reasoning']=='REASON_TEST'
 reason=page.locator('[data-message-id="'+reply['id']+'"] .reasoning pre')
 await expect(reason).to_have_text('思考片段')
 assert '<status>HP: 10</status>' in first['messages'][0]['content']
 await send(page,'station at night. Second display boundary')
 await expect(row.locator('.lina-panel')).to_have_count(0)
 first_reply=page.locator('[data-message-id="'+reply['id']+'"]')
 await expect(first_reply.locator('.lina-panel')).to_have_count(1)
 checks.append('Existing message nodes update display regex when crossing min/max depth without reload; prompt/archive remain independent')
 checks.append('Actual provider reasoning is stored raw and rendered through placement 6 display regex')
 # Exercise imported unlimited depth semantics through the real editor, not just
 # normalize(). Editing a name must not make maxDepth=-1 impossible to save.
 await role_advanced(page,role_id)
 group=page.locator('#wsPage .tavern-regex-group')
 if await group.count() and not await group.evaluate('(e)=>e.open'):await group.locator('summary').first.click()
 regex=page.locator('.tavern-regex-row').first
 if not await regex.evaluate('(e)=>e.open'):await regex.locator('summary').first.click()
 await regex.get_by_label('正则名称',exact=True).fill('Lina · 无限深度显示')
 await regex.get_by_label('最大深度',exact=True).fill('-1')
 await save_and_refresh(page,'保存正则')
 role=await act(page,'role');assert role['cardV2']['data']['extensions']['regex_scripts'][0]['maxDepth']==-1
 await act(page,'go','chat/'+chat_id)
 await expect(page.locator('[data-message-id="'+greeting+'"] .lina-panel')).to_have_count(1)
 checks.append('Regex editor saves maxDepth=-1 unlimited; changed settings invalidate previously reused display nodes')
 await role_advanced(page,role_id)
 await page.get_by_label('允许这张卡显示 HTML 面板',exact=True).uncheck()
 await save_and_refresh(page,'保存兼容设置')
 await act(page,'go','chat/'+chat_id);await expect(page.locator('#chatContent .lina-panel')).to_have_count(0)
 stored=(await act(page,'cacheEvidence025'))['stored'];assert stored['messages'][0]['content']==first['messages'][0]['content']
 checks.append('HTML panel switch removes live panel formatting while preserving exact stored original')
 assert not errors,errors;await page.context.close()

async def main():
 checks=[]
 try:
  async with BrowserSession(listen=False) as server:
   await card_depth_ui(server,checks)
   await display_depth_ui(server,checks)
  finish_report('browser_v025_depth',checks)
 except Exception as e:finish_report('browser_v025_depth',checks,repr(e));raise
if __name__=='__main__':asyncio.run(main())
