"""V3-compatible Lina card, readable HTML panels, diagnostics and the hub."""
import asyncio
import json

from playwright.async_api import expect
from browser_common import BrowserSession, REPORTS, finish_report, open_settings, send, start_role_chat, choose_rp
from browser_v016 import act, init
from browser_v025_cache import BRIDGE, CacheModel
from browser_v026_host import card as basic_card
from browser_v026_mvu import BRIDGE as MVU_BRIDGE
from browser_v026_plugins import PluginHandler
from browser_v026_support import V026BrowserSession, init_v026

PAIRS='*Lina 把灯转向码头。*\n\n**“今晚早点回来。”**\n\n*她记下潮汐。*'
MVU_BODY=PAIRS+'\n<UpdateVariable>_.set(\'Lina.当前所想\', [["旧"],"依据"], [["新"],"修改"]);</UpdateVariable>'
REGEX='[\\s\\S]*?'
TAG='<UpdateVariable>'+REGEX+'</UpdateVariable>'
PANEL='<details open><summary>角色状态</summary><p>灯塔面板</p></details>'


def world_card():
    source=basic_card()
    source.update({'spec':'chara_card_v3','spec_version':'3.0'})
    data=source['data']
    data['name']='Lina V3 合成灯塔'
    data['first_mes']=PAIRS+'\n\n### 角色状态\n```\n<status-only>初始</status-only>\n```'
    data['extensions']={'regex_scripts':[
        {'id':'mvu','scriptName':'替换变量块','findRegex':'/'+TAG+'/g','replaceString':PANEL,'placement':[2],'markdownOnly':True},
        {'id':'panel','scriptName':'开场面板','findRegex':'/<status-only>[^<]+<\\/status-only>/g','replaceString':PANEL,'placement':[2],'markdownOnly':True}
    ]}
    data['character_book']={'name':'Lina V3 合成世界书','entries':[
        {'id':0,'name':'[InitVar]','content':json.dumps({'Lina':{'当前所想':[['旧'],'依据']}},ensure_ascii=False),'enabled':False,'keys':[],'use_regex':True,'constant':True},
        {'id':1,'name':'常驻灯塔','content':'V3-CONSTANT 灯塔朝北。','enabled':True,'keys':[],'constant':True,'use_regex':True,'insertion_order':100},
        {'id':2,'name':'太长的条目','content':'预算测试灯塔。'*100,'enabled':True,'keys':[],'constant':True,'use_regex':True},
        {'id':3,'name':'模板条目','content':'<% if (true) { %>EJS-DO-NOT-SEND<% } %>','enabled':True,'keys':[],'constant':True,'use_regex':True}
    ]}
    return source


EXTRA = BRIDGE+MVU_BRIDGE+r'''
Object.assign(v016,{
 budget027:async()=>{const c=await db.getCharacter(currentCharacter.id);c.tavern={...c.tavern,worldBudgetChars:120};await db.putCharacter(c);await reloadCharacters();currentCharacter=c;},
 fixtureReply027:async text=>{
  const record={id:uid(),role:'assistant',content:text,createdAt:iso(),usage:{prompt_tokens:1500,prompt_cache_hit_tokens:1200,prompt_cache_miss_tokens:300,completion_tokens:223}};
  await tavernArchiveMessageV025(currentChat,record);
  currentChat.messages.push(record);await persistChat(currentChat);renderAll();return record.id;
 }
});
'''


async def shot(page,name):
    assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    await page.screenshot(path=str(REPORTS/f'v027_{name}_Lina.png'),animations='disabled')


async def content_checks(server,checks):
    model=CacheModel()
    page,errors=await init(server,model,True,extra_bridge=EXTRA)
    id_=await act(page,'seedMvu026',world_card())
    await act(page,'budget027')
    await act(page,'go','character/'+id_+'/compat')
    await expect(page.get_by_label('世界书预算（字）')).to_have_value('120')
    await start_role_from_compat(page,id_)
    greeting=page.locator('.bubble-row:not(.user) .content').first
    await expect(greeting.get_by_text('角色状态',exact=True)).to_have_count(1)
    await expect(greeting).not_to_contain_text('```')
    await shot(page,'greeting')
    await send(page,'Lina，说说灯塔方向。')
    wire=model.requests[-1]['messages']
    text=json.dumps(wire,ensure_ascii=False)
    assert 'V3-CONSTANT' in text and 'EJS-DO-NOT-SEND' not in text and '预算测试灯塔。' not in text
    proof=await act(page,'mvuPreview026')
    assert any(block['layer']=='C' and 'V3-CONSTANT' in str(block['text']) for block in proof['assembly']['blocks'])
    assert any(row['title']=='太长的条目' and row['chars']>120 for row in proof['assembly']['world']['budgetDropped'])
    current=(await act(page,'chat'))['id']
    await act(page,'go','character/'+id_+'/assembly')
    await page.get_by_text('世界书未发送条目',exact=True).click()
    await expect(page.locator('#wsPage').get_by_text('太长的条目 · 714 字 · 超过预算',exact=True)).to_be_visible()
    await shot(page,'world_budget')
    await act(page,'go','chat/'+current)
    checks.append('V3 常驻正则条目进入 C，预算淘汰与 EJS 跳过进入组装明细')
    shape=lambda node:node.evaluate("e=>[...e.querySelectorAll('em,strong,.pgap')].map(n=>n.tagName+'.'+n.className)")
    before=await act(page,'fixtureReply027',MVU_BODY)
    a=page.locator(f'[data-message-id="{before}"] .content')
    await expect(a).to_contain_text('灯塔面板')
    assert (await act(page,'mvuVars026'))['stat_data']['Lina']['当前所想']==[['新'],'依据']
    await expect(a).not_to_contain_text('变量更新')
    await shot(page,'reply_with_mvu')
    after=await act(page,'fixtureReply027',PAIRS)
    row=page.locator(f'.bubble-row[data-message-id="{after}"]')
    b=row.locator('.content')
    assert await shape(a)==await shape(b) and len(await shape(a))>=4
    await expect(b).not_to_contain_text('没有变量更新')
    await shot(page,'reply_without_mvu')
    await row.locator('.message-tools > summary').click()
    menu=page.locator('.message-actions:popover-open')
    more=menu.locator('.menu-more-v024 > summary')
    await more.click()
    await expect(menu.get_by_text('这一轮没有变量更新')).to_be_visible()
    await expect(menu.get_by_role('button',name='重写这一轮')).to_be_visible()
    await menu.locator('.usage-details > summary').click()
    await expect(menu.locator('.message-usage')).to_contain_text('80%')
    assert await menu.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
    await shot(page,'message_usage')
    assert not errors,errors
    await page.context.close()
    checks.append('三种正文保留分段与 Markdown 配色，使用量显示缓存命中，漏写诊断在菜单')


async def start_role_from_compat(page,id_):
    await act(page,'go','character/'+id_)
    await start_role_chat(page)


async def compatibility(checks):
    async with V026BrowserSession(enhanced=False,handler=PluginHandler) as server:
        page,errors=await init_v026(server,CacheModel(),extra_bridge=EXTRA+r'''
Object.assign(v016,{pluginIDs027:()=>scriptPluginsV026.map(p=>p.id),compatPermit027:()=>scriptPermissionsV026()});
''')
        await open_settings(page)
        await page.locator('#tavernHubV027 > summary').click()
        await expect(page.locator('#tavernHubV027').get_by_role('button',name='一键安装兼容插件')).to_be_visible()
        await shot(page,'compat_settings')
        plain=basic_card()
        plain['data'].update(name='Lina 普通合成卡',first_mes='你好。')
        await act(page,'cacheSeed025',plain)
        tab=page.locator('#wsPage .ws-tabs').get_by_role('button',name='酒馆兼容',exact=True)
        await expect(tab).to_have_count(0)
        await act(page,'setRole',{'mode':'companion'})
        await act(page,'go','characters')
        await page.locator('#wsPage .ws-tabs').get_by_role('button',name='陪伴',exact=True).click()
        await page.locator('.ws-role-card').filter(has_text='Lina 普通合成卡').locator('.ws-card-main').click()
        await expect(tab).to_have_count(0)
        await act(page,'go','create')
        await page.evaluate("""()=>{const m=document.createElement('meta');m.name='mizuki-site';m.content='1';document.head.append(m);}""")
        source=world_card()
        source['data']['extensions']['TavernHelper_scripts']=[{'name':'Lina 合成角色脚本','content':'window.syntheticCharacterScript=true;'}]
        await page.get_by_role('button',name='导入酒馆角色卡',exact=False).click()
        await page.set_input_files('#characterFile',{'name':'Lina V3.json','mimeType':'application/json','buffer':json.dumps(source).encode()})
        await page.wait_for_function("document.getElementById('mzChoice')?.open || document.getElementById('v016Details')?.open")
        if await page.locator('#mzChoice[open]').count():
            await choose_rp(page)
        report=page.locator('#v016Details[open]')
        await expect(report).to_contain_text('下一步')
        await report.get_by_role('button',name='一键准备好这张卡').click()
        dialog=page.locator('#mzChoice[open]')
        await expect(dialog).to_contain_text('允许运行这张卡的脚本吗')
        await dialog.get_by_role('button',name='允许运行',exact=True).click()
        await page.wait_for_function('!v016.busy()')
        assert await act(page,'pluginIDs027')==['jquery','lodash','mizuki-tavern-helper']
        role=await act(page,'role')
        assert role['scriptPluginsV026']==['jquery','lodash','mizuki-tavern-helper']
        permissions=await act(page,'compatPermit027')
        assert permissions['run'] and not any(permissions[key] for key in ('generate','editHistory','injectPrompt','network'))
        await expect(tab).to_be_visible()
        assert not errors,errors
        await page.context.close()
    checks.append('设置入口、普通和陪伴隐藏标签、V3 一键装三插件并独立确认脚本运行')


async def main():
    checks=[]
    try:
        async with BrowserSession(listen=False) as server:
            await content_checks(server,checks)
        await compatibility(checks)
        finish_report('browser_v027_card',checks)
    except Exception as error:
        finish_report('browser_v027_card',checks,repr(error))
        raise


if __name__=='__main__':
    asyncio.run(main())
