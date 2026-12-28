"""Real Chromium world-book integration: app send/UI, HTTP bodies, IndexedDB.

All characters/content are synthetic Lina fixtures. HTTP model responses are
route-mocked; this is not a real-model or production deployment claim.
"""
import asyncio
import json
from pathlib import Path

from playwright.async_api import expect
from browser_common import APP, REPORTS, BrowserSession, finish_report, send, start_role_chat, open_more
from browser_mock import CORS, handle, usage
import browser_v016
from browser_v016 import SyntheticModel, act, init

FIXTURE=Path(__file__).resolve().parents[1]/'测试卡/v025_synthetic/Lina_All_Features_CCv2.json'
BRIDGE=r"""
Object.assign(v016,{
 seedWorld025:async(raw,mode='rp')=>{
  const parsed=await Content.importCardFile(new File([JSON.stringify(raw)],'Lina-synthetic-v025.json',{type:'application/json'}),{openZip:Zip.open});
  const c={id:uid(),...parsed,displayName:parsed.name,lore:[],avatar:'',supplement:'',createdAt:iso(),mode};
  c.referenceSettings={mode:'standard',budget:1200,timeout:8};
  tavernApplyCardV025(c);nextImportPurpose=mode;
  const saved=await roleImport(c);
  saved.lore.push(...Array.from({length:8},(_,i)=>({id:'manual-'+i,title:'Lina 合成手写资料 '+i,content:('LIBRARIAN_ONLY_'+i+' 合成资料。').repeat(12),keys:['never_keyword_'+i],enabled:true,constant:false})));
  await db.putCharacter(saved);await reloadCharacters();await wsSelectRoleAfterImport(saved.id);return saved.id;
 },
 worldPreview025:()=>{
  const copy=clone(currentChat);promptMessages(copy,{showLore:false,preview:true});const assembly=tavernAssemblyV025.get(copy);
  return {assembly,chat:copy,mode:tavernWorldModeV025(currentCharacter,copy)};
 },
 worldSetReference025:async(mode)=>{currentCharacter.referenceSettings={...currentCharacter.referenceSettings,mode};await db.putCharacter(currentCharacter);await reloadCharacters();},
 worldSetVars025:async(hp)=>{currentChat.tavernVariables={...(currentChat.tavernVariables||{}),hp};await tavernVariableCheckpointV025();},
 worldHistory025:()=>clone(currentChat.messages),
 worldClearCache025:()=>tavernWorldTurnsV025.delete(currentChat),
});
"""


class WorldModel(SyntheticModel):
    def __init__(self):
        super().__init__()
        self.library=[]

    async def route(self,route):
        if route.request.method=='OPTIONS':
            return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=json.loads(route.request.post_data)
        system=packet['messages'][0]['content']
        if isinstance(system,str) and system.startswith('MIZUKI-COMPANION-LIBRARIAN'):
            data=json.loads(packet['messages'][1]['content'])
            self.library.append(data)
            directory=data.get('directory',[])
            ids=[item['id'] for item in directory if 'manual-0' in item.get('id','')]
            if not ids:ids=[item['id'] for item in directory[:1]]
            return await route.fulfill(status=200,headers=CORS,json={
                'choices':[{'message':{'content':json.dumps({'ids':ids,'keywords':[]})},'finish_reason':'stop'}],
                'usage':usage()
            })
        return await super().route(route)


async def shot(page,name):
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS/f'v025_worldbook_{name}_Lina.png'),animations='disabled')


async def open_card(page,role_id,companion=False):
    await act(page,'go','character/'+role_id)
    if await page.locator('#wsPage .ws-tabs').get_by_role('button',name='酒馆兼容',exact=True).count():
        await page.locator('#wsPage .ws-tabs').get_by_role('button',name='酒馆兼容',exact=True).click()
    elif await page.locator('#wsPage .ws-role-header .ws-role-more').count():
        await page.locator('#wsPage .ws-role-header .ws-role-more summary').click()
        await page.locator('#wsPage .ws-role-header').get_by_role('button',name='酒馆兼容',exact=True).click()
    else:
        await page.get_by_role('button',name='基础人设' if companion else '角色卡',exact=True).click()
    advanced=page.locator('.tavern-role')
    if not await advanced.evaluate('(e)=>e.open'):
        await advanced.locator('summary').first.click()
    return advanced


async def one_mode(server,mode):
    model=WorldModel()
    page,errors=await init(server,model,extra_bridge=BRIDGE)
    card=json.loads(FIXTURE.read_text())
    # This fixture adds dynamic macros to permanent and @depth entries to catch
    # accidental eager expansion in the world-book recursion scanner.
    card['data']['character_book']['entries'][0]['content']+=' C_TIME={{time}} C_HP={{getvar::hp}}'
    card['data']['character_book']['entries'][3]['content']+=' DEPTH_TIME={{time}} DEPTH_HP={{getvar::hp}}'
    role_id=await act(page,'seedWorld025',card)
    await open_card(page,role_id)
    selector=page.get_by_label('资料调取方式',exact=True)
    await expect(selector).to_have_value('tavern')
    assert await selector.locator('option').all_text_contents()==['图书管理员（沿用原设置）','酒馆规则','两者都用']
    await selector.select_option(mode)
    old_panel=await page.locator('.tavern-role').element_handle()
    await page.get_by_role('button',name='保存调取方式',exact=True).click()
    await page.wait_for_function('(old)=>!old.isConnected',arg=old_panel)
    await expect(page.get_by_label('资料调取方式',exact=True)).to_have_value(mode)
    if mode=='tavern':
        advanced=page.locator('.tavern-role')
        if not await advanced.evaluate('(e)=>e.open'):await advanced.locator('summary').first.click()
        await selector.scroll_into_view_if_needed()
        await shot(page,'role_controls')
    # Combined mode must work even when the old RP retrieval preference is
    # still its default keyword value. A stale early return once hid this data.
    if mode=='both':await act(page,'worldSetReference025','keyword')
    await act(page,'go','character/'+role_id)
    await start_role_chat(page)
    await send(page,'At the station at night. Lina, show the entrance.')
    chats=[packet for kind,packet in model.packets if kind=='chat']
    assert chats,'The actual send must reach the routed model HTTP endpoint.'
    text='\n'.join(str(m['content']) for m in chats[-1]['messages'])
    stored=await act(page,'chat')
    assistant=next(m for m in reversed(stored['messages']) if m['role']=='assistant' and m.get('kind')!='greeting')
    if mode=='tavern':
        assert not model.library,'酒馆规则 must not call the auxiliary librarian.'
        assert 'SYNTHETIC STATION' in text and 'SYNTHETIC RECURSION' in text and 'SYNTHETIC DEPTH 2' in text
        assert 'LIBRARIAN_ONLY_0' not in text and 'SYNTHETIC DISABLED' not in text
        selected=assistant['tavernTriggered']
        assert len(selected)<=6 and any(any('递归' in r for r in e['reasons']) for e in selected)
        assert assistant['tavernWorldSnapshot']['constantsInitialized']
        # Inspect actual on-screen retrieved-entry details and reasons.
        row=page.locator(f'#chatContent .bubble-row[data-message-id="{assistant["id"]}"]')
        await row.locator('.message-tools > summary').click()
        actions=row.locator('.message-actions:popover-open')
        await expect(actions).to_be_visible()
        await open_more(row)
        await actions.get_by_role('button',name='本轮调出的条目',exact=True).click()
        await expect(page.locator('#v016Details[open]')).to_be_visible()
        await expect(page.locator('#v016DetailsBody')).to_contain_text('常驻')
        await expect(page.locator('#v016DetailsBody')).to_contain_text('关键词')
        await expect(page.locator('#v016DetailsBody')).to_contain_text('递归')
        await shot(page,'retrieved_reasons')
        await page.evaluate("document.getElementById('v016Details').close()")
        preview=await act(page,'worldPreview025')
        constants=[b for b in preview['assembly']['blocks'] if b['id'].startswith('常驻世界书')]
        assert constants and '〔' in constants[0]['text']
        assert 'C_TIME=03:20' not in constants[0]['text'] and 'C_HP=10' not in constants[0]['text']
        assert any(b['id']=='当前状态（宏）' and '10' in b['text'] for b in preview['assembly']['blocks'])
    elif mode=='both':
        assert len(model.library)==1,'Combined mode should allocate remaining slots to one librarian call.'
        assert 'SYNTHETIC STATION' in text and 'LIBRARIAN_ONLY_0' in text,text[-5000:]
        assert len(assistant['retrievedEntries'])<=6
        assert any('manual-0' in e['id'] for e in assistant['retrievedEntries'])
        assert assistant['tavernTriggered']
    else:
        assert len(model.library)==1
        assert 'LIBRARIAN_ONLY_0' in text
        assert '[本轮世界书 · 背景资料]' not in text
        assert not assistant.get('tavernTriggered')
    assert not errors,errors
    await page.context.close()


async def companion_ui(server):
    page,errors=await init(server,WorldModel(),extra_bridge=BRIDGE)
    role_id=await act(page,'seedWorld025',json.loads(FIXTURE.read_text()),'companion')
    await open_card(page,role_id,companion=True)
    await expect(page.get_by_label('资料调取方式',exact=True)).to_have_count(0)
    await expect(page.get_by_label('在陪伴消息与提示词中启用宏',exact=True)).not_to_be_checked()
    await expect(page.get_by_label('在陪伴对话中启用正则',exact=True)).not_to_be_checked()
    await expect(page.get_by_text('世界书调取',exact=True)).to_have_count(0)
    await page.locator('.tavern-role').scroll_into_view_if_needed()
    await shot(page,'companion_defaults')
    assert not errors,errors
    await page.context.close()


async def main():
    checks=[]
    try:
        browser_v016.APP=APP
        async with BrowserSession(listen=False) as server:
            for mode in ('tavern','both','librarian'):
                await one_mode(server,mode)
                checks.append('Actual app '+mode+' retrieval mode, HTTP body and persisted selected-entry record')
            await companion_ui(server)
            checks.append('Companion DOM: no retrieval-mode dropdown and both new engines off by default')
        finish_report('browser_v025_worldbook',checks)
    except Exception as error:
        finish_report('browser_v025_worldbook',checks,repr(error))
        raise


if __name__=='__main__':asyncio.run(main())
