"""v0.22 B/C browser acceptance; offline Lina data and model responses only."""
from pathlib import Path as _VersionPath
import sys as _version_sys
_version_sys.path.insert(0,str(_VersionPath(__file__).resolve().parents[2]))
from test_version import at_least,version_of,history_count,CURRENT_VERSION
import asyncio
import json
from pathlib import Path
from playwright.async_api import expect
from browser_common import APP, REPORTS, BrowserSession, finish_report, import_lina, send
from browser_v016 import SyntheticModel, act, create_companion, init
from browser_mock import CORS, handle, usage

BRIDGE='''
Object.assign(v016,{
 busy:()=>operationBusy||pendingWrites>0,
 profile:()=>profile(),
 provider:async id=>{state.settings.provider=id;liveKeys.set(secretId(),'sk-offline-test-not-a-real-key');await persistSettings();},
 prompt:()=>promptMessages(currentChat,{showLore:false}),
 replaceChat:async patch=>{Object.assign(currentChat,patch);await persistChat(currentChat);renderAll();},
 switchVersion:(mid,vid)=>selectReplyVersion(mid,vid),
 fromMessage:id=>continueCompanionFrom(id),
 label:model=>rerollModelLabel(model),
 rawPut:chat=>db.putChat(chat),
 select:id=>selectChat(id,{resumeDice:false}),
 cachedWeb:async()=>{const user=latestTrackerUser(currentChat);user.webMode='manual';user.webHelper={fetchedAt:new Date().toISOString(),items:[{title:'Lina 灯塔开放时间',summary:'合成灯塔今天开放。',date:'2026-12-02',url:'https://example.com/lina'}],searched:true,model:webHelperModel(),timezone:'Europe/Berlin'};user.webHelperUsage=[{kind:'web-helper',model:webHelperModel(),provider:'openrouter',cost:.007,webLookup:true,webSearchCount:1}];await persistChat(currentChat);}
});
'''

class Model(SyntheticModel):
    def __init__(self):
        super().__init__();self.requests=[];self.fail='';self.refuse='';self.web_count=0
    async def route(self,route):
        if route.request.method=='OPTIONS':return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=json.loads(route.request.post_data);self.requests.append(packet)
        content=packet['messages'][0]['content']
        if isinstance(content,list):content=''.join(part.get('text','') for part in content)
        if content.startswith('MIZUKI-WEB-HELPER'):
            self.web_count+=1
            data={'items':[{'title':'Lina 灯塔开放时间','url':'https://example.com/lina','text':'合成灯塔今天开放。'}]}
            return await route.fulfill(status=200,headers=CORS,json={'model':packet['model'],'choices':[{'message':{'content':json.dumps(data,ensure_ascii=False)},'finish_reason':'stop'}],'usage':usage()})
        if content.startswith('MIZUKI-COMPANION-LIBRARIAN'):
            return await route.fulfill(status=200,headers=CORS,json={'model':packet['model'],'choices':[{'message':{'content':'{"ids":[],"keywords":[]}'},'finish_reason':'stop'}],'usage':usage()})
        if packet['model']==self.fail:
            return await route.fulfill(status=503,headers=CORS,json={'error':{'message':'Synthetic selected-model failure'}})
        if packet['model']==self.refuse and 'external fictional state tracker' not in content:
            return await route.fulfill(status=200,headers=CORS,json={'model':packet['model'],'choices':[{'message':{'content':'合成拒绝正文，不应保存为新版本。','refusal':'Synthetic refusal'},'finish_reason':'content_filter'}],'usage':usage()})
        if content.startswith('MIZUKI-COMPANION-') or 'external fictional state tracker' in content:
            return await super().route(route)
        self.packets.append(('chat',packet))
        return await route.fulfill(status=200,headers=CORS,json={'model':packet['model'],'choices':[{'message':{'content':'Lina 把合成灯塔日志放在桌上，点了点头。'},'finish_reason':'stop'}],'usage':{**usage(),'cost':0.123456}})

def last_chat(model):
    return next(packet for kind,packet in reversed(model.packets) if kind=='chat')

async def setup(server,companion=False,mobile=False):
    model=Model();page,errors=await init(server,model,mobile,initial='2026-12-02T18:00:00+01:00',extra_bridge=BRIDGE)
    await page.route('**/openrouter.ai/**',model.route)
    if companion:
        await create_companion(page,None)
        await page.get_by_role('button',name='开始新对话',exact=True).click()
        await page.wait_for_function('v016.chat()?.draft && !document.getElementById("send").disabled')
    else:await import_lina(page)
    await act(page,'settings',{'streaming':False})
    await send(page,'Lina，看看今天的灯塔日志。')
    return page,model,errors

async def reroll_once(page,model_id,note='用自然的语气说一遍。',custom=False):
    await page.locator('#reroll').click()
    await page.locator('#rerollInput').fill(note)
    await page.locator('#rerollModel').select_option('__custom' if custom else model_id)
    if custom:await page.locator('#rerollModelId').fill(model_id)
    await page.locator('#rerollApply').click()
    await page.wait_for_function('!document.getElementById("send").disabled')

async def check_models(server,mobile=False):
    page,model,errors=await setup(server,False,mobile)
    before=await act(page,'chat');default=await act(page,'profile')
    await page.locator('#reroll').click()
    values=await page.locator('#rerollModel option').evaluate_all('(rows)=>rows.map(row=>row.value)')
    assert values==['__current','deepseek-flash','deepseek-v4-pro','__custom'],values
    await page.locator('#rerollModel').select_option('deepseek-v4-pro')
    await expect(page.locator('#rerollCacheHint')).to_be_visible()
    await page.locator('#rerollInput').fill('保留 Lina 的语气。')
    device='mobile' if mobile else 'desktop'
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    await page.screenshot(path=str(REPORTS/f'v022_{device}_reroll_model_Lina.png'),animations='disabled')
    await page.locator('#rerollApply').click();await page.wait_for_function('!document.getElementById("send").disabled')
    after=await act(page,'chat');reply=after['messages'][-1]
    assert reply['model']=='deepseek-v4-pro' and len(reply['replyVersions'])==2,reply
    assert reply['replyVersions'][0]['content']==before['messages'][-1]['content']
    assert (await act(page,'profile'))==default
    assert last_chat(model)['model']=='deepseek-v4-pro'
    assert any('本次重写要求' in str(m['content']) and '保留 Lina 的语气' in str(m['content']) for m in last_chat(model)['messages'])
    record=next(item for item in reply['usageRequests'] if item['kind']=='chat')
    assert record['model']=='deepseek-v4-pro' and record['cost']==0.123456,record
    if at_least(await page.title(),'v0.23.0'):
        await expect(page.locator('.reply-versions').last.locator('summary')).to_contain_text('DeepSeek V4 Pro')
        await page.locator('.bubble-row:not(.user) .message-tools > summary').last.click()
        await expect(page.locator('.message-actions:popover-open .message-model-note')).to_have_text('由 DeepSeek V4 Pro 生成')
        await page.keyboard.press('Escape')
    else:
        await expect(page.locator('.reply-model').last).to_have_text('DeepSeek V4 Pro')
        assert await page.locator('.reply-model').last.get_attribute('title')=='deepseek-v4-pro'
    await page.locator('.reply-versions').last.locator('summary').click()
    await page.locator('.reply-versions').last.get_by_role('button',name='第 1 版',exact=False).click()
    await page.wait_for_function('id=>v016.chat().messages.at(-1)?.id===id',arg=before['messages'][-1]['id'])
    old=await act(page,'chat');assert old['messages'][-1]['id']==before['messages'][-1]['id']
    assert old['messages'][-2]['trackerRound']['assistantId']==old['messages'][-1]['id']
    await act(page,'switchVersion',old['messages'][-1]['id'],reply['id'])
    restored=await act(page,'chat');assert restored['messages'][-1]['model']=='deepseek-v4-pro'
    backup=await act(page,'backup');body=json.dumps(backup,ensure_ascii=False)
    assert 'replyVersions' in body and 'deepseek-v4-pro' in body
    await send(page,'Lina，下一轮照常。')
    assert last_chat(model)['model']==default['model']
    original=await act(page,'chat')
    switch=asyncio.create_task(act(page,'switchVersion',reply['id'],before['messages'][-1]['id']))
    await page.locator('#mzChoice[open]').get_by_role('button',name='创建分支并切换',exact=True).click()
    await switch
    branch=await act(page,'chat')
    assert branch['id']!=original['id'] and branch['forkedFrom']['chatId']==original['id']
    assert (await act(page,'from',original['id']))==original
    assert branch['messages'][-1]['id']==before['messages'][-1]['id']
    await act(page,'provider','openrouter')
    await page.locator('#reroll').click()
    values=await page.locator('#rerollModel option').evaluate_all('(rows)=>rows.map(row=>row.value)')
    assert 'anthropic/claude-opus-5.5' in values and 'deepseek-v4-pro' not in values
    await page.locator('#rerollModel').select_option('anthropic/claude-opus-5.5')
    await expect(page.locator('#rerollModelCapabilities')).to_contain_text('强制推理模型可能不能关闭')
    await page.locator('#rerollApply').click();await page.wait_for_function('!document.getElementById("send").disabled')
    packet=last_chat(model)
    assert packet['model']=='anthropic/claude-opus-5.5' and 'temperature' not in packet and packet['reasoning']=={'effort':'low'}
    assert packet['max_tokens']>4096
    if at_least(await page.title(),'v0.23.0'):
        await expect(page.locator('.reply-versions').last.locator('summary')).to_contain_text('Opus 5.5')
    else:
        await expect(page.locator('.reply-model').last).to_have_text('Opus 5.5')
    assert not errors,errors
    await page.context.close()

async def check_web_reuse(server):
    page,model,errors=await setup(server,True)
    await act(page,'provider','openrouter');await act(page,'settings',{'webSearchEnabled':True})
    await act(page,'cachedWeb')
    before=len(model.requests);default=await act(page,'profile')
    await reroll_once(page,'anthropic/claude-opus-5.5','联网资料用已有的就好。')
    requests=model.requests[before:]
    assert len(requests)==1 and requests[0]['model']=='anthropic/claude-opus-5.5'
    assert model.web_count==0
    reply=(await act(page,'chat'))['messages'][-1]
    assert reply['webHelperReused'] is True and reply['rerollNote']=='联网资料用已有的就好。'
    assert reply['webSources'][0]['url']=='https://example.com/lina'
    assert (await act(page,'profile'))==default
    assert not errors,errors
    await page.context.close()

async def check_refusal_actions(server):
    page,model,errors=await setup(server,mobile=True)
    await act(page,'settings',{'refusalRetry':'auto'})
    default=await act(page,'profile')
    for source in ('dialog','message'):
        model.refuse=default['model']
        start=len(model.requests)
        await page.fill('#messageBox','Lina，合成拒答测试 '+source)
        await page.click('#send')
        dialog=page.locator('#errorDialog[open]')
        await expect(dialog.get_by_role('button',name='重试',exact=True)).to_be_visible()
        choose=dialog.get_by_role('button',name='换模型重试',exact=True)
        await expect(choose).to_be_visible()
        await dialog.locator('summary').click()
        await expect(dialog.locator('pre')).to_contain_text('含蓄重试：已重试 1 次')
        assert len([r for r in model.requests[start:] if 'external fictional state tracker' not in str(r['messages'][0])])==2
        failed=(await act(page,'chat'))['messages'][-1]
        assert failed['role']=='user' and failed['undelivered']
        if source=='message':
            await dialog.locator('[data-close]').first.click()
            choose=page.locator('.undelivered-v030').get_by_role('button',name='换模型重试',exact=True)
            await expect(choose).to_be_visible()
        await expect(page.locator('#toast')).to_be_hidden()
        await page.screenshot(path=str(REPORTS/f'refusal_{source}_Lina.png'),animations='disabled')
        await choose.click()
        await expect(page.locator('#rerollInput')).to_be_hidden()
        await page.locator('#rerollModel').select_option('deepseek-v4-pro')
        model.refuse=''
        await page.locator('#rerollApply').click()
        await page.wait_for_function('v016.chat().messages.at(-1).role==="assistant" && !document.getElementById("send").disabled')
        assert last_chat(model)['model']=='deepseek-v4-pro'
        messages=(await act(page,'chat'))['messages']
        assert messages[-2]['id']==failed['id'] and not messages[-2].get('undelivered')
        assert await act(page,'profile')==default
    await send(page,'Lina，下一轮照常。')
    assert last_chat(model)['model']==default['model']
    assert not errors,errors
    await page.context.close()

async def check_failures(server):
    page,model,errors=await setup(server,True)
    baseline=await act(page,'chat');default=(await act(page,'profile'))['model'];model.fail='lina-synthetic-unavailable'
    count=len(model.requests)
    await reroll_once(page,model.fail,'保留这段重写要求。',True)
    await expect(page.locator('#rerollDialog')).to_be_visible()
    await expect(page.locator('#rerollInput')).to_have_value('保留这段重写要求。')
    await expect(page.locator('#rerollModelId')).to_have_value(model.fail)
    await expect(page.locator('#rerollFailure')).to_be_visible()
    await expect(page.locator('#errorDialog')).not_to_be_visible()
    requests=model.requests[count:]
    # Companion chats retry one transient 5xx before any response byte (V19-07).
    assert len(requests)==2 and all(r['model']==model.fail for r in requests),requests
    restored=await act(page,'chat');assert restored['messages']==baseline['messages']
    assert (await act(page,'profile'))['model']==default
    await page.locator('#rerollModelId').fill('')
    await page.locator('#rerollApply').click();await expect(page.locator('#rerollDialog')).to_be_visible()
    assert len(model.requests)==count+2
    model.refuse='lina-synthetic-refusal';await page.locator('#rerollModelId').fill(model.refuse)
    await page.locator('#rerollApply').click();await page.wait_for_function('!document.getElementById("send").disabled')
    await expect(page.locator('#rerollDialog')).to_be_visible()
    assert model.requests[-1]['model']==model.refuse and len(model.requests)==count+3
    assert (await act(page,'chat'))['messages']==baseline['messages']
    await page.locator('#rerollModel').select_option('deepseek-v4-pro');await page.locator('#rerollApply').click()
    await page.wait_for_function('!document.getElementById("send").disabled')
    assert (await act(page,'chat'))['messages'][-1]['model']=='deepseek-v4-pro'
    assert not errors,errors
    await page.context.close()

async def check_continuation(server):
    page,model,errors=await setup(server,True)
    source=await act(page,'chat')
    source['title']='Lina 的灯塔日志';source['titleSet']=True;source['companion']['kind']='mixed'
    source['companion']['tail']=[{'role':'user','content':'更早的只读参考。','createdAt':'2026-12-01T10:00:00Z'}]
    source['messages']=[{'id':f'lina-{i}','role':'user' if i%2==0 else 'assistant','content':f'Lina 合成原话 {i}','createdAt':f'2026-12-02T12:{i:02}:00Z'} for i in range(12)]
    await act(page,'replaceChat',source)
    await act(page,'setRole',{'companionSettings':{'tailRounds':2}})
    original=await act(page,'from',source['id']);archive=await act(page,'archive',source['characterId'])
    tools=page.locator('[data-message-id="lina-7"] .message-tools')
    await tools.locator(':scope > summary').click();await tools.get_by_role('button',name='从这里接着聊',exact=True).click()
    await page.wait_for_function('id=>v016.chat().id!==id && v016.chat().title.startsWith("从〈") && !v016.busy()',arg=source['id'])
    next_chat=await act(page,'chat')
    assert next_chat['messages']==[] and next_chat['characterId']==source['characterId'], {'id':next_chat['id'],'characterId':next_chat['characterId'],'expectedCharacter':source['characterId'],'messages':[(m['role'],m.get('kind'),m['content'][:80]) for m in next_chat['messages']]}
    assert [m['content'] for m in next_chat['companion']['tail']]==[f'Lina 合成原话 {i}' for i in range(4,8)]
    assert next_chat['companion']['kind']=='mixed' and next_chat['title']=='从〈Lina 的灯塔日志〉接着聊'
    assert next_chat.get('forkedFrom') is None and next_chat['titleSet'] is True
    assert (await act(page,'from',source['id']))==original
    assert (await act(page,'archive',source['characterId']))==archive
    await send(page,'Lina，从这句接着聊。')
    packet=last_chat(model)
    text=json.dumps(packet,ensure_ascii=False)
    assert 'Lina 合成原话 7' in text and 'Lina 合成原话 8' not in text
    assert (await act(page,'chat'))['title']==next_chat['title']
    await act(page,'select',source['id']);await act(page,'setRole',{'mode':'rp'});await act(page,'fromMessage','lina-0')
    first=await act(page,'chat');assert first['companion']['tail'][-1]['content']=='Lina 合成原话 0'
    assert all(m['content'] not in [f'Lina 合成原话 {i}' for i in range(1,12)] for m in first['companion']['tail'])
    assert not errors,errors
    await page.context.close()

async def main():
    tests=[]
    try:
        async with BrowserSession(listen=False) as server:
            await check_refusal_actions(server);tests.append('Two refusals, dialog and message one-shot retries at 390px, default restored')
            await check_models(server,False);tests.append('B RP override, provider presets, capabilities, usage, versions, backup, next-turn default; desktop screenshot')
            await check_models(server,True);tests.append('B model reroll UI at 390px, version controls and labels; mobile screenshot')
            await check_failures(server);tests.append('B companion model reroll failure/refusal never falls back, retains fields and restores original; retry succeeds')
            await check_web_reuse(server);tests.append('B selected model keeps 30-minute web-helper reuse and reroll note; no extra auxiliary request')
            await check_continuation(server);tests.append('C exact bounded read-only tail, source/archive unchanged, inherited tag/title, user-message entry')
        finish_report('browser_v022_reroll',tests)
    except Exception as error:
        finish_report('browser_v022_reroll',tests,str(error));raise

if __name__=='__main__':asyncio.run(main())
