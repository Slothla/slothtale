"""D/E real Chromium acceptance. Synthetic Lina only, no external model calls."""
import asyncio, json, os, re
from pathlib import Path
from playwright.async_api import expect
from browser_common import BrowserSession, APP, REPORTS, ready, configure, import_lina, send, finish_report
from browser_mock import handle

BRIDGE='''
window.v022DE={
 role:()=>currentCharacter,chat:()=>currentChat,go:wsGo,
 messages:()=>JSON.stringify(promptMessages(currentChat)),
 rename:()=>renameChat(currentChat.id),clear:clearMemory,
 confirm:(text,options)=>siteConfirm(text,undefined,undefined,options),input:(text,value)=>sitePrompt(text,value),
 snapshot:()=>db.getChat(currentChat.id),
 seedSummary:async()=>{currentChat.memory.summary='Lina 的合成摘要';await persistChat()},
 noOD:()=>{const c=clone(currentCharacter);delete c.od;return odGreetingDisplay('[05 Greeting | Lina | T1]\\n正文',c)},
 dirty:()=>wsDirty
};
'''

async def start(server,mobile=True):
    context=await server.browser.new_context(viewport={'width':390 if mobile else 1366,'height':844 if mobile else 900},is_mobile=mobile,has_touch=mobile)
    page=await context.new_page();page.set_default_timeout(12000)
    errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:(_ for _ in ()).throw(AssertionError('Unexpected native dialog: '+d.message)))
    html=APP.read_text().replace('\nstart();','\n'+BRIDGE+'\nstart();')
    await page.route(server.origin+'/',lambda route:route.fulfill(body=html,content_type='text/html; charset=utf-8'))
    await page.route('**/api.deepseek.com/**',handle);await page.route('**/openrouter.ai/**',handle)
    await page.goto(server.origin);await ready(page);await configure(page);await import_lina(page)
    return page,errors

async def begin(page,expression):
    await page.evaluate('''expression=>{window.v022Result={pending:true};Promise.resolve(eval(expression)).then(value=>window.v022Result={value},error=>window.v022Result={error:error.message});}''',expression)
    await page.locator('#mzChoice[open]').wait_for()

async def result(page):
    await page.wait_for_function('window.v022Result && !window.v022Result.pending')
    data=await page.evaluate('window.v022Result');assert 'error' not in data,data
    return data.get('value')

async def main():
    checks=[]
    try:
        assert not re.search(r'\b(?:confirm|prompt|alert)\s*\(',APP.read_text())
        checks.append('E: final HTML contains zero native confirm/prompt/alert calls')
        async with BrowserSession(listen=False) as server:
            page,errors=await start(server)
            raw=await page.evaluate('v022DE.chat().messages[0].content')
            assert raw.startswith('[05 Greeting')
            assert '[05 Greeting' not in await page.locator('#chatContent .content').first.inner_text()
            await send(page,'Lina，核对开场白原文。')
            before=await page.evaluate('v022DE.messages()');chat=await page.evaluate('v022DE.chat()');role=await page.evaluate('v022DE.role()')
            assert '[05 Greeting' in before
            await page.evaluate('id=>v022DE.go("character/"+id+"/card")',role['id'])
            toggle=page.get_by_label('显示时隐藏 OD 标题行',exact=True)
            await expect(toggle).to_be_checked();await toggle.uncheck()
            await page.get_by_role('button',name='保存角色卡',exact=True).click()
            await page.wait_for_function('v022DE.role().hideOdGreetingTitle===false && !v022DE.dirty()')
            await page.evaluate('id=>v022DE.go("chat/"+id)',chat['id'])
            assert '[05 Greeting' in await page.locator('#chatContent .content').first.inner_text()
            assert await page.evaluate('v022DE.messages()')==before
            assert await page.evaluate('v022DE.chat().messages[0].content')==raw
            await page.evaluate('id=>v022DE.go("character/"+id+"/card")',role['id'])
            await page.get_by_label('显示时隐藏 OD 标题行',exact=True).check()
            await page.get_by_role('button',name='保存角色卡',exact=True).click()
            await page.wait_for_function('v022DE.role().hideOdGreetingTitle!==false && !v022DE.dirty()')
            await page.get_by_role('button',name='概览',exact=True).click()
            await page.get_by_role('button',name='开始新对话',exact=True).click()
            choice=page.locator('#greetingsDialog[open]');await choice.wait_for()
            assert '[05 Greeting' not in await choice.inner_text()
            await choice.get_by_role('button',name='取消',exact=True).click()
            assert await page.evaluate('v022DE.noOD()')=='[05 Greeting | Lina | T1]\n正文'
            checks.append('D: OD toggle, choice previews and chat display work; stored greeting and full RP messages stay byte-identical; non-OD retained')
            await page.evaluate('id=>v022DE.go("chat/"+id)',chat['id'])
            # Every original confirmation text uses the same true/false component contract.
            messages=['删除这条及之后？','清空当前自动摘要与检查点？','恢复第 1 版卡文并另存为新版本？','角色卡还有未保存的修改。放弃修改并离开？','记住 Key 会把它明文保存在当前浏览器。继续吗？','删除这个资料库条目？','确认把核对后的角色补充追加进去？','改回下载方式？','关闭后不会再自动备份。确定关闭吗？','还有一份没完成的导入。继续吗？','将新建角色 Lina 和一段对话。继续吗？','放弃这次导入？','从角色库移除 Lina？','删除该事件及其世界状态变化？','允许 Lina 读取角色进度？','允许这项骰子读取角色进度？','保存对这些字段的授权？','改成发言时会创建分支。继续吗？','保存时会创建新分支。继续吗？']
            for text in messages:
                for accepted in (False,True):
                    await begin(page,'v022DE.confirm('+json.dumps(text,ensure_ascii=False)+')')
                    assert await page.evaluate('document.activeElement?.value')=='cancel'
                    await page.locator('#mzChoiceActions button[value="'+('yes' if accepted else 'cancel')+'"]').click()
                    assert await result(page) is accepted
            checks.append('E: 19 confirmation contexts each exercised with actual Confirm and Cancel buttons (38 results)')
            await begin(page,"v022DE.confirm('删除 Lina 的合成记录？',{danger:true})")
            await expect(page.locator('#mzChoiceActions button[value="yes"]')).to_have_class('danger')
            boxes=await page.locator('#mzChoiceActions button').evaluate_all('(xs)=>xs.map(x=>{const r=x.getBoundingClientRect();return {x:r.x,y:r.y,right:r.right}})')
            assert abs(boxes[0]['y']-boxes[1]['y'])<2 and max(x['right'] for x in boxes)<=390
            assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            await page.screenshot(path=str(REPORTS/'v022_mobile_confirm_Lina.png'))
            await page.set_viewport_size({'width':1366,'height':900})
            await page.screenshot(path=str(REPORTS/'v022_desktop_confirm_Lina.png'))
            await page.keyboard.press('Escape');assert await result(page) is False
            await begin(page,"v022DE.confirm('清空 Lina 的合成记录？',{danger:true})")
            await page.locator('#mzChoice button[aria-label="关闭"]').click();assert await result(page) is False
            checks.append('E: destructive styling, cancel focus, Escape/close=false; 390px buttons side by side without overflow; mobile and desktop screenshots')
            original=await page.evaluate('v022DE.chat().title')
            for close in ('cancel','close'):
                await begin(page,'v022DE.rename()');await page.locator('#mzChoiceInput').fill('不应保存')
                if close=='cancel':await page.locator('#mzChoiceActions button[value="cancel"]').click()
                else:await page.locator('#mzChoice button[aria-label="关闭"]').click()
                await result(page);assert await page.evaluate('v022DE.chat().title')==original
            await begin(page,'v022DE.rename()');await page.locator('#mzChoiceInput').fill('  Lina 的新标题  ')
            await page.locator('#mzChoiceActions button[value="yes"]').click();await result(page)
            assert await page.evaluate('v022DE.chat().title')=='Lina 的新标题'
            await page.evaluate('v022DE.seedSummary()')
            await begin(page,'v022DE.clear()')
            await expect(page.locator('#mzChoiceActions button[value="yes"]')).to_have_class('danger')
            await page.locator('#mzChoiceActions button[value="cancel"]').click();await result(page)
            assert await page.evaluate('v022DE.chat().memory.summary')=='Lina 的合成摘要'
            await begin(page,'v022DE.clear()');await page.locator('#mzChoiceActions button[value="yes"]').click();await result(page)
            assert await page.evaluate('v022DE.chat().memory.summary')==''
            checks.append('E: real rename/clear operations preserve data on Cancel/close and mutate only on Confirm')
            assert not errors,errors
            await page.context.close()
        finish_report('browser_v022_dialogs',checks)
    except Exception as error:
        finish_report('browser_v022_dialogs',checks,str(error));raise

if __name__=='__main__':asyncio.run(main())
