"""Shared and per-message frames in a synthetic adult Lina opening and status panel."""
import asyncio

from playwright.async_api import expect

from browser_common import REPORTS, finish_report, start_role_chat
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
        if width == 1440:
            # Measured before the fix with this short name and the default skin.
            assert abs(m['bubble'] - (100 if shared or status else 338)) <= 1, m
            assert abs(m['width'] - (326 if status else 62 if shared else 300)) <= 1, m
            if status:
                assert m['shell'] == 328, m
        else:
            assert abs(m['bubble'] - m['available']) <= 1, m
            expected = m['available'] - m['padding'] - (2 if status else 0)
            assert m['width'] >= expected - 1 and await frame.evaluate('innerWidth') >= expected - 1, m
            if width == 390:
                await page.screenshot(path=REPORTS / f'mobile-card-{mode}.png', animations='disabled')
            # Scroll the actual opaque document using browser input, then hit-test the far end.
            await frame.wait_for_function("document.querySelector('#end').getBoundingClientRect().left > innerWidth")
            await iframe.hover()
            await page.mouse.wheel(650, 0)
            await frame.wait_for_function("""() => {
                const end = document.querySelector('#end'), r = end.getBoundingClientRect();
                return scrollX > 0 && r.right <= innerWidth && document.elementFromPoint(r.left+2,r.top+2) === end;
            }""")
            if width == 390 and shared and not status:
                await page.screenshot(path=REPORTS / 'mobile-card-scrolled.png', animations='disabled')
            await frame.evaluate('scrollTo(0,0)')
        checks.append(f"{mode} {width}px: bubble {m['bubble']}, frame {m['width']}")
    assert not errors, errors
    await page.context.close()


async def main():
    checks = []
    try:
        async with V026BrowserSession(enhanced=False) as server:
            for status in (False, True):
                for shared in (True, False):
                    await check_frame(server, shared, status, checks)
    except Exception as error:
        finish_report('browser_mobile_card_frame', checks, str(error))
        raise
    finish_report('browser_mobile_card_frame', checks)


if __name__ == '__main__':
    asyncio.run(main())
