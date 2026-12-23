"""Assertion-based portable adaptation of supplied v0.8.1 t1.py.
Private historical state061.json / three private chats were NOT supplied.
Fresh settings and synthetic OD exports replace those unavailable dependencies.
"""

import asyncio, json

from pathlib import Path

from browser_common import open_history_import, install_dialog_answers, open_settings, BrowserSession, ready, configure, import_lina, close_dialogs, send, REPORTS, finish_report

from browser_mock import handle, LOG

async def main():
    checks=[]
    try:
        async with BrowserSession() as s:
            ctx=await s.browser.new_context(viewport={'width':1300,'height':900},accept_downloads=True)
            pg=await ctx.new_page(); errors=[];pg.on('pageerror',lambda e: errors.append(str(e)))
            pg.on('dialog',lambda d:asyncio.ensure_future(d.accept('合成测试线路') if d.type=='prompt' else d.accept()))
            await install_dialog_answers(pg)
            await pg.route('**/api.deepseek.com/**',handle);await pg.route('**/openrouter.ai/**',handle)
            await pg.goto(s.origin);await ready(pg);await configure(pg);await import_lina(pg)
            checks.append('OD 01–07 导入 Lina 成功，HUD 可见')
            assert await pg.locator('#trackerHUD').is_visible()
            await send(pg,'谢谢你救了我，KEY=mango7 我来帮你烧水。')
            assert LOG['state'][-1]['currentState']['probe']=='mango7'
            checks.append('user→chat→character 管线完成，HUD 状态更新')
            await pg.screenshot(path=str(REPORTS/'t1_desktop_lina.png'))
            await open_settings(pg);await pg.select_option('#provider','openrouter')
            await pg.fill('#apiKey','sk-offline-test-not-a-real-key');await pg.dispatch_event('#apiKey','change')
            options=await pg.locator('#modelPreset option').evaluate_all('(xs)=>xs.map(x=>x.value)')
            assert 'z-ai/glm-5.3-flash' in options and '__custom' in options
            assert options[0]=='deepseek/deepseek-v4.1-flash-1214'
            assert 'deepseek/deepseek-v3.2' in options and 'google/gemini-3.8-flash' in options
            await pg.select_option('#modelPreset','deepseek/deepseek-v3.2')
            await pg.wait_for_function("document.querySelector('#reasoningHint').textContent.includes('仅支持开启或关闭')")
            assert await pg.locator('#reasoning option:not([hidden])').evaluate_all('(xs)=>xs.map(x=>x.textContent)')==['关闭','开启']
            await pg.select_option('#modelPreset','z-ai/glm-5.3-flash');await pg.click('#testConnection')
            await pg.wait_for_function("!document.getElementById('testConnection').disabled")
            assert LOG['all'][-1]['model']=='z-ai/glm-5.3-flash'
            await pg.select_option('#modelPreset','__custom');assert await pg.locator('#modelField').is_visible()
            await pg.fill('#model','some/other-model');await pg.dispatch_event('#model','change');await pg.wait_for_timeout(400)
            await pg.select_option('#provider','deepseek');await pg.wait_for_function("[...document.querySelectorAll('#modelPreset option')].some(o=>o.value==='deepseek-flash')");assert 'deepseek-flash' in await pg.locator('#modelPreset option').evaluate_all('(xs)=>xs.map(x=>x.value)')
            await pg.select_option('#provider','openrouter');await pg.wait_for_function("document.getElementById('model').value==='some/other-model'");assert await pg.input_value('#model')=='some/other-model'
            await pg.select_option('#modelPreset','deepseek/deepseek-v4.1-flash-1017');await pg.wait_for_timeout(400);await close_dialogs(pg)
            checks.append('模型预设/自定义/供应商切换保持对应连接设置')
            await pg.click('#wsChatTitle')
            await pg.locator('#wsChatSwitcher').get_by_role('button',name='✎ 改名',exact=True).click()
            await pg.wait_for_function("document.querySelector('.chat-entry.active .chat-title').textContent.includes('合成测试线路')")
            checks.append('对话重命名')
            fixtures=Path(__file__).parent.parent/'测试卡/Lina_cases'
            await pg.click('#wsNavItems [data-path="create"]');await open_history_import(pg);await pg.locator('#importChatDialog[open]').wait_for();await pg.set_input_files('#icFile',str(fixtures/'od_with_canon.txt'))
            await pg.wait_for_function("!document.getElementById('icPrepare').hidden")
            canon=await pg.input_value('#icCanon');assert '27 岁' in canon
            n=len(LOG['import']);await pg.click('#icRun');await pg.wait_for_function("!document.getElementById('icReview').hidden")
            imported=LOG['import'][n:];assert imported and canon in imported[0]['messages'][-1]['content']
            assert '玩家提供的设定' in imported[0]['messages'][0]['content']
            await pg.click('#icApply');await pg.wait_for_function("!document.getElementById('importChatDialog').open")
            await pg.wait_for_function("document.querySelectorAll('#chatContent em').length>0")
            checks.append('合成 OD TXT 前缀正典进入拆分请求，全角动作星号渲染')
            await pg.click('#wsNavItems [data-path="create"]');await open_history_import(pg);await pg.locator('#importChatDialog[open]').wait_for();await pg.set_input_files('#icFile',str(fixtures/'od_no_canon.txt'))
            await pg.wait_for_function("!document.getElementById('icPrepare').hidden")
            assert not await pg.input_value('#icCanon')
            await pg.click('#icRun');await pg.wait_for_function("!document.getElementById('icReview').hidden")
            await pg.click('#icApply');await pg.wait_for_function("!document.getElementById('importChatDialog').open")
            await pg.wait_for_function("[...document.querySelectorAll('#chatContent .message-actions button')].filter(b=>b.textContent.startsWith('查看隐藏字段')).length>=2")
            checks.append('无前缀 OD TXT 导入保留隐藏注释')
            await pg.click('#wsNavItems [data-path="create"]');await open_history_import(pg);await pg.locator('#importChatDialog[open]').wait_for();await pg.set_input_files('#icFile',str(fixtures/'not_od.txt'))
            await pg.wait_for_function("document.getElementById('errorDialog').open || !document.getElementById('icError').hidden",timeout=10000)
            await close_dialogs(pg);checks.append('非法 TXT 给出错误，未当成对话')
            await pg.go_back();await pg.wait_for_function("location.hash.startsWith('#/chat/') && document.getElementById('app').dataset.wsPage==='chat'")
            await pg.set_viewport_size({'width':390,'height':780})
            await pg.click('#menuBtn');assert await pg.locator('#scrim').is_visible()
            await pg.mouse.click(375,400);assert not await pg.locator('#sidebar').evaluate("e=>e.classList.contains('open')")
            h0=await pg.locator('#messageBox').evaluate('e=>e.offsetHeight')
            await pg.fill('#messageBox','一\n二\n三\n四\n五\n六')
            h1=await pg.locator('#messageBox').evaluate('e=>e.offsetHeight');assert h1>h0
            assert await pg.evaluate('document.documentElement.scrollWidth<=innerWidth')
            await pg.screenshot(path=str(REPORTS/'t1_mobile_lina.png'))
            checks.append('390px 模拟视口抽屉/遮罩/输入框增高/无页面横向溢出')
            assert not errors,errors;checks.append('浏览器无 pageerror')
        finish_report('browser_t1',checks)
    except Exception as e:
        finish_report('browser_t1',checks,str(e));raise

if __name__=='__main__':asyncio.run(main())
