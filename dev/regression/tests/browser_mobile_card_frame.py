"""Shared and per-message frames in a synthetic adult Lina opening and status panel."""
import asyncio
import json
from pathlib import Path

from playwright.async_api import expect

from browser_common import REPORTS, finish_report, send, start_role_chat
from browser_v016 import act
from browser_v025_cache import BRIDGE, CacheModel
from browser_v026_support import V026BrowserSession, init_v026
from browser_v028_shared import frame_with
from browser_v028_ui import card as status_card

EXTRA = BRIDGE + r"""
v016.enableFrame = async (id, shared) => {
 const c=await db.getCharacter(id);
 await scriptSaveTrustV027(c,true);
 await scriptSavePermissionV026(c,{run:true});
 if(shared) await scriptSaveSharedV028(currentCharacter,true,{ask:false});
};
v016.installMenuPlugins = async (id, codes) => {
 for(const code of codes)await scriptInstallPluginV026(code,'Lina 合成测试');
 await roleWriteV027(id,c=>{c.scriptPluginsV026=tavernPluginIdsV027;});
 await reloadCharacters();
 return cardScriptRiskSummary(scanCardScriptRisks(await db.getCharacter(id)));
};
"""
PANEL = """<section id="lina" style="font:16px system-ui;color:#164537;background:#edf6f1;padding:14px;border-radius:12px">
<div style="font-size:12px">LINA / 合成卡</div>
<h2 style="margin:8px 0;white-space:nowrap;font-size:22px">沿河车站的旅行计划</h2>
<p>选择下一站，查看沿途风景。</p>
<div style="display:flex;gap:12px">
<div style="background:white;padding:10px;flex:1">河畔小径</div>
<div style="background:white;padding:10px;flex:1">灯塔码头</div>
</div>
<div style="margin-top:14px;min-width:520px;display:flex;justify-content:space-between;background:#225848;color:white;padding:10px">
<span>路线全图 →</span><span id="end">终点</span></div></section>
<script>document.getElementById("lina").dataset.ready="yes"</script>"""


def fixture(status):
    raw = status_card()
    data = raw['data']
    data['name'] = 'Lina'
    if status:
        data['first_mes'] = '<StatusPlaceHolderImpl/>'
        data['extensions']['regex_scripts'][0]['replaceString'] = PANEL
    else:
        data['first_mes'] = PANEL
        data['extensions'] = {}
    return raw


MEASURE = """iframe => {
 const host = document.querySelector('#chatContent .script-message-v026');
 const bubble = host.closest('.bubble'), row = bubble.closest('.bubble-row');
 const rect = iframe.getBoundingClientRect(), box = bubble.getBoundingClientRect();
 const shell = host.closest('details'), chat = document.querySelector('#chatContent');
 const available = chat.clientWidth - row.querySelector('.role-icon').offsetWidth
                 - parseFloat(getComputedStyle(row).columnGap);
 const side = getComputedStyle(bubble);
 const padding = parseFloat(side.paddingLeft) + parseFloat(side.paddingRight)
               + parseFloat(side.borderLeftWidth) + parseFloat(side.borderRightWidth);
 const y = rect.top + rect.height / 2;
 return {available, bubble:box.width, padding, width:rect.width,
         aligned:Math.abs(rect.left - host.getBoundingClientRect().left) < 1,
         visible:[rect.left+2, rect.right-2].every(x=>document.elementFromPoint(x,y)===iframe),
         overflow:Math.max(chat.scrollWidth-chat.clientWidth, row.scrollWidth-row.clientWidth,
                           document.documentElement.scrollWidth-innerWidth),
         shell:shell?.getBoundingClientRect().width};
}"""


async def wait_in_frame(frame, predicate):
    # Playwright's wait_for_function uses eval, which the opaque frame's CSP blocks.
    async with asyncio.timeout(20):
        while not await frame.evaluate(predicate):
            await asyncio.sleep(.05)


async def check_frame(server, shared, status, checks):
    page, errors = await init_v026(server, CacheModel(), mobile=True, extra_bridge=EXTRA)
    role = await act(page, 'cacheSeed025', fixture(status))
    await act(page, 'enableFrame', role, shared)
    await start_role_chat(page)
    if status:
        await page.locator('.status-shell-v028 > summary').click()
    frame = await frame_with(page, '#lina[data-ready]')
    iframe = page.locator('#scriptSharedDockV028 iframe' if shared else '.script-message-v026 iframe')
    mode = ('shared' if shared else 'single') + ('-status' if status else '')
    for width, height in [(390, 844), (360, 800), (1440, 900)]:
        await page.set_viewport_size(dict(width=width, height=height))
        await page.locator('.script-message-v026').evaluate(
            "el=>el.scrollIntoView({block:'center',behavior:'instant'})")
        await expect(iframe).to_be_visible()
        # The fixed dock is positioned on the next animation frame after resize/scroll.
        await page.wait_for_function("""() => {
            const host = document.querySelector('.script-message-v026');
            const iframe = document.querySelector('#scriptSharedDockV028 iframe, .script-message-v026 iframe');
            return iframe.offsetHeight >= 200 && Math.abs(iframe.offsetWidth-host.clientWidth) <= 1;
        }""")
        m = await iframe.evaluate(MEASURE)
        assert m['aligned'] and m['visible'] and m['overflow'] <= 1, (mode, width, m)
        if width == 1440 and status:
            assert abs(m['bubble'] - 100) <= 1, m
            assert abs(m['width'] - 326) <= 1 and m['shell'] == 328, m
        else:
            assert abs(m['bubble'] - m['available']) <= 1, m
            expected = m['available'] - m['padding'] - (2 if status else 0)
            assert abs(m['width'] - expected) <= 1 and abs(await frame.evaluate('innerWidth') - expected) <= 1, m
        if width != 1440:
            if width == 390:
                await page.screenshot(path=REPORTS / f'mobile-card-{mode}.png', animations='disabled')
            # Scroll the actual opaque document using browser input, then hit-test the far end.
            await wait_in_frame(frame, "document.querySelector('#end').getBoundingClientRect().left > innerWidth")
            await iframe.hover()
            await page.mouse.wheel(650, 0)
            await wait_in_frame(frame, """() => {
                const end = document.querySelector('#end'), r = end.getBoundingClientRect();
                return scrollX > 0 && r.right <= innerWidth && document.elementFromPoint(r.left+2,r.top+2) === end;
            }""")
            if width == 390 and shared and not status:
                await page.screenshot(path=REPORTS / 'mobile-card-scrolled.png', animations='disabled')
            await frame.evaluate('scrollTo(0,0)')
        checks.append(f"{mode} {width}px: bubble {m['bubble']}, frame {m['width']}")
    assert not errors, errors
    await page.context.close()


async def check_menu(server, checks, mobile, shared=False):
    root = Path(__file__).resolve().parents[3]
    raw = json.loads((root / 'dev/regression/fixtures/lina-opening-menu.json').read_text(encoding='utf-8'))
    if shared:
        raw['data']['alternate_greetings'][1] = (
            '<section id="second">Lina 合成第二条</section>'
            '<script>document.getElementById("second").dataset.n='
            'getChatMessages(0,{include_swipes:true})[0].swipe_id</script>')
    codes = [p.read_text(encoding='utf-8') for p in sorted((root / 'plugins-v026').glob('*.js'))]
    page, errors = await init_v026(server, CacheModel(), mobile=mobile, extra_bridge=EXTRA)
    width = 390 if mobile else 1440
    await page.set_viewport_size(dict(width=width, height=844))
    role = await act(page, 'cacheSeed025', raw)
    assert '修改聊天记录' in await act(page, 'installMenuPlugins', role, codes)
    await act(page, 'enableFrame', role, shared)
    await start_role_chat(page)
    frame = await frame_with(page, '#routes button:nth-of-type(9)')
    if shared:
        await frame.evaluate("""() => {
            window.switchResult = 'pending';
            setChatMessages([{message_id:0,swipe_id:2}]).then(
              ()=>window.switchResult='ok', e=>window.switchResult=e.code);
        }""")
        await page.locator('#scriptPermissionDialogV026 button.primary').click()
        await expect(frame.locator('#second')).to_have_attribute('data-n', '2')
        await wait_in_frame(frame, "window.switchResult !== 'pending'")
        assert await frame.evaluate('window.switchResult') == 'ok'
        assert not errors, errors
        checks.append('Shared opening reports success and swipe_id 2 after replacing the view')
        await page.context.close()
        return
    iframe = page.locator('#chatContent .script-message-v026 iframe')
    await wait_in_frame(frame, "document.querySelector('#routes').getBoundingClientRect().bottom <= innerHeight")
    await iframe.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
    m = await iframe.evaluate(MEASURE)
    ratio = m['width'] / (m['available'] - m['padding'])
    assert abs(ratio - 1) < .005 and m['visible'] and m['overflow'] <= 1, m
    assert await frame.evaluate("""() => {
        const menu = document.querySelector('#routes'), last = menu.lastElementChild.getBoundingClientRect();
        return self.origin === 'null' && menu.offsetWidth === Math.min(650,innerWidth-16)
          && Math.abs(menu.getBoundingClientRect().left*2 + menu.offsetWidth - innerWidth) <= 1
          && document.documentElement.scrollHeight <= innerHeight && last.bottom <= innerHeight
          && document.elementFromPoint(last.left+5,last.top+5) === menu.lastElementChild;
    }""")
    await expect(page.locator('#toast')).to_be_hidden()
    await page.screenshot(path=REPORTS / f'opening-menu-{width}.png', animations='disabled')
    data = raw['data']
    swipes = [data['first_mes'], *data['alternate_greetings']]
    assert await frame.evaluate("getChatMessages('0',{include_swipe:true})[0].swipes") == swipes
    assert await frame.evaluate("TavernHelper.getChatMessages(0,{include_swipes:true})[0].swipe_id") == 0
    assert await frame.evaluate("getChatMessagesAsync(0,{include_swipes:true}).then(rows=>rows[0].swipes)") == swipes
    checks.append(f'{width}px menu {m["width"]}px, usable ratio {ratio}, all nine choices fit')
    toast = page.locator('#toast')
    for fn, expected in [('alert', None), ('confirm', False), ('prompt', None)]:
        assert await frame.evaluate(f"{fn}('合成提示 {fn}')") is expected
        await expect(toast).to_have_text('合成提示 '+fn)
        await expect(toast).to_be_visible()
    before = (await act(page, 'chat'))['messages']
    assert await frame.evaluate("""async()=> {
        try {await setChatMessages([{message_id:0, swipe_id:10}])}catch(e){return e.code}
    }""") == 'INVALID_GREETING'
    assert await frame.evaluate("""async()=> {
        try {await setChatMessage('合成的任意正文',0,{swipe_id:2})}catch(e){return e.code}
    }""") == 'INVALID_GREETING'
    dialog = page.locator('#scriptPermissionDialogV026')
    button = frame.locator('#routes button').nth(4)
    await button.click()
    await expect(dialog).to_contain_text('修改聊天记录')
    await dialog.get_by_text('不允许', exact=True).click()
    await expect(toast).to_contain_text('额外授权')
    assert (await act(page, 'chat'))['messages'] == before
    await button.click()
    await dialog.get_by_text('这次允许', exact=True).click()
    await expect(page.locator('#chatContent')).to_contain_text('今日走访 · 河堤')
    assert (await act(page, 'chat'))['messages'][0]['content'] == swipes[5]
    checks.append(f'{width}px nonblocking dialogs, permission denial, fifth selection and display regex')
    if not mobile:
        for _ in range(5):
            await page.get_by_role('button', name='上一条开场白').click()
        frame = await frame_with(page, '#routes button')
        await frame.evaluate("void TavernHelper.setChatMessages([{message_id:0,swipe_id:2}])")
        await dialog.get_by_text('以后都允许', exact=True).click()
        await expect(page.locator('#chatContent')).to_contain_text('今日走访 · 花圃')
        assert (await act(page, 'chat'))['messages'][0]['content'] == swipes[2]
        for _ in range(2):
            await page.get_by_role('button', name='上一条开场白').click()
        await frame_with(page, '#routes button:nth-of-type(9)')
        await send(page, '合成记录，保留这段对话。')
        frame = await frame_with(page, '#routes button')
        await wait_in_frame(frame, 'getLastMessageId() >= 1')
        before = (await act(page, 'chat'))['messages']
        await frame.locator('#routes button').last.click()
        await expect(toast).to_have_text('已有后续消息，不能再切换开场白。')
        await expect(toast).to_be_visible()
        assert await frame.evaluate("""async()=> {
            const codes=[];
            for(const fn of [()=>getChatMessages(1,{include_swipe:true}),
                ()=>getChatMessages(1,{include_swipes:true}),
                ()=>setChatMessages([{message_id:1,swipe_id:1}]),
                ()=>Mizuki.editMessage(0,'swipe:1')]){
                try{await fn()}catch(e){codes.push(e.code)}
            }
            return codes;
        }""") == ['UNSUPPORTED_SWIPES','UNSUPPORTED_SWIPES','INVALID_GREETING','INVALID_GREETING']
        assert (await act(page, 'chat'))['messages'] == before
        assert (await act(page, 'cacheEvidence025'))['stored']['messages'] == before
        checks.append('Plural selection, post-send toast and host refusal, unchanged IndexedDB messages')
    assert not errors, errors
    await page.context.close()


async def main():
    checks = []
    try:
        async with V026BrowserSession(enhanced=False) as server:
            for mobile in (True, False):
                await check_menu(server, checks, mobile)
            await check_menu(server, checks, False, shared=True)
            for status in (False, True):
                for shared in (True, False):
                    await check_frame(server, shared, status, checks)
    except Exception as error:
        finish_report('browser_mobile_card_frame', checks, str(error))
        raise
    finish_report('browser_mobile_card_frame', checks)


if __name__ == '__main__':
    asyncio.run(main())
