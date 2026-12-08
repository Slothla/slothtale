"""v0.27.1: MVU status bar placeholder at display time; "运行" asks for trust when isolation is blocked.
Synthetic Lina cards only; default Chromium; model route mocked."""
import asyncio
import json

from playwright.async_api import expect
from browser_common import REPORTS, finish_report, send, start_role_chat
from browser_v016 import act
from browser_v025_cache import BRIDGE as CACHE_BRIDGE, CacheModel
from browser_v026_host import BRIDGE, card, wait_frames
from browser_v026_plugins import BRIDGE as PLUGIN_BRIDGE, PluginHandler
from browser_v026_support import V026BrowserSession, init_v026

EXTRA = BRIDGE + PLUGIN_BRIDGE + CACHE_BRIDGE + r'''
Object.assign(v016,{
 root0271:()=>[...scriptFramesV026.values()].map(row=>row.sandbox?.getState()),
 trust0271:id=>db.getCharacter(id).then(scriptTrustV027),
});
'''
BAR = 'MVU-BAR-0271'


def status_card(mvu):
    source = card()
    d = source['data']
    d['name'] = 'Lina Status Synthetic' + (' MVU' if mvu else ' Plain')
    d['first_mes'] = '晚上好。合成开场。'
    if mvu:
        d['description'] += '\n当前体力：{{get_message_variable::stat_data.体力}}'
    d['extensions']['TavernHelper_scripts'] = []
    d['extensions']['regex_scripts'] = [
        {'id': 'bar', 'scriptName': '状态栏', 'findRegex': '<StatusPlaceHolderImpl/>',
         'replaceString': '<div>' + BAR + '</div>', 'placement': [2], 'markdownOnly': True,
         'promptOnly': False, 'disabled': False, 'maxDepth': 2},
        {'id': 'hide', 'scriptName': '对ai隐藏状态栏', 'findRegex': '<StatusPlaceHolderImpl/>',
         'replaceString': '', 'placement': [2], 'markdownOnly': False, 'promptOnly': True, 'disabled': False},
    ]
    return source


async def placeholder(server, checks):
    model = CacheModel()
    page, errors = await init_v026(server, model, extra_bridge=EXTRA)
    await act(page, 'cacheSeed025', status_card(True))
    await start_role_chat(page)
    await send(page, '合成测试：说说灯塔。')
    bars = page.locator('#chatContent').get_by_text(BAR, exact=True)
    await expect(bars).to_have_count(1)  # the reply; greetings carry their own placeholder (v0.27.2)
    stored = (await act(page, 'cacheEvidence025'))['stored']
    assert not any('StatusPlaceHolderImpl' in (m.get('content') or '') for m in stored['messages'])
    assert all('StatusPlaceHolderImpl' not in json.dumps(r, ensure_ascii=False) for r in model.requests)
    await send(page, '合成测试：再说一句。')
    await expect(bars).to_have_count(2)  # maxDepth 2: the two latest replies keep a bar
    await page.screenshot(path=str(REPORTS / 'v0271_mvu_status_bar_Lina.png'))
    checks.append('MVU 卡每轮回复显示状态栏（开场白不额外补），按卡的显示深度只留最近两条回复；占位符不进存档、不进请求')
    await act(page, 'cacheSeed025', status_card(False))
    await start_role_chat(page)
    await send(page, '合成测试：普通卡。')
    await expect(page.locator('#chatContent').get_by_text(BAR)).to_have_count(0)
    await expect(page.locator('#chatContent').get_by_text('StatusPlaceHolderImpl')).to_have_count(0)
    checks.append('未启用 MVU 的卡不补占位符，界面不变')
    assert not errors, errors
    await page.context.close()


async def trust_run(server, checks):
    page, errors = await init_v026(server, CacheModel(), extra_bridge=EXTRA)
    source = card()
    source['data']['first_mes'] = '''晚上好。

<section><h3>Lina 合成交互</h3><button id="sample-button">合成计数</button></section>
<script>
document.getElementById("sample-button").onclick=()=>document.getElementById("sample-button").textContent="计数成功";
window.openingScriptReady=true;
</script>'''
    id_ = await act(page, 'cacheSeed025', source)
    await start_role_chat(page)
    await page.locator('#scriptBannerV026').get_by_role('button', name='允许', exact=True).click()
    await expect(page.get_by_text('你的浏览器暂时不能安全运行这段脚本', exact=False)).to_be_visible(timeout=15000)
    await page.get_by_role('button', name='运行', exact=True).click()
    ask = page.locator('#mzChoice[open]')
    await expect(ask).to_contain_text('需要刷新')
    await ask.get_by_role('button', name='开启信任模式', exact=True).click()
    await page.wait_for_function('v016.root0271().some(r=>r?.state==="running")', timeout=15000)
    frames = await wait_frames(page, 1)
    frame = frames[0]
    assert await frame.evaluate('self.origin') == 'null'
    await frame.get_by_role('button', name='合成计数').click()
    await expect(frame.get_by_role('button', name='计数成功')).to_be_visible()
    assert await act(page, 'trust0271', id_)
    await page.screenshot(path=str(REPORTS / 'v0271_run_asks_trust_Lina.png'))
    checks.append('隔离检查未通过时点“运行”弹出信任确认，确认后只对这张卡开启并运行不透明 iframe')
    assert not errors, errors
    await page.context.close()


async def main():
    checks = []
    try:
        async with V026BrowserSession(enhanced=False, header=True, handler=PluginHandler) as server:
            await placeholder(server, checks)
            await trust_run(server, checks)
        finish_report('browser_v0271_fixes', checks)
    except Exception as error:
        finish_report('browser_v0271_fixes', checks, repr(error))
        raise


if __name__ == '__main__':
    asyncio.run(main())
