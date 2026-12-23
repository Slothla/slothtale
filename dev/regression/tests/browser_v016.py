from pathlib import Path as _VersionPath

import sys as _version_sys

_version_sys.path.insert(0,str(_VersionPath(__file__).resolve().parents[2]))

from test_version import at_least,version_of,history_count,CURRENT_VERSION

import asyncio

import json

from datetime import datetime, timezone

from playwright.async_api import expect

from browser_common import save_companion_fields, open_history_import, install_dialog_answers, APP, CARD, REPORTS, BrowserSession, configure, finish_report, import_lina, ready, send, fixture_import_with_cache_v029

from browser_mock import CORS, handle, usage

BRIDGE = """
window.v016={
 go:async path=>{const r=await wsGo(path);if(String(path).startsWith('settings'))for(const d of document.querySelectorAll('details.settings-group-v028'))d.open=true;return r;}, chat:()=>currentChat, role:()=>currentCharacter,busy:()=>operationBusy||loading,
 all:()=>db.listChats({includeDeleted:true}), from:id=>db.getChat(id),
 archive:id=>getCompanionArchive(id), job:()=>db.getMeta('importJob'),
 settings:async values=>{Object.assign(state.settings,values);await persistSettings()},
 markDay:async(id,date)=>editCompanionDay(id,date,'用户核实过的摘要。'),
 backup:()=>db.exportAll(), restore:data=>db.importBackup(data), dbVersion:()=>db.db.version,
 parser:raw=>parseChatGPTConversations(raw),
 timeline:raw=>normalizeTimeline(raw), group:(rows,zone)=>groupCompanionDays(rows,zone),
 put:async chat=>db.putChat(chat),
 setRole:async patch=>{currentCharacter={...currentCharacter,...patch};await db.putCharacter(currentCharacter,'appearance-save');await reloadCharacters()},
 appIdb:()=>db.db.name,
 remember:async()=>{profile().rememberKey=true;await db.setSecret(secretId(),keyFor());await persistSettings()}
};
"""

def daily_result(data, result):
    # Synthetic Lina responses. Cite an actual user message from this chunk.
    source=next((m for m in data.get('messages',[]) if m['role']=='user'),None)
    facts=[f for part in data.get('parts',[]) for f in part['facts']]
    if source:
        for tag,text in (result.get('points') or {None:result['summary']}).items():
            facts.append(dict(id=str(len(facts)+1),subject='user',kind='event',durable=False,
                              text=text,assertion='stated',change='new',**({'tag':tag} if tag else {}),
                              evidence=dict(id=source['id'],text=source['content'][:100])))
    ids=[f['id'] for f in facts]
    result['facts']=ids if 'parts' in data else facts
    for field in ('summary','personaSummary'):
        text=result.pop(field,'')
        result[field+'Units']=[dict(text=text,factIds=ids)] if text and ids else []
    for op in result.get('open',[]):
        op['factIds']=ids
    return result


class SyntheticModel:
    relationship_text='我们是 Lina 和灯塔伙伴。双方约定每天按真实时间检查日志。'

    def __init__(self):
        self.packets=[]
        self.hold_after=None
        self.hit_hold=asyncio.Event()
        self.release=asyncio.Event()

    async def route(self,route):
        if route.request.method=='OPTIONS':
            return await handle(route)
        packet=json.loads(route.request.post_data)
        messages=packet['messages']
        system=messages[0]['content']
        if not isinstance(system,str) or not system.startswith('MIZUKI-COMPANION-'):
            self.packets.append(('tracker' if 'external fictional state tracker' in system else 'chat',packet))
            return await handle(route)
        kind=system.split('\n')[0].removeprefix('MIZUKI-COMPANION-')
        data=json.loads(messages[1]['content'])
        self.packets.append((kind,data))
        if self.hold_after and kind=='L4' and data['date']==self.hold_after:
            self.hit_hold.set()
            await self.release.wait()
        if kind=='L4':
            quotes=[{'id':m['id'],'text':m['content']} for m in data['messages'][:5]]
            result={'summary':('Lina 与伙伴聊起当日灯塔工作和之前的约定。'+data['date']+'。')*8,
                    'quotes':quotes,'voice_samples':[{'id':m['id'],'text':m['content']} for m in data['messages'] if m['role']=='assistant'][:2],'tags':['灯塔','约定'],'points':{'灯塔':'核对灯塔日志。'},
                    'overwrite':{'2026-10-28':{'summary':'禁止写入的旧档改动'}},'date':'1999-01-01'}
        elif kind=='L4-MERGE':
            result={'summary':'合并同一天的全部记录。','tags':['灯塔'],'quotes':data['parts'][0]['quotes']}
        elif kind=='PROFILE':
            assert data['days'] and all(set(day)=={'date','summary','user'} for day in data['days'])
            result={'ops':[]}
            for day in data['days']:
                assert all(set(m)=={'id','text'} and isinstance(m['id'],int) and isinstance(m['text'],str) for m in day['user'])
                for message in day['user']:
                    if message['text']!='我睡前看纸质散文。周敏是我妈妈，住无锡。':
                        continue
                    source_id=message['id']
                    result={'ops':[
                        {'op':'add','scope':'lasting','factKind':'habit','sourceId':source_id,'topic':'self','text':'你睡前看纸质散文。','quote':'我睡前看纸质散文','dates':[day['date']]},
                        {'op':'add','scope':'lasting','factKind':'trait','sourceId':source_id,'topic':'people','text':'周敏是你妈妈，住无锡。','quote':'周敏是我妈妈，住无锡','dates':[day['date']]}]}
        elif kind=='L2':
            result={'summary':'Lina 与伙伴持续核对灯塔日志，并在月底确认新的日常约定。'}
            if 'summary 为 [{date,quote,text}]' in system:
                result['summary']=[{'date':day['date'],'quote':day['summary'][:30],'text':result['summary']} for day in data['days']]
        elif kind=='PERSONA':
            result={'name':'Lina','description':'Lina 在灯塔工作，与伙伴核对日志，说话直接。'}
        elif kind=='IMPORT_KIND':
            result={'kind':'companion'}
        elif kind=='LIBRARIAN':
            # 合成夹具不测检索质量：不选任何条目，让请求立刻返回，免得挂到超时。
            result={'ids':[],'keywords':[]}
        else:
            assert kind=='L0',kind
            result={'changed':True,'changeType':'agreement','text':self.relationship_text,
                    'dates':[r['date'] for r in data['recent'][-2:]],'references':[r['id'] for r in data['migrationReferences']]}
            if data['current']:
                result['quote']=next((q for r in reversed(data['recent'][-2:]) for q in r.get('statements',[])),None)
        if kind in ('L4','L4-MERGE'):
            result=daily_result(data,result)
        result={'model':packet['model'],'choices':[{'message':{'content':json.dumps(result,ensure_ascii=False)},'finish_reason':'stop'}],'usage':usage()}
        try:
            await route.fulfill(status=200,headers=CORS,json=result)
        except Exception:
            if not self.hold_after: raise

async def act(page,name,*args):
    operation=page.evaluate('([name,args])=>v016[name](...args)',[name,args])
    # These three shared fixtures call roleImport directly and are reused by
    # v025-v029 suites. Awaiting them before answering the v029 modal deadlocks.
    if name in {'cacheSeed025','seedWorld025','seedMvu026'}:
        return await fixture_import_with_cache_v029(page,operation)
    return await operation

async def init(server,model,mobile=False,initial='2026-11-02T03:20:00+01:00',extra_bridge='',timezone_id='Europe/Berlin'):
    context=await server.browser.new_context(viewport={'width':390 if mobile else 1366,'height':780 if mobile else 860},
        timezone_id=timezone_id,has_touch=mobile,is_mobile=mobile,accept_downloads=True)
    page=await context.new_page();page.set_default_timeout(20000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    html=APP.read_text().replace('\nstart();','\n'+BRIDGE+extra_bridge+'\nstart();')
    await page.route(server.origin+'/',lambda route:route.fulfill(body=html,content_type='text/html; charset=utf-8'))
    await page.route('**/api.deepseek.com/**',model.route)
    page.on('dialog',lambda dialog:asyncio.ensure_future(dialog.accept()))
    await install_dialog_answers(page)
    await page.clock.set_fixed_time(datetime.fromisoformat(initial))
    await page.goto(server.origin);await ready(page);await configure(page)
    await act(page,'settings',{'diceAutoAnalyze':False,'autoMemoryInterval':'0','backupPreset':'off'})
    return page,errors

async def shot(page,device,name,target=None):
    if target is not None:await target.evaluate('(element)=>element.scrollIntoView({block:"start"})')
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS/f'v016_{device}_{name}_Lina.png'))

async def create_companion(page,device):
    await import_lina(page,start=False)
    role=await act(page,'role');path='character/'+role['id']
    await page.get_by_role('button',name='角色卡',exact=True).click()
    switch=page.get_by_role('button',name='把这个角色整体改为 陪伴（它的所有对话一起改）',exact=True)
    legacy=page.get_by_role('button',name='改为长期陪伴',exact=True)
    action=switch.or_(legacy)
    split=(await action.inner_text())!='改为长期陪伴'
    await action.click()
    await expect(page.locator('#mzChoice[open]')).to_be_visible()
    if device:await shot(page,device,'mode')
    await page.locator('#mzChoice[open]').get_by_role('button',name='确认改为 陪伴' if split else '长期陪伴',exact=True).click()
    if split:
        await page.get_by_role('button',name='基础人设',exact=True).wait_for()
        await page.get_by_role('button',name='概览',exact=True).click()
    if at_least(await page.title(),'v0.23.0'):
        date_switch = page.get_by_role('switch', name='记录认识日期')
        await expect(date_switch.or_(page.locator('input[type=date]:visible'))).to_be_visible()
    else:
        await expect(page.get_by_role('button',name='保存陪伴设置')).to_be_visible()
    await expect(page.get_by_role('button',name='骰子与世界',exact=True)).to_have_count(0)
    await expect(page.get_by_text('启用卡片的 NPC')).to_have_count(0)
    await expect(page.get_by_text('当前模式：长期陪伴')).to_be_visible()
    await expect(page.get_by_role('button',name='追踪器',exact=True)).to_have_count(0)
    await expect(page.get_by_role('button',name='基础人设',exact=True)).to_be_visible()
    await page.get_by_role('button',name='概览',exact=True).click()
    await expect(page.get_by_role('button',name='开始新对话',exact=True)).to_be_visible()
    return path,role['id']

def upload(name,value):
    raw=value if isinstance(value,bytes) else json.dumps(value,ensure_ascii=False).encode()
    return {'name':name,'mimeType':'application/zip' if name.endswith('.zip') else 'application/json','buffer':raw}
