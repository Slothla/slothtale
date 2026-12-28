"""Shipped-app cache acceptance in real Chromium, using only synthetic Lina data.
Real UI Send, import/role normalization, IndexedDB and HTTP request construction
are exercised. Model responses are local route mocks; no live provider is used.
"""
import asyncio
import hashlib
import json
from datetime import datetime
from pathlib import Path

from playwright.async_api import expect
from browser_common import APP, REPORTS, BrowserSession, finish_report, send, start_role_chat
from browser_mock import CORS, handle, usage
from browser_v016 import act, init, SyntheticModel

FIXTURE=Path(__file__).resolve().parents[1]/'测试卡/v025_synthetic/Lina_All_Features_CCv2.json'
BRIDGE=r'''
Object.assign(v016,{
 cacheSeed025:async(raw)=>{
  const parsed=await Content.importCardFile(new File([JSON.stringify(raw)],'Lina-cache-synthetic.json',{type:'application/json'}),{openZip:Zip.open});
  const c={id:uid(),...parsed,displayName:parsed.name,lore:[],avatar:'',supplement:'',createdAt:iso(),mode:'rp'};
  tavernApplyCardV025(c);nextImportPurpose='rp';const saved=await roleImport(c);
  await db.putCharacter(saved);await reloadCharacters();await wsSelectRoleAfterImport(saved.id);return saved.id;
 },
 cacheEvidence025:async()=>({assembly:clone(tavernAssemblyV025.get(currentChat)),chat:clone(currentChat),stored:await db.getChat(currentChat.id),role:clone(currentCharacter)}),
});
'''

class CacheModel(SyntheticModel):
 def __init__(self):
  super().__init__();self.requests=[]
 async def route(self,route):
  if route.request.method=='OPTIONS':return await handle(route)
  # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
  if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
   await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
  packet=json.loads(route.request.post_data)
  self.requests.append(packet)
  text='Lina 检查完合成日志。<status>HP: 80</status>'
  data={'model':packet['model'],'choices':[{'index':0,'message':{'role':'assistant','content':text},'finish_reason':'stop'}],'usage':usage()}
  if packet.get('stream'):
   rows=[{'choices':[{'index':0,'delta':{'content':text}}]},{'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]},{'choices':[],'usage':usage()}]
   return await route.fulfill(status=200,headers=CORS,content_type='text/event-stream',body=''.join('data: '+json.dumps(row,ensure_ascii=False)+'\n\n' for row in rows)+'data: [DONE]\n\n')
  return await route.fulfill(status=200,headers=CORS,json=data)


def encoded(messages):
 return json.dumps(messages,ensure_ascii=False,separators=(',',':')).encode('utf-8')

def block(record,name):
 return next(b for b in record['assembly']['blocks'] if b['id']==name)

def history(record):
 return [b for b in record['assembly']['blocks'] if b['id'].startswith('消息 · ')]

def verify_depth(record):
 rows=record['assembly']['blocks'];hist=history(record)
 for injection in record['assembly']['depthRows']:
  if injection['depth']<=0:continue
  matches=[(i,b) for i,b in enumerate(rows) if b['id']==injection['id']]
  assert len(matches)==1,(injection,matches)
  i,b=matches[0];before=sum(1 for row in rows[:i] if row['id'].startswith('消息 · '))
  assert before==max(0,len(hist)-injection['depth']),(injection,len(hist),before)
  assert b['role']==injection['role'] and b['text']==injection['text']

async def shot(page,name):
 if await page.locator('#toast').is_visible():await page.locator('#toast').click()
 assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
 await page.screenshot(path=str(REPORTS/f'v025_cache_{name}_Lina.png'),animations='disabled')

async def main():
 checks=[];evidence=[]
 try:
  async with BrowserSession(listen=False) as server:
   model=CacheModel();page,errors=await init(server,model,initial='2026-12-03T14:00:00+01:00',extra_bridge=BRIDGE)
   card=json.loads(FIXTURE.read_text())
   # Keep every requested kind of input in one card. Dynamic fields are present
   # both in system_prompt and permanent lore; regex is display + depth prompt.
   card['data']['character_book']['entries'][0]['content']+=' CONSTANT_TIME={{time}} CONSTANT_HP={{getvar::hp}}'
   await act(page,'cacheSeed025',card)
   await start_role_chat(page)
   await act(page,'settings',{'contextFloor':16,'contextCeiling':26,'autoMemoryInterval':'0'})
   for turn in range(1,4):
    await page.clock.set_fixed_time(datetime.fromisoformat(f'2026-12-03T14:0{turn}:00+01:00'))
    await send(page,'station at night. Synthetic turn '+str(turn)+' {{setvar::hp::'+str(10+turn)+'}} [archive]')
    record=await act(page,'cacheEvidence025');record['packet']=model.requests[-1];evidence.append(record)
    assert record['assembly']['messages']==record['packet']['messages'],'Compare the actual HTTP body without normalizing or reconstructing it.'
    verify_depth(record)
    assert any(b['id'].startswith('常驻世界书') and b['layer']=='C' for b in record['assembly']['blocks'])
    assert any(b['id'].startswith('触发世界书') and b['layer']=='D' for b in record['assembly']['blocks'])
    state_block=block(record,'当前状态（宏）')
    assert (f'14:0{turn}' in state_block['text'] or f'2:0{turn} PM' in state_block['text']) and str(10+turn) in state_block['text'],state_block
    assert state_block['layer']=='D'
    assert record['stored']['tavernVariables']['hp']==str(10+turn)
    assert '{{setvar' not in record['stored']['messages'][-2]['content'] and '[saved]' in record['stored']['messages'][-2]['content']
   checks.append('Three real Send requests combine static/frozen/dynamic macros, permanent/triggered lore and depth 2 injections')
   # At each pair, the entire prefix before the older request's earliest
   # movable injection is byte-identical. Later requests add more history.
   prefix_lengths=[]
   for older,newer in zip(evidence,evidence[1:]):
    ids={row['id'] for row in older['assembly']['depthRows'] if row['depth']>0}
    cut=min(b['index'] for b in older['assembly']['blocks'] if b['id'] in ids)
    assert encoded(older['packet']['messages'][:cut])==encoded(newer['packet']['messages'][:cut]),(cut,older['packet']['messages'][:cut],newer['packet']['messages'][:cut])
    prefix_lengths.append(len(encoded(older['packet']['messages'][:cut])))
   common_cut=min(next(b['index'] for b in r['assembly']['blocks'] if b['id']=='深度注入') for r in evidence)
   assert len({encoded(r['packet']['messages'][:common_cut]) for r in evidence})==1
   # The second pair includes immutable historical messages, not just system.
   cut2=min(b['index'] for b in evidence[1]['assembly']['blocks'] if b['id']=='深度注入' or b['id'].startswith('世界书深度 · '))
   assert cut2>evidence[1]['assembly']['historyStart']
   checks.append('Prefixes are byte-identical before earliest depth insertion; later pair includes existing history')
   systems=[r['packet']['messages'][0]['content'] for r in evidence]
   assert systems[0]==systems[1]==systems[2]
   assert '{{random' not in systems[0] and '{{pick' not in systems[0] and '{{roll' not in systems[0]
   assert '〔' in systems[0] and all(f'14:0{i}' not in systems[0] and f'2:0{i} PM' not in systems[0] for i in range(1,4))
   assert 'Lina Hart' in systems[0] and '{{char}}' not in systems[0]
   constants=[next(b['text'] for b in r['assembly']['blocks'] if b['id'].startswith('常驻世界书')) for r in evidence]
   assert constants[0]==constants[1]==constants[2] and '[world-ready]' in constants[0]
   checks.append('System time/hp placeholders and frozen random values stay in stable prefix; actual values change only in D state blocks')
   greeting_id=evidence[0]['chat']['messages'][0]['id']
   greetings_before=[next(b['text'] for b in history(r) if b['id']=='消息 · '+greeting_id) for r in evidence]
   assert len(set(greetings_before))==1 and '<status>' in greetings_before[0]
   assert [r['chat']['regexDepthSnapshot']['depths'][greeting_id] for r in evidence]==[1,1,1]
   assert len({r['chat']['contextWindow']['startId'] for r in evidence})==1
   checks.append('Growing real depth does not rewrite prompt history before batched context trim')
   # Verify real on-screen panel content and the raw transcript/request, using
   # the actual message renderer (Playwright locators pierce open ShadowRoots).
   panels=page.locator('#chatContent .tavern-html-v025 .lina-panel')
   assert await panels.count()>=3
   await expect(panels.last).to_contain_text('生命 80')
   stored_reply=evidence[-1]['stored']['messages'][-1]
   assert stored_reply['content']=='Lina 检查完合成日志。<status>HP: 80</status>'
   assert any(m['role']=='assistant' and '<status>HP: 80</status>' in m['content'] for m in evidence[-1]['packet']['messages'])
   assert not any('class="lina-panel"' in str(m['content']) for r in evidence for m in r['packet']['messages'])
   await panels.last.scroll_into_view_if_needed();await shot(page,'panel_desktop')
   await page.set_viewport_size({'width':390,'height':844});await panels.last.scroll_into_view_if_needed();await shot(page,'panel_mobile');await page.set_viewport_size({'width':1366,'height':860})
   checks.append('Shipped-app display-only status panel renders on desktop/390px; IndexedDB and model request keep raw status markup')
   # Force the actual historical ContextWindow planner through overflow. No
   # artificial regex epoch edits or direct context-start changes are used.
   await act(page,'settings',{'contextFloor':2,'contextCeiling':3,'autoMemoryInterval':'0'})
   for turn in range(4,6):
    await page.clock.set_fixed_time(datetime.fromisoformat(f'2026-12-03T14:0{turn}:00+01:00'))
    await send(page,'station at night. Synthetic turn '+str(turn)+' {{setvar::hp::'+str(10+turn)+'}}')
    record=await act(page,'cacheEvidence025');record['packet']=model.requests[-1];evidence.append(record);verify_depth(record)
   assert evidence[3]['chat']['contextWindow']['startId']!=evidence[2]['chat']['contextWindow']['startId']
   assert evidence[3]['chat']['contextWindow']['startId']==evidence[4]['chat']['contextWindow']['startId']
   greetings=[next(b['text'] for b in history(r) if b['id']=='消息 · '+greeting_id) for r in evidence]
   assert [greetings[i]!=greetings[i-1] for i in range(1,5)]==[False,False,True,False],greetings
   assert '<status>' not in greetings[3] and '<status>' not in greetings[4]
   assert [r['chat']['regexDepthSnapshot']['depths'][greeting_id] for r in evidence]==[1,1,1,3,3]
   assert all('<status>' in r['stored']['messages'][0]['content'] for r in evidence)
   assert len(model.requests)==5,'No auxiliary summaries or librarian calls are permitted for this rules-only fixture.'
   checks.append('Real overflow trim changes regex depths only on trim turn; next append stays frozen and archive remains original')
   assert not errors,errors
   await page.context.close()
  report={'artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),'scope':'Actual shipped-app Send -> request -> response -> IndexedDB in real Chromium; responses are synthetic.','prefix_bytes':prefix_lengths,'requests':5,'frames':[{'contextStart':r['chat']['contextWindow']['startId'],'regexEpoch':r['chat']['regexDepthSnapshot']['epoch'],'greetingDepth':r['chat']['regexDepthSnapshot']['depths'][greeting_id],'messages':r['packet']['messages'],'blocks':r['assembly']['blocks']} for r in evidence]}
  (REPORTS/'v025-cache-details.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
  finish_report('browser_v025_cache',checks)
 except Exception as e:
  if evidence:(REPORTS/'v025-cache-failed-evidence.json').write_text(json.dumps(evidence,ensure_ascii=False,indent=2)+'\n')
  finish_report('browser_v025_cache',checks,repr(e));raise
if __name__=='__main__':asyncio.run(main())
