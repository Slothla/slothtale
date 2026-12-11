"""Real Chromium acceptance for v0.25 Quick Replies and command UI.

Lina-only synthetic fixtures. Model HTTP responses are routed offline. We open
the actual photo dialog but never submit an image-generation request.
"""
import asyncio
import json
from pathlib import Path

from playwright.async_api import expect
from browser_common import (
    APP, REPORTS, BrowserSession, finish_report, import_lina, send, start_role_chat,
)
import browser_v016
from browser_v016 import SyntheticModel, act, init

FIXTURE=Path(__file__).resolve().parents[1]/'测试卡/v025_synthetic/Lina_QuickReply_Set.json'
ROLE_BUTTONS=[
    {'id':'lina-fill','label':'角色·填入','title':'发送时才增加计数','content':'Lina fill {{incvar::qrCount}}','behavior':'fill'},
    {'id':'lina-insert','label':'角色·插入','title':'插到光标处','content':'{{incvar::qrCount}}','behavior':'insert'},
    {'id':'lina-send','label':'角色·发送','title':'直接发送合成消息','content':'Lina direct {{incvar::qrCount}}','behavior':'send'},
]
GLOBAL_BUTTONS=[
    {'id':'global-fill','label':'全局·提示','title':'全局合成按钮','content':'Global synthetic note.','behavior':'fill'},
    {'id':'global-send','label':'全局·招呼','title':'全局合成招呼','content':'Hello, {{char}}.','behavior':'send'},
]
BRIDGE=r"""
const qrToastLog025=[];
new MutationObserver(()=>{const text=$('toast')?.textContent;if(text)qrToastLog025.push(text);}).observe($('toast'),{childList:true,subtree:true,characterData:true});
Object.assign(v016,{
 qrRefresh025:()=>renderAll(),
 qrState025:()=>({variables:clone(currentChat?.tavernVariables||{}),global:clone(state.settings.tavernGlobalVariables||{}),messages:clone(currentChat?.messages||[])}),
 qrPhotoTarget025:()=>clone(photoTarget),
 qrToasts025:()=>clone(qrToastLog025),
});
"""


async def shot(page,name,target=None):
    if target is not None:
        await expect(target).to_be_visible()
        await target.scroll_into_view_if_needed()
    await expect(page.locator('#toast')).to_be_hidden(timeout=7000)
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS/f'v025_quick_{name}_Lina.png'),animations='disabled')


async def seed(page):
    await import_lina(page,start=False)
    role=await act(page,'role')
    await act(page,'setRole',{
        'quickReplies':ROLE_BUTTONS,
        'tracker':{**role.get('tracker',{}),'enabled':False},
        'tavern':{'worldMode':'librarian'},
        'referenceSettings':{'mode':'keyword','budget':1200,'timeout':8},
    })
    await act(page,'settings',{'quickReplies':GLOBAL_BUTTONS,'quickRepliesCollapsed':False})
    await act(page,'go','character/'+role['id'])
    await start_role_chat(page,language='zh')
    await expect(page.locator('#tavernQuickBarV025')).to_be_visible()
    await expect(page.locator('#tavernQuickBarV025 .tavern-quick-strip button')).to_have_count(5)
    return role['id']


async def await_sent(page,before):
    await page.wait_for_function(
        "n=>v016.chat().messages.length>=n+2 && !v016.busy() && !document.getElementById('send').disabled && !document.getElementById('streamRow')",
        arg=before,timeout=30000,
    )
    assert not await page.locator('#errorDialog[open]').count(),await page.locator('#errorDialog').text_content()


async def desktop(server,checks):
    model=SyntheticModel()
    page,errors=await init(server,model,extra_bridge=BRIDGE)
    image_requests=[]
    async def block_image_service(route):
        image_requests.append(route.request.url)
        await route.abort()
    await page.route('**/openrouter.ai/**',block_image_service)
    await page.route('**/wavespeed.ai/**',block_image_service)
    role_id=await seed(page)
    strip=page.locator('#tavernQuickBarV025 .tavern-quick-strip')
    assert await strip.locator('button').all_text_contents()==['角色·填入','角色·插入','角色·发送','全局·提示','全局·招呼']

    # Fill text stays editable and its macro side effect waits until real Send.
    await strip.get_by_role('button',name='角色·填入',exact=True).click()
    await expect(page.locator('#messageBox')).to_have_value('Lina fill {{incvar::qrCount}}')
    assert not (await act(page,'qrState025'))['variables']
    assert not [p for kind,p in model.packets if kind=='chat']
    before=len((await act(page,'chat'))['messages'])
    await page.locator('#send').click()
    await await_sent(page,before)
    state=await act(page,'qrState025')
    assert state['variables']['qrCount']==1
    assert next(m for m in reversed(state['messages']) if m['role']=='user')['content']=='Lina fill 1'
    assert (await act(page,'chat'))['title']=='Lina fill 1'

    # Real textarea selection and the real QR click handler exercise insertion.
    await page.locator('#messageBox').fill('Before [] after')
    await page.locator('#messageBox').evaluate('(el)=>{el.focus();el.setSelectionRange(8,8)}')
    await strip.get_by_role('button',name='角色·插入',exact=True).click()
    await expect(page.locator('#messageBox')).to_have_value('Before [{{incvar::qrCount}}] after')
    assert (await act(page,'qrState025'))['variables']['qrCount']==1
    before=len((await act(page,'chat'))['messages'])
    await page.locator('#send').click()
    await await_sent(page,before)
    assert next(m for m in reversed((await act(page,'chat'))['messages']) if m['role']=='user')['content']=='Before [2] after'

    before=len((await act(page,'chat'))['messages'])
    await strip.get_by_role('button',name='角色·发送',exact=True).click()
    await await_sent(page,before)
    state=await act(page,'qrState025')
    assert state['variables']['qrCount']==3
    assert next(m for m in reversed(state['messages']) if m['role']=='user')['content']=='Lina direct 3'
    assert len([p for kind,p in model.packets if kind=='chat'])==3
    await shot(page,'desktop_three_behaviors',strip)
    checks.append('Real desktop QR fill/insert/send, deferred writes and role-before-global order')
    print('PASS '+checks[-1],flush=True)

    # Autocomplete is created and operated through input events, not bridge calls.
    await page.locator('#messageBox').fill('/')
    completion=page.locator('#tavernCommandMenuV025')
    await expect(completion).to_be_visible()
    await expect(completion.locator('button')).to_have_count(11)
    await shot(page,'desktop_autocomplete',completion)
    await completion.get_by_role('button',name='/send · 发送文字',exact=True).click()
    await expect(page.locator('#messageBox')).to_have_value('/send ')
    await expect(completion).to_be_hidden()
    await send(page,'/roll 2d1+1 | /send Lina command result {{pipe}}')
    assert next(m for m in reversed((await act(page,'chat'))['messages']) if m['role']=='user')['content']=='Lina command result 3'
    await send(page,'/lina_unknown This stays ordinary text.')
    await expect(page.locator('#tavernCommandNoticeV025')).to_be_visible()
    await expect(page.locator('#tavernCommandNoticeV025')).to_have_text('不是可用命令，已按文字发送')
    assert next(m for m in reversed((await act(page,'chat'))['messages']) if m['role']=='user')['content']=='/lina_unknown This stays ordinary text.'
    await shot(page,'desktop_unknown_command',page.locator('#tavernCommandNoticeV025'))
    checks.append('Slash autocomplete, real roll/send pipeline and unknown-command text/notice')
    print('PASS '+checks[-1],flush=True)

    # /photo opens the existing panel at the last reply; no generation is clicked.
    previous=await act(page,'chat')
    last_reply=next(m for m in reversed(previous['messages']) if m['role']=='assistant')
    request_count=len(model.packets)
    await page.locator('#messageBox').fill('/photo')
    await page.locator('#send').click()
    await expect(page.locator('#photoDialog[open]')).to_be_visible()
    await expect(page.locator('#tavernCommandMenuV025')).to_be_hidden()
    await expect(page.locator('#tavernCommandNoticeV025')).to_be_hidden()
    assert (await act(page,'qrPhotoTarget025'))['messageId']==last_reply['id']
    await shot(page,'desktop_photo_dialog',page.locator('#photoDialog'))
    assert len(model.packets)==request_count and not image_requests
    await page.get_by_role('button',name='关闭拍照面板',exact=True).click()
    checks.append('Actual /photo dialog targets latest reply without image request')
    print('PASS '+checks[-1],flush=True)

    # Import the real synthetic ST export using the actual file chooser and save.
    await act(page,'go','character/'+role_id)
    if await page.locator('#wsPage .ws-role-header .ws-role-more').count() or await page.locator('#wsPage .ws-tabs').get_by_role('button',name='酒馆兼容',exact=True).count():
        await act(page,'go','character/'+role_id+'/compat')
    else:
        await page.get_by_role('button',name='角色卡',exact=True).click()
    advanced=page.locator('.tavern-role')
    if not await advanced.evaluate('(e)=>e.open'):
        await advanced.locator('summary').first.click()
    editor=advanced.locator('.tavern-quick-editor')
    await expect(editor).to_be_visible()
    count_before=len((await act(page,'role')).get('quickReplies',[]))
    messages_before=len((await act(page,'chat'))['messages'])
    packets_before=len(model.packets)
    async with page.expect_file_chooser() as picker:
        await editor.get_by_role('button',name='导入快捷回复',exact=True).click()
    await (await picker.value).set_files(str(FIXTURE))
    report=page.locator('dialog[open]').filter(has=page.get_by_role('heading',name='快捷回复导入报告',exact=True))
    await expect(report).to_be_visible()
    await expect(report).to_contain_text('已加入 6 个按钮')
    await expect(report).to_contain_text('不可转换脚本：已禁用')
    await expect(report).to_contain_text('自动触发未启用')
    await shot(page,'desktop_import_report',report)
    await report.get_by_role('button',name='关闭',exact=True).click()
    await expect(editor.locator('.tavern-quick-row')).to_have_count(count_before+6)
    old_panel=await editor.element_handle()
    await editor.get_by_role('button',name='保存快捷回复',exact=True).click()
    await page.wait_for_function('(old)=>!old.isConnected',arg=old_panel)
    stored=(await act(page,'role'))['quickReplies']
    assert len(stored)==count_before+6
    imported=stored[-6:]
    assert len([row for row in imported if row['disabled']])==1
    assert len([row for row in imported if row['hidden']])==1
    auto=next(row for row in imported if row['label']=='自动执行不兼容')
    assert set(auto['ignoredAutoTriggers'])=={'executeOnStartup','executeOnUser','executeOnAi'}
    assert len((await act(page,'chat'))['messages'])==messages_before and len(model.packets)==packets_before
    advanced=page.locator('.tavern-role')
    if not await advanced.evaluate('(e)=>e.open'):
        await advanced.locator('summary').first.click()
    editor=advanced.locator('.tavern-quick-editor')
    await expect(editor.locator('.tavern-quick-row')).to_have_count(count_before+6)
    await expect(editor.get_by_text('不可转换脚本（禁用）',exact=True)).to_be_visible()
    await shot(page,'desktop_saved_editor',editor)
    checks.append('Real ST Quick Reply JSON file import, report, save, disabled/hidden states and no automatic execution')
    print('PASS '+checks[-1],flush=True)

    await act(page,'go','chat/'+previous['id'])
    await page.wait_for_function("id=>document.getElementById('app').dataset.wsPage==='chat' && v016.chat()?.id===id",arg=previous['id'])
    await expect(page.locator('#tavernQuickBarV025')).to_be_visible()
    await expect(page.locator('#tavernQuickBarV025 .tavern-quick-strip button')).to_have_count(10)
    await expect(page.locator('#tavernQuickBarV025').get_by_role('button',name='不可转换脚本',exact=True)).to_be_disabled()
    await expect(page.locator('#tavernQuickBarV025').get_by_role('button',name='隐藏按钮',exact=True)).to_have_count(0)
    # A subsequent actual user/AI exchange must not run imported executeOn hooks.
    await send(page,'Lina, a synthetic follow-up after importing buttons.')
    state=await act(page,'qrState025')
    assert all('This must never run automatically.' not in m['content'] for m in state['messages'])
    assert all('This must never run automatically.' not in text for text in await act(page,'qrToasts025'))
    assert not image_requests and not errors,(image_requests,errors)
    await page.context.close()


async def phone(server,checks):
    model=SyntheticModel()
    page,errors=await init(server,model,mobile=True,extra_bridge=BRIDGE)
    await seed(page)
    await send(page,'Lina, this is a synthetic phone check.')
    bar=page.locator('#tavernQuickBarV025')
    strip=bar.locator('.tavern-quick-strip')
    await expect(strip).to_be_visible()
    await expect(strip.locator('button')).to_have_count(5)
    assert await strip.evaluate('(e)=>e.scrollWidth>e.clientWidth')
    await shot(page,'phone390_expanded',bar)
    toggle=bar.get_by_role('button',name='收起快捷回复',exact=True)
    await toggle.click()
    await expect(strip).to_be_hidden()
    await expect(bar.get_by_role('button',name='展开快捷回复',exact=True)).to_be_visible()
    await shot(page,'phone390_collapsed',bar)
    assert await page.evaluate('innerWidth')==390
    assert not errors,errors
    checks.append('Real 390px mobile horizontal QR strip and collapsed lightning button screenshots')
    print('PASS '+checks[-1],flush=True)
    await page.context.close()


async def main():
    checks=[]
    try:
        browser_v016.APP=APP
        async with BrowserSession(listen=False) as server:
            await desktop(server,checks)
            await phone(server,checks)
        finish_report('browser_v025_quick_ui',checks)
    except Exception as error:
        finish_report('browser_v025_quick_ui',checks,repr(error))
        raise


if __name__=='__main__':asyncio.run(main())
