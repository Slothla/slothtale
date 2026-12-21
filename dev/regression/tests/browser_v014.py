"""Exercise continuation and per-request usage using real Chromium and Lina."""

from pathlib import Path as _VersionPath

import sys as _version_sys

_version_sys.path.insert(0,str(_VersionPath(__file__).resolve().parents[2]))

from test_version import at_least,version_of,history_count,CURRENT_VERSION

import asyncio

import json

from pathlib import Path

from playwright.async_api import expect

from browser_common import open_more

from browser_common import install_dialog_answers, APP, REPORTS, BrowserSession, active_chat, close_dialogs, configure, finish_report, import_lina, open_settings, ready, send, confirm_reroll, open_reroll_panel

from browser_mock import CORS, state_reply

PLACEHOLDER='（玩家没有发言）'

FIXED='（玩家这一轮没有发言。请让场景自然地往下发展一小步：角色可以继续当前的动作、说话、观察或推进事件，但不要替玩家说话、行动或做决定，也不要跳过大段时间。）'

REPLY='莉娜压紧窗扣，望向海面。灯塔外，风把浪花卷过栏杆。\n\n<!-- 去向：灯室 -->\n<hidden>风力：东南</hidden>\n<span style="display:none">信号：白光</span>'

TABLE=json.loads((Path(__file__).parent.parent/'测试卡/Lina_cases/lina-world-v3.json').read_text())

BRIDGE="""
window.v014={
 settings:settings=>Object.assign(state.settings,settings),
 active:()=>currentChat,
 transcriptMenu:()=>{
  const chat=currentChat;
  currentChat={...chat,sourceTranscript:true};
  try{
   const actions=messageNode({id:'readonly',role:'user',content:'Lina 合成记录'}).querySelector('.message-actions');
   return [...actions.children].map(el=>el.textContent);
  }finally{currentChat=chat;}
 },
 prompt:()=>promptMessages(currentChat,{showLore:false}),
 replay:()=>Dice.replay(worldTable(),currentChat.messages),
 migration:input=>normalizeSettings(input).hiddenFieldMode,
 usageStats:messages=>{const {groups,count}=cacheGroups(messages);return [count,usageRollup(groups.get('chat').get('all'))]},
 syntheticUsage:async()=>{
  const message=currentChat.messages.at(-1);message.usageRequests.push({prompt_tokens:100,completion_tokens:6,prompt_cache_hit_tokens:5});
  await persistChat(currentChat);renderAll();
 },
 summary:()=>runUI(()=>summarizeMemory(currentChat,true)),
 world:async table=>{
  const next=clone(currentCharacter);next.cardV2.data.extensions.mizuki_world=table;
  currentCharacter=next;const i=characters.findIndex(c=>c.id===next.id);if(i>=0)characters[i]=next;
  await db.putCharacter(next);worldInitial(currentChat,table);delete currentChat.pending;
  await diceRecalculate(currentChat,currentCharacter);renderAll();
 },
 openrouter:()=>{
  state.settings.worldProvider='openrouter';
  state.settings.worldModel='xiaomi/mimo-v2.6-pro';
  liveKeys.set(secretId(state.settings.profiles.openrouter),'sk-offline-router-fixture');
 }
};
"""

class Model:
    def __init__(self):
        self.trace=[]
        self.finish='stop'

    async def route(self,route):
        if route.request.method=='OPTIONS':
            return await route.fulfill(status=204,headers=CORS,body='')
        packet=json.loads(route.request.post_data)
        system=packet['messages'][0]['content']
        if 'external fictional state tracker' in system:
            tracker=json.loads(packet['messages'][-1]['content'])
            kind='tracker-'+tracker['side']
            answer=json.dumps(state_reply(tracker))
        elif system.startswith('MIZUKI-DICE-v2'):
            kind='world'
            items=json.loads(packet['messages'][2]['content'])
            answer=json.dumps({'items':[{'id':i['id'],'text':'远处传来渡轮汽笛。'} for i in items],'stateDelta':{}})
        elif 'continuity archivist' in system:
            kind='summary'
            answer='灯塔连续守夜，莉娜扣紧了窗户。'
        else:
            kind='chat';answer=REPLY
        self.trace.append((kind,packet,route.request.url))
        hits={'chat':90,'tracker-user':25,'tracker-character':60,'world':20,'summary':10}[kind]
        cost={'chat':.01,'tracker-user':.02,'tracker-character':.03,'world':.04,'summary':.05}[kind]
        usage={'prompt_tokens':100,'completion_tokens':12,'prompt_tokens_details':{'cached_tokens':hits},'cost':cost}
        payload={'model':packet['model'],'provider':'合成上游','choices':[{'index':0,'message':{'content':answer},'finish_reason':self.finish if kind=='chat' else 'stop'}],'usage':usage}
        await route.fulfill(status=200,headers=CORS,json=payload)

async def hook(page,name,*args):
    return await page.evaluate('([name,args])=>window.v014[name](...args)',[name,args])

async def initialize(server,mobile):
    context=await server.browser.new_context(viewport={'width':390 if mobile else 1366,'height':780 if mobile else 860},has_touch=mobile,is_mobile=mobile,accept_downloads=True)
    page=await context.new_page();page.set_default_timeout(10000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda dialog:asyncio.ensure_future(dialog.accept()))
    await install_dialog_answers(page)
    html=APP.read_text().replace('\nstart();','\n'+BRIDGE+'\nstart();')
    await page.route(server.origin+'/',lambda route:route.fulfill(body=html,content_type='text/html; charset=utf-8'))
    model=Model()
    await page.route('**/api.deepseek.com/**',model.route)
    await page.route('**/openrouter.ai/**',model.route)
    await page.goto(server.origin);await ready(page);await configure(page)
    await hook(page,'settings',{'diceAutoAnalyze':False,'streaming':False,'autoMemoryInterval':'0'})
    await import_lina(page)
    return page,model,errors

def chat_packets(model):
    return [packet for kind,packet,_ in model.trace if kind=='chat']

def prefix(packet):
    messages=packet['messages']
    last=max(i for i,m in enumerate(messages) if m['role']=='user')
    return messages[:last+1]

async def auto_send(page,enter=False):
    prior=await hook(page,'active')
    if enter:await page.locator('#messageBox').press('Enter')
    else:await page.locator('#send').click()
    await page.wait_for_function("n=>v014.active().messages.length===n+2 && !document.getElementById('send').disabled",arg=len(prior['messages']))
    assert not await page.locator('#errorDialog[open]').count()
    latest=await active_chat(page)
    a,b=latest['messages'][-2:]
    assert a['auto'] is True and a['content']==PLACEHOLDER and a['role']=='user'
    assert b['role']=='assistant' and b['id']!=prior['messages'][-1]['id']
    assert not await page.locator(f'[data-message-id="{a["id"]}"]').count()
    assert not await page.locator('#chatContent').get_by_text(PLACEHOLDER,exact=True).count()
    return latest

async def change_setting(page,selector,value):
    await open_settings(page)
    await page.locator('details.advanced').evaluate_all('(items)=>items.forEach(el=>el.open=true)')
    if selector=='#emptyInput':await page.click('#basicMenu [value=habits]')
    if selector=='#mobileRoleBubbles':await page.click('#basicMenu [value=appearance]')
    control=page.locator(selector)
    if isinstance(value,bool):await control.set_checked(value)
    else:await control.select_option(value)
    await expect(control).to_be_enabled()
    await close_dialogs(page)

def latest_row(page):
    return page.locator('#chatContent .bubble-row:not(.user)').last

async def check_message_menu(page,deletions):
    row=latest_row(page)
    await row.locator('.message-tools > summary').click()
    actions=row.locator('.message-actions')
    more=actions.locator('.menu-more-v024')
    branch=actions.get_by_role('button',name='从这里分支',exact=True)
    await expect(branch).to_be_visible()
    assert await branch.evaluate("b=>b.parentElement.matches('.message-actions') && b.previousElementSibling.textContent==='编辑原文'")
    await expect(actions.locator('.danger')).to_have_count(len(deletions))
    if deletions:
        await expect(more.locator('.danger').first).to_be_hidden()
        await open_more(actions)
        await expect(more.locator(':scope > .danger')).to_have_text(deletions)
        assert await more.evaluate("m=>!m.querySelector('.danger ~ :not(.danger)')")
        await expect(more.locator('.danger').last).to_be_visible()
    elif await more.count():
        assert await more.evaluate("m=>m.children.length>1")
    await page.keyboard.press('Escape')
    await expect(actions).to_be_hidden()

async def menu(page,row=None):
    row=latest_row(page) if row is None else row
    await row.locator('.message-tools > summary').click()
    await open_more(row)
    return row.locator('.message-tools')

async def shot(page,device,name):
    await page.evaluate("document.getElementById('toast').hidden=true")
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    await page.screenshot(path=str(REPORTS / f'v014_{device}_{name}_Lina.png'))

async def options(page):
    await page.locator('#wsOptionsOpen').click()
    await open_more(page.locator('#wsChatOptions'))
    return page.locator('#wsChatOptions')

async def settle_world(page):
    await page.wait_for_function("v014.active()?.pending?.status==='ready'&&!v014.active()?.pending?.entityWork?.length")

async def main():
    checks=[]
    try:
        async with BrowserSession() as server:
            page,model,errors=await initialize(server,False)
            assert await hook(page,'transcriptMenu')==['复制原文']
            await check_message_menu(page,[])
            await expect(page.locator('#send')).to_have_text('继续 ▸')
            assert await page.locator('#send').get_attribute('title')=='玩家不发言，让剧情继续'
            await page.locator('#messageBox').fill('检查灯塔 KEY=warehouse')
            await expect(page.locator('#send')).to_have_text('发送')
            await send(page,'检查灯塔 KEY=warehouse')
            await check_message_menu(page,['删除这条及之后'])
            first=await active_chat(page);start=len(model.trace)
            await page.locator('#messageBox').fill('  \t ')
            second=await auto_send(page)
            await check_message_menu(page,['删除这一轮','删除这条及之后'])
            checks.append('开场、普通回复、自动续写与只读记录的消息菜单分层和顺序')
            assert [kind for kind,_,_ in model.trace[start:]]==['chat','tracker-character']
            assert second['tracker']['values']['clock']==first['tracker']['values']['clock']
            assert second['tracker']['values']['probe']==first['tracker']['values']['probe']=='warehouse'
            assert second['tracker']['values']['pings']==first['tracker']['values']['pings']+1
            assert await page.locator('[data-message-id="'+second['messages'][-1]['id']+'"]').count()==1
            await send(page,'我们接着守灯')
            a,b,c=map(prefix,chat_packets(model)[:3])
            assert a==b[:len(a)] and b==c[:len(b)]
            assert b[-1]=={'role':'user','content':FIXED} and c[len(b)-1]==b[-1]
            sample=chat_packets(model)[1]
            (REPORTS/'v014-continuation-request.json').write_text(json.dumps({
                'endpoint':model.trace[start][2],
                'headers':{'Authorization':'Bearer sk-********','Content-Type':'application/json'},
                'C_auto_message_index_zero_based':len(b)-1,
                'body':sample,
            },ensure_ascii=False,indent=2)+'\n')
            checks.append('空白点击续写、新回复、隐藏占位、角色侧结算与 A/B/C 字节追加')
            await change_setting(page,'#emptyInput','ignore')
            start=len(model.trace);await page.locator('#messageBox').press('Enter');await expect(page.locator('#send')).to_be_enabled()
            await page.locator('#send').click();await expect(page.locator('#send')).to_be_enabled()
            assert len(model.trace)==start
            await change_setting(page,'#emptyInput','continue')
            for i in range(4):await auto_send(page,enter=i%2==0)
            await expect(page.locator('#autoSendStreak')).to_have_text('已经连续让剧情继续 4 次了')
            checks.append('停用时点击和回车均不请求，连续三次提示出现并允许第四次')
            mode=await hook(page,'prompt')
            assert await hook(page,'migration',{'showHiddenFields':True})=='direct'
            assert await hook(page,'migration',{'showHiddenFields':False})=='menu'
            await expect(latest_row(page).locator('.content .hidden-details')).to_have_count(0)
            tools=await menu(page)
            await expect(tools.get_by_text('这条是让剧情继续生成的')).to_be_visible()
            await expect(tools.get_by_role('button',name='查看隐藏字段（3）')).to_be_visible()
            await tools.get_by_role('button',name='查看隐藏字段（3）').click()
            fields=page.locator('#hiddenFieldsDialog section > pre.hidden-field')
            assert await fields.all_text_contents()==['去向：灯室','风力：东南','信号：白光']  # v0.14.1: content without wrapper
            raws=page.locator('#hiddenFieldsDialog section details pre.hidden-field')
            assert await raws.all_text_contents()==['<!-- 去向：灯室 -->','<hidden>风力：东南</hidden>','<span style="display:none">信号：白光</span>']
            await page.locator('[data-close=hiddenFieldsDialog]').click()
            await change_setting(page,'#hiddenFieldMode','fold')
            await expect(latest_row(page).locator('.content .hidden-details')).to_have_count(1)
            await expect(latest_row(page).locator('.content .hidden-details > summary')).to_have_text('隐藏字段（3）')
            assert mode==await hook(page,'prompt')
            await change_setting(page,'#hiddenFieldMode','direct')
            await expect(latest_row(page).locator('.content section > pre.hidden-field')).to_have_count(3)
            assert mode==await hook(page,'prompt')
            await change_setting(page,'#hiddenFieldMode','menu')
            assert mode==await hook(page,'prompt')
            checks.append('三个隐藏字段按序可复制，三种显示模式与旧设置迁移，请求相同')
            # Preserve subsequent messages when deleting just this historical auto turn.
            previous=await active_chat(page)
            olduser,oldreply=previous['messages'][-4:-2]
            historical=page.locator(f'[data-message-id="{oldreply["id"]}"]')
            await (await menu(page,historical)).get_by_role('button',name='删除这一轮',exact=True).click()
            await page.wait_for_function("id=>!v014.active().messages.some(m=>m.id===id)&&!document.getElementById('send').disabled",arg=oldreply['id'])
            assert [m['id'] for m in (await active_chat(page))['messages']]==[m['id'] for m in previous['messages'] if m['id'] not in {olduser['id'],oldreply['id']}]
            before=await active_chat(page)
            await (await menu(page)).get_by_role('button',name='改成我的发言').click()
            await page.locator('#autoTurnText').fill('我检查窗扣')
            await page.locator('#autoTurnForm button').click()
            await page.wait_for_function("v014.active().messages.at(-2).content==='我检查窗扣'&&!document.getElementById('send').disabled")
            after=await active_chat(page)
            assert after['messages'][-2]['id']==before['messages'][-2]['id'] and 'auto' not in after['messages'][-2]
            assert after['messages'][-1]['id']!=before['messages'][-1]['id']
            await auto_send(page)
            before=await active_chat(page)
            await (await menu(page)).get_by_role('button',name='删除这条及之后').click()
            await page.wait_for_function("n=>v014.active().messages.length===n&&!document.getElementById('send').disabled",arg=len(before['messages'])-2)
            assert [m['id'] for m in (await active_chat(page))['messages']]==[m['id'] for m in before['messages'][:-2]]
            checks.append('删除历史续写只移除该轮，常规删除也移除成对占位，改成玩家发言后重写')
            model.finish='length';cut=await auto_send(page);model.finish='stop'
            await latest_row(page).get_by_role('button',name='继续生成',exact=True).click()
            await page.wait_for_function("!v014.active().messages.at(-1).partial&&!document.getElementById('send').disabled")
            assert (await active_chat(page))['messages'][-1]['id']==cut['messages'][-1]['id']
            await page.context.close()

            for mobile in [False,True]:
                device='mobile' if mobile else 'desktop'
                page,model,device_errors=await initialize(server,mobile)
                await page.locator('#messageBox').fill('检查设备')
                await expect(page.locator('#send')).to_have_text('发送')
                await send(page,'检查设备')
                await expect(page.locator('#send')).to_have_text('继续 ▸')
                if mobile:
                    button=page.locator('#send')
                    await button.dispatch_event('pointerdown',{'pointerType':'touch'})
                    await expect(page.locator('#toast')).to_have_text('玩家不发言，让剧情继续')
                    await button.dispatch_event('pointerup',{'pointerType':'touch'})
                await shot(page,device,'continue_button')
                table=TABLE.copy()
                table['items']=[dict(TABLE['items'][1],chance=100,cooldown=0)]
                table['entities']=[]
                table['clocks']=[dict(TABLE['clocks'][0],segments=12,init=0,advance=[{'by':'turns','n':1,'step':1}],onFull={})]
                await hook(page,'openrouter')
                await hook(page,'world',table);await settle_world(page)
                await auto_send(page,enter=mobile);await settle_world(page)
                turn=await active_chat(page)
                assert turn['messages'][-2]['dice'][0]['text']=='远处传来渡轮汽笛。'
                assert turn['messages'][-1]['clocks'][0]['after']==turn['messages'][-3]['clocks'][0]['after']+1
                assert '远处传来渡轮汽笛。' in json.dumps(chat_packets(model)[-1],ensure_ascii=False)
                await confirm_reroll(page)
                await page.wait_for_function("id=>v014.active().messages.at(-1).id!==id&&!document.getElementById('send').disabled",arg=turn['messages'][-1]['id'])
                turn=await active_chat(page)
                assert turn['messages'][-2]['auto'] and turn['messages'][-2]['dice']
                await open_reroll_panel(page)
                await page.locator('#rerollInput').fill('多写一点风声')
                await page.locator('#rerollApply').click()
                await page.wait_for_function("v014.active().messages.at(-1).rerollNote==='多写一点风声'&&!document.getElementById('send').disabled")
                opts=await options(page)
                if await opts.locator('#chatWorldOpen').is_visible():await opts.locator('#chatWorldOpen').click()
                await page.locator('#worldRedraw').click()
                await page.wait_for_function("!v014.active().messages.at(-1).rerollNote&&!document.getElementById('send').disabled")
                assert (await active_chat(page))['messages'][-2]['auto']
                await settle_world(page)
                await hook(page,'summary');await hook(page,'syntheticUsage')
                summary=next(packet for kind,packet,_ in reversed(model.trace) if kind=='summary')
                assert '玩家没有发言，场景继续' in summary['messages'][-1]['content']
                row=latest_row(page)
                if mobile:
                    assert await row.locator('.bubble').evaluate("e=>getComputedStyle(e).borderTopLeftRadius")!='0px'
                    await change_setting(page,'#mobileRoleBubbles',False)
                    assert await row.locator('.bubble').evaluate("e=>getComputedStyle(e).borderTopLeftRadius")=='0px'
                    await change_setting(page,'#mobileRoleBubbles',True)
                await shot(page,device,'chat')
                tools=await menu(page)
                await tools.get_by_role('button',name='查看隐藏字段（3）').scroll_into_view_if_needed()
                await shot(page,device,'message_menu')
                await tools.get_by_role('button',name='查看隐藏字段（3）').click()
                await shot(page,device,'hidden_fields')
                await page.locator('[data-close=hiddenFieldsDialog]').click()
                await tools.locator(':scope > summary').click()
                usage=row.locator('.usage-details')
                menu_usage=at_least(await page.title(),'v0.20.0')
                if menu_usage and await usage.evaluate("e=>!e.closest('.message-tools').open"):
                    await tools.locator(':scope > summary').click()
                if not menu_usage:
                    await expect(usage.locator('summary')).to_contain_text('90%')
                await usage.locator('summary').click()
                if menu_usage and at_least(await page.title(),'v0.30.2'):
                    await expect(usage.locator('summary')).to_contain_text('用量 · ')
                    await expect(usage.locator('summary')).to_contain_text('90%')
                elif menu_usage:
                    await expect(usage.locator('p').first).to_contain_text('90%')
                for kind,expected in {'chat':'90%','tracker-character':'60%','world':'20%','summary':'10%','unknown':'5%'}.items():
                    await expect(usage.locator(f'[data-kind="{kind}"]')).to_contain_text(expected)
                await expect(usage.locator('[data-kind="world"]')).to_contain_text('OpenRouter · xiaomi/mimo-v2.6-pro · 上游 合成上游')
                await expect(usage.locator('[data-kind="summary"]')).to_contain_text('US$0.050000')
                await usage.locator('summary').evaluate("el=>el.scrollIntoView({block:'start'})")
                await shot(page,device,'request_usage')
                if menu_usage and await tools.evaluate('e=>e.open'):
                    if at_least(await page.title(),'v0.23.0'):
                        await page.keyboard.press('Escape')
                    else:
                        await tools.locator(':scope > summary').click()
                opts=await options(page);await opts.locator('#cacheBreakdownOpen').click()
                cache=page.locator('#cacheBreakdownDialog')
                for kind,expected in {'chat':'90%','tracker-user':'25%','tracker-character':'60%','world':'20%','summary':'10%','unknown':'5%'}.items():
                    await expect(cache.locator(f'[data-kind="{kind}"]')).to_contain_text(expected)
                await expect(cache.locator('[data-provider="openrouter"]')).to_contain_text('OpenRouter · 20%')
                stats_chat=await active_chat(page)
                world_cost=sum(r['cost'] for m in stats_chat['messages'] if m.get('kind')!='greeting'
                    for r in m.get('usageRequests',[]) if r.get('kind')=='world' and 'cost' in r)
                await expect(cache.locator('[data-kind="world"] p').first).to_contain_text(f'US${world_cost:.6f}')
                assert await hook(page,'usageStats',[{'role':'assistant','usageRequests':[{'kind':'chat','provider':'openrouter','model':'test','prompt_tokens':100,'prompt_cache_hit_tokens':i}]} for i in range(51)])==[50,'26% · 50/50 轮有完整数据']
                await shot(page,device,'cache_panel')
                await page.locator('[data-close=cacheBreakdownDialog]').click()
                async with page.expect_download() as download:await opts.locator('#exportOne').click()
                data=json.loads(Path(await (await download.value).path()).read_text())
                exported=data['chats'][0]['messages']
                assert exported[-2]['auto'] is True
                for record in [r for m in exported for r in m.get('usageRequests',[]) if 'kind' in r]:
                    assert all(record.get(k) for k in ['kind','provider','model'])
                world=next(record for record in exported[-1]['usageRequests'] if record.get('kind')=='world')
                assert world['upstreamProvider']=='合成上游'
                await opts.locator('#mzDownloadPanel').get_by_role('button',name='关闭').click()
                async with page.expect_download() as download:await opts.locator('#exportJsonl').click()
                lines=[json.loads(line) for line in Path(await (await download.value).path()).read_text().splitlines()]
                assert lines[-2]=={'role':'user','content':PLACEHOLDER,'auto':True,'created_at':lines[-2]['created_at']}
                await opts.locator('#mzDownloadPanel').get_by_role('button',name='关闭').click()
                await page.locator('[data-close=wsChatOptions]').click()
                await (await menu(page)).get_by_role('button',name='删除这一轮',exact=True).click()
                await page.wait_for_function("!v014.active().messages.at(-2)?.auto&&!document.getElementById('send').disabled")
                remaining=await active_chat(page)
                assert remaining['world']['state']==await hook(page,'replay')
                assert not device_errors,device_errors
                await page.context.close()
            assert not errors,errors
            checks+=['同 ID 的截断继续生成、续写重写／带要求／重掷、待用骰子和进度钟、删除重放',
                     '五类不同命中率、提供商分组、已知费用、上游、50 轮、旧数据、JSON/JSONL',
                     '两种视口的按钮、气泡选项、占位不可见和六类截图']
        finish_report('browser_v014',checks)
    except BaseException as error:
        finish_report('browser_v014',checks,repr(error));raise

if __name__=='__main__':asyncio.run(main())
