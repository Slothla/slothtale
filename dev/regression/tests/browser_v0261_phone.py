"""v0.26.1 phone layout: bottom-nav label on one line, chat-list rows not squeezed, batch panel only when expanded.
Real Chromium at 390px; synthetic Lina only."""
import asyncio, json, os
from playwright.async_api import expect
from browser_common import REPORTS, BrowserSession, finish_report, send
from browser_v016 import init, act, create_companion, SyntheticModel
from test_version import at_least

EXTRA = '''Object.assign(v016,{
 longTitle:async()=>{currentChat.title='Rhea 大纲 V1.0 分析与合成测试长标题';currentChat.titleSet=true;await persistChat();return currentChat.id;},
});'''

async def lines(page, selector):
    return await page.evaluate('''q=>[...document.querySelectorAll(q)].filter(e=>e.offsetParent).map(e=>{const s=getComputedStyle(e);const lh=parseFloat(s.lineHeight)||parseFloat(s.fontSize)*1.4;return Math.round(e.getBoundingClientRect().height/lh)})''', selector)

async def shot(page, name):
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS / f'v0261_{name}_Lina.png'), animations='disabled')

async def main():
    report = {'tests': []}
    async with BrowserSession() as server:
        page, errors = await init(server, SyntheticModel(), mobile=True, extra_bridge=EXTRA)
        assert at_least(await page.title(), 'v0.26.1')
        await create_companion(page, None)
        await page.get_by_role('button', name='开始新对话', exact=True).click()
        await page.wait_for_function('v016.chat()?.draft'); await send(page, 'Lina，第一段。')
        await act(page, 'longTitle')
        await act(page, 'go', 'chats')
        nav = await lines(page, '#wsNavItems button>span:last-child')
        assert nav and max(nav) <= 1, nav
        report['tests'].append('bottom nav labels on one line')
        title = page.locator('#wsPage .ws-chat-group .ws-row-main strong').first
        await expect(title).to_be_visible()
        assert max(await lines(page, '#wsPage .ws-chat-group .ws-row-main strong')) <= 1
        assert await page.locator('#wsPage .ws-row>.companion-kind-label').evaluate_all('els=>els.every(e=>!e.offsetParent)')
        await page.locator('#wsPage .ws-chat-group .chat-row-actions > summary').first.click()
        await expect(page.locator('#wsPage .chat-row-actions[open] .companion-kind-label').first).to_be_visible()
        await shot(page, 'chats_single_menu')
        await page.locator('#wsPage .ws-chat-group .chat-row-actions > summary').first.click()
        await shot(page, 'chats_single')
        report['tests'].append('single-chat row title not squeezed; kind select hidden on phone')
        # second chat -> grouped row with a collapsed list
        role = await act(page, 'role'); await act(page, 'go', 'character/' + role['id'])
        await page.get_by_role('button', name='开始新对话', exact=True).first.click()
        await page.wait_for_function('v016.chat()?.draft'); await send(page, 'Lina，第二段。')
        await act(page, 'go', 'chats')
        await expect(page.locator('#wsPage .ws-chat-group summary', has_text='批量设置对话标签')).to_be_hidden()
        await shot(page, 'chats_group_collapsed')
        menu=page.locator('#wsPage .ws-chat-group > .ws-row > .chat-row-actions').first
        await menu.locator('summary').click()
        await menu.locator('button[aria-expanded="false"]').click()
        await menu.locator('summary').click()
        await expect(page.locator('#wsPage .ws-chat-group summary', has_text='批量设置对话标签')).to_be_visible()
        assert max(await lines(page, '#wsPage .ws-subrow .ws-row-main')) <= 3  # title + preview, not one word per line
        await shot(page, 'chats_group_expanded')
        report['tests'].append('batch panel only inside expanded group; subrows readable')
        # Desktop keeps one category selector in the row menu, too.
        await page.set_viewport_size({'width': 1280, 'height': 900})
        subrow=page.locator('#wsPage .ws-subrow').first
        await expect(subrow.locator(':scope > .companion-kind-label')).to_have_count(0)
        await subrow.locator('.chat-row-actions > summary').click()
        await expect(subrow.locator('.chat-row-actions .companion-kind-label')).to_be_visible()
        report['tests'].append('desktop uses one category selector inside the row menu')
        assert not errors, errors
    finish_report('browser_v0261_phone', report['tests'])

if __name__ == '__main__':
    asyncio.run(main())
