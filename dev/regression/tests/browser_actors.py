"""v0.13 UI acceptance using the actual single-file page and synthetic Lina data.

Model traffic is mocked. Journal fixtures test rendering and serialization only;
the independent actors-runtime suite tests the model/settlement lifecycle.
"""

import asyncio

import csv

import io

import json

from copy import deepcopy

from pathlib import Path

from browser_common import install_dialog_answers, APP, REPORTS, BrowserSession, configure, finish_report, import_lina, open_chat_world, ready, send

from browser_reactive import Model

TABLE=json.loads((Path(__file__).parent.parent/'测试卡/Lina_cases/lina-world-v3.json').read_text())

BRIDGE="""
window.actorsUI={
 chat:()=>currentChat,card:()=>currentCharacter,go:path=>runUI(()=>wsGo(path)),
 fixtureChat:()=>createChat(),
 settings:()=>Object.assign(state.settings,{diceAutoAnalyze:false,autoMemoryInterval:'0'}),
 seed:async table=>{
  const next=clone(currentCharacter);next.cardV2.data.extensions.mizuki_world=table;
  currentCharacter=next;const i=characters.findIndex(c=>c.id===next.id);if(i>=0)characters[i]=next;
  await db.putCharacter(next);worldInitial(currentChat,table);delete currentChat.pending;
  await persistChat(currentChat);renderAll();
 },
 journal:async()=>{
  const chat=currentChat,table=worldTable(),greeting=chat.messages[0],at=iso();
  greeting.entities=[{id:'harbormaster',status:'刚从码头回来，手里拿着湿透的货单。',location:'港口',source:'tick',at}];
  greeting.clocks=[{id:'storm_clock',before:5,after:0,full:true,contributions:[{index:0,by:'turns',step:1}],actions:table.clocks[0].onFull,disabled:false,stopped:false,at}];
  const user={id:uid(),role:'user',content:'Lina，我们先检查灯塔的窗户，再核对补给船的货单。',createdAt:at,
   dice:[{id:'clock:storm_clock',clockId:'storm_clock',name:'风暴逼近',kind:'clock',value:'满格',full:true,output:'inject',status:'ready',text:'风暴正式登陆，海浪越过了防波堤。',conflict:'world',writes:{weather:'暴风雨'},at}]};
  const reply={id:uid(),role:'assistant',content:'Lina 收起望远镜，把窗扣逐一压紧。她指了指桌上摊开的货单：“先把这一箱灯油搬进来，剩下的我来核对。”',createdAt:at,
   entities:[{id:'harbormaster',status:'正在和 Lina 核对补给清单。',location:'灯塔',source:'story',forced:true,present:true,at}],
   clocks:[{id:'storm_clock',before:0,after:3,full:false,contributions:[{index:2,by:'story',step:2},{index:1,by:'dice',step:1}],disabled:false,stopped:false,at}],
   trackerSnapshot:clone(greeting.trackerSnapshot)};
  chat.messages=[greeting,user,reply];delete chat.pending;worldReplay(chat);await persistChat(chat);renderAll();
 }
};
"""

async def act(page,name,*args):
    return await page.evaluate('([name,args])=>actorsUI[name](...args)',[name,args])

async def initialize(server,mobile):
    context=await server.browser.new_context(viewport={'width':390 if mobile else 1366,'height':780 if mobile else 860},has_touch=mobile,is_mobile=mobile,accept_downloads=True)
    page=await context.new_page();page.set_default_timeout(12000)
    errors=[];page.on('pageerror',lambda error:errors.append(str(error)))
    page.on('dialog',lambda dialog:asyncio.ensure_future(dialog.accept()))
    await install_dialog_answers(page)
    html=APP.read_text().replace('\nstart();','\n'+BRIDGE+'\nstart();')
    await page.route(server.origin+'/',lambda route:route.fulfill(body=html,content_type='text/html; charset=utf-8'))
    model=Model();await page.route('**/api.deepseek.com/**',model.route)
    await page.goto(server.origin);await ready(page);await configure(page);await act(page,'settings');await import_lina(page)
    await send(page,'Lina，先聊一句再打开世界与骰子。')
    await act(page,'seed',deepcopy(TABLE));return page,errors

async def screenshot(page,name,target=None):
    if await page.locator('#toast').is_visible():await page.locator('#toast').click()
    if target is not None:await target.evaluate('(el)=>el.scrollIntoView({block:"start"})')
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth'),name+' has horizontal page overflow'
    await page.screenshot(path=str(REPORTS/name))

async def raw_table(page):
    await page.get_by_role('button',name='原始 JSON',exact=True).click()
    raw=page.get_by_label('世界表 JSON',exact=True)
    return raw,json.loads(await raw.input_value())

async def editor_checks(page,device):
    role=await act(page,'card');base='character/'+role['id']
    for tab in ['', '/card','/tools','/history','/transfer']:
        await act(page,'go',base+tab)
        assert await page.locator('#wsNavItems [data-path="characters"]').get_attribute('aria-current')=='page'
        assert await page.locator('#wsNavItems [data-path="settings"]').get_attribute('aria-current') is None
    await act(page,'go','settings')
    assert await page.locator('#wsNavItems [data-path="settings"]').get_attribute('aria-current')=='page'
    assert await page.locator('#wsNavItems [data-path="characters"]').get_attribute('aria-current') is None
    await act(page,'go',base+'/tools')
    await page.locator('#entitiesEditor').wait_for()
    if device=='desktop':
        # A prior layout squeezed the rule selector until its selected text
        # disappeared; keep a real readable control width, not just DOM presence.
        control=page.locator('[data-editor-key="clock:storm_clock:rules"]').get_by_label('推进类型',exact=True).first
        assert (await control.bounding_box())['width']>=110
        remove=page.locator('#entitiesEditor').get_by_role('button',name='删除NPC',exact=True).first
        assert (await remove.bounding_box())['height']<60
    weighted=page.get_by_role('table',name='加权选项',exact=True)
    await weighted.get_by_label('选项值',exact=True).first.fill('细雨')
    await weighted.get_by_label('选项权重',exact=True).first.fill('50')
    await weighted.get_by_role('button',name='删除选项',exact=True).last.click()
    await page.get_by_role('button',name='添加一行 · 选项',exact=True).click()
    weighted=page.get_by_role('table',name='加权选项',exact=True)
    await weighted.get_by_label('选项值',exact=True).last.fill('雪')
    await page.get_by_role('button',name='添加一行 · NPC',exact=True).click()
    await page.locator('#entitiesEditor').get_by_label('NPC 名称',exact=True).last.fill('临时港口助手')
    await page.locator('#entitiesEditor').get_by_role('button',name='删除NPC',exact=True).last.click()
    assert await page.locator('#entitiesEditor').get_by_label('NPC 名称',exact=True).count()==1
    await page.locator('#entitiesEditor').get_by_label('初始状态',exact=True).first.fill('正在港务室核对新货单')
    rules=page.locator('[data-editor-key="clock:storm_clock:rules"]')
    await rules.get_by_role('button',name='添加一行 · 规则',exact=True).click()
    rules=page.locator('[data-editor-key="clock:storm_clock:rules"]')
    await rules.get_by_label('轮数间隔',exact=True).last.fill('3')
    await rules.get_by_label('推进格数',exact=True).last.fill('-1')
    classic=page.locator('details[data-editor-key="item:classic"]')
    await classic.locator(':scope > summary').click()
    await classic.get_by_label('事件原型',exact=True).first.fill('成群海鸥掠过灯塔。')
    await classic.get_by_role('button',name='添加一行 · 事件',exact=True).click()
    classic=page.locator('details[data-editor-key="item:classic"]')
    await classic.get_by_label('事件原型',exact=True).last.fill('远处响起渡轮汽笛。')
    raw,value=await raw_table(page)
    assert value['version']==3
    assert value['items'][0]['options']==[{'value':'细雨','weight':50},{'value':'阴','weight':35},{'value':'雪','weight':1}]
    assert value['entities'][0]['init']['status']=='正在港务室核对新货单'
    assert value['clocks'][0]['advance'][-1]=={'by':'turns','n':3,'step':-1}
    assert value['items'][3]['table']['events'][-1]['prompt']=='远处响起渡轮汽笛。'
    value['entities'][0]['about']='嘴硬心软的港务长，正在筹备下一趟补给船。'
    value['clocks'][0]['segments']=8
    value['items'][0]['options'][1]['weight']=37
    await raw.fill(json.dumps(value,ensure_ascii=False,indent=2))
    await page.get_by_role('button',name='可视化编辑',exact=True).click()
    assert await page.locator('#entitiesEditor').get_by_label('NPC 简介',exact=True).input_value()==value['entities'][0]['about']
    assert await page.locator('#clocksEditor').get_by_label('总格数',exact=True).first.input_value()=='8'
    assert await page.get_by_role('table',name='加权选项',exact=True).get_by_label('选项权重',exact=True).nth(1).input_value()=='37'
    # Keep the delivered screenshot fixture's six-segment storm after verifying
    # the raw JSON edit was faithfully reflected in the visual control.
    await page.locator('#clocksEditor').get_by_label('总格数',exact=True).first.fill('6')
    value['clocks'][0]['segments']=6
    await page.get_by_role('button',name='保存 NPC 与进度钟',exact=True).click()
    await page.locator('#toast').get_by_text('世界表已保存。',exact=True).wait_for()
    saved=(await act(page,'card'))['cardV2']['data']['extensions']['mizuki_world']
    assert saved==value
    await screenshot(page,f'v013_{device}_actors_Lina.png',page.locator('#entitiesEditor > h3'))
    await screenshot(page,f'v013_{device}_clocks_Lina.png',page.locator('#clocksEditor > h3'))
    return base

async def display_checks(page,device,base):
    chat=await act(page,'chat');await act(page,'go','chat/'+chat['id'])
    await open_chat_world(page)
    overview=page.locator('#npcOverview')
    assert not await overview.evaluate('(el)=>el.open')
    await overview.locator(':scope > summary').click()
    assert '幕后信息，可能剧透' in await overview.locator(':scope > summary').inner_text()
    if await page.locator('#chatWorldDialog[open]').count():await overview.get_by_text('幕后 · 可能剧透',exact=True).click()
    assert '走私船' in await overview.inner_text()
    await screenshot(page,f'v013_{device}_overview_Lina.png',overview)
    await overview.get_by_role('button',name='拉上台前 · 港务长 Oren',exact=True).click()
    await page.locator('[data-close="chatWorldDialog"]').click()
    assert '港务长 Oren' in await page.locator('#actorPresentHud').inner_text()
    await act(page,'journal')
    assert '港务长 Oren' in await page.locator('#actorPresentHud').inner_text()
    assert '3/6' in await page.locator('[data-clock-id="storm_clock"]').inner_text()
    await screenshot(page,f'v013_{device}_hud_Lina.png',page.locator('#worldHud'))
    full=page.locator('.world-event').filter(has_text='⏰ 风暴逼近：满格').first
    assert await full.count()==1
    await full.locator(':scope > summary').click()
    await screenshot(page,f'v013_{device}_fullcard_Lina.png',full)
    await open_chat_world(page)
    await page.get_by_role('button',name='导出 CSV',exact=True).wait_for()
    assert await page.locator('[data-record-kind="entity"]').count()>=1
    assert await page.locator('[data-record-kind="clock"]').count()>=1
    async with page.expect_download() as download:await page.get_by_role('button',name='导出 CSV',exact=True).click()
    delivered=await download.value
    rows=list(csv.DictReader(io.StringIO((await delivered.path()).read_text(encoding='utf-8-sig'))))
    assert {'entity','clock','dice'}<=set(row['记录类别'] for row in rows)
    assert any(row['来源']=='tick' and row['随机项']=='港务长 Oren' for row in rows)
    assert any(row['来源']=='story' and row['随机项']=='港务长 Oren' for row in rows)
    assert any(row['满格动作'] and row['记录类别']=='clock' for row in rows)
    assert not any('sk-offline-test-not-a-real-key' in str(row) for row in rows)

async def main():
    passed=[]
    try:
        async with BrowserSession(listen=False) as server:
            for mobile,device in [(False,'desktop'),(True,'mobile')]:
                page,errors=await initialize(server,mobile)
                base=await editor_checks(page,device)
                passed.append(device+'：角色所有标签导航高亮、加权/事件/NPC/进度钟表格增删改、JSON 双向同步与保存')
                await display_checks(page,device,base)
                passed.append(device+'：默认折叠的剧透一览、手动拉上台前、HUD 格子、满格卡片及完整分类 CSV')
                assert not errors,errors
                assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
                await page.context.close()
            passed.append('1366×860 与 390×780 各五张实际 UI 截图；Lina 合成存档、模拟模型，无真实 API')
        finish_report('browser_actors',passed)
    except BaseException as error:
        finish_report('browser_actors',passed,repr(error));raise

if __name__=='__main__':asyncio.run(main())
