"""Assertion-based adaptation of v0.8.1 t2.py; mobile emulation, not a real phone."""
import asyncio
from browser_common import open_more
from browser_common import install_dialog_answers, BrowserSession, ready, configure, import_lina, send, hud_values, REPORTS, finish_report
from browser_mock import handle, LOG

async def main():
    checks=[]
    try:
        async with BrowserSession() as s:
            ctx=await s.browser.new_context(viewport={'width':390,'height':780},is_mobile=True,has_touch=True,device_scale_factor=2)
            pg=await ctx.new_page();errors=[];pg.on('pageerror',lambda e:errors.append(str(e)))
            pg.on('dialog',lambda d:asyncio.ensure_future(d.accept()))
            await install_dialog_answers(pg)
            await pg.route('**/api.deepseek.com/**',handle);await pg.route('**/openrouter.ai/**',handle)
            await pg.goto(s.origin);await ready(pg);await configure(pg);await import_lina(pg)
            await pg.tap('#messageBox');await pg.keyboard.type('第一行');await pg.keyboard.press('Enter');await pg.keyboard.type('第二行 KEY=kiwi3')
            assert '\n' in await pg.input_value('#messageBox') and not LOG['chat']
            checks.append('触摸设备 Enter 插入换行，不触发发送')
            await send(pg,await pg.input_value('#messageBox'))
            await send(pg,'我们上灯室去，你检查一下灯吧。');v2=await hud_values(pg)
            await send(pg,'再检查一下灯');v3=await hud_values(pg);assert v3!=v2
            await pg.screenshot(path=str(REPORTS/'t2_mobile_chat.png'))
            checks.append('手机模拟三轮聊天和 HUD 更新')
            await pg.locator('#chatContent .bubble-row.user .message-tools > summary').last.click()
            await open_more(pg.locator('#chatContent .bubble-row.user .message-tools').last)
            await pg.locator('#chatContent .bubble-row.user .message-actions button',has_text='删除这条及之后').last.click()
            await pg.wait_for_function('n=>document.querySelectorAll("#chatContent .bubble-row.user").length===n',arg=2)
            assert await hud_values(pg)==v2;checks.append('删除最后整轮恢复前轮 HUD 快照')
            await pg.locator('#chatContent .message-tools > summary').first.click()
            await pg.locator('#chatContent .message-actions button',has_text='从这里分支').first.click()
            await pg.wait_for_function('document.querySelectorAll("#chatContent .bubble-row").length===1')
            hv=await hud_values(pg);assert 'watch=0' in hv and 'probe=A-START' in hv,hv;checks.append('从开场分支回初始状态，原线路保留')
            await pg.tap('#trackerHUD > summary');assert await pg.locator('#trackerHUD').evaluate('e=>e.open')
            assert await pg.locator('#trackerHUD').evaluate('e=>getComputedStyle(e).position')=='fixed'
            await pg.screenshot(path=str(REPORTS/'t2_mobile_hud.png'))
            await pg.mouse.click(200,60);assert not await pg.locator('#trackerHUD').evaluate('e=>e.open')
            checks.append('手机 HUD 底部面板与遮罩关闭')
            await pg.tap('#menuBtn')
            await pg.evaluate("""()=>{const s=document.getElementById('sidebar');const mk=(t,x)=>new TouchEvent(t,{bubbles:true,touches:t==='touchend'?[]:[new Touch({identifier:1,target:s,clientX:x,clientY:300})],changedTouches:[new Touch({identifier:1,target:s,clientX:x,clientY:300})]});s.dispatchEvent(mk('touchstart',250));s.dispatchEvent(mk('touchend',100))}""")
            assert not await pg.locator('#sidebar').evaluate("e=>e.classList.contains('open')")
            assert await pg.locator('#scrim').is_hidden();checks.append('抽屉左滑关闭并清除遮罩')
            assert not errors,errors;checks.append('浏览器无 pageerror')
        finish_report('browser_t2',checks)
    except Exception as e:
        finish_report('browser_t2',checks,str(e));raise

if __name__=='__main__':asyncio.run(main())
