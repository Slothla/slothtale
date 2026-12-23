"""v0.28.1: card files dropped onto the create page (real Chromium, synthetic Lina only).

OD text files open the OD import dialog with the files loaded; a single tavern card JSON goes
straight to the tavern-card import. Drops on other pages are ignored.
"""
import asyncio
import json
from pathlib import Path
from playwright.async_api import expect
from browser_common import BrowserSession, install_dialog_answers, ready, configure, finish_report, REPORTS, choose_rp, at_least, cache_import_dialog_v029, finish_cache_import_v029
from browser_mock import handle

ROOT = Path(__file__).resolve().parents[1]
LINA = ROOT / '测试卡' / 'Lina_Hart'
V2 = ROOT / '测试卡' / 'v025_synthetic' / 'Lina_All_Features_CCv2.json'

DROP = '''async ({files, selector}) => {
  const dt = new DataTransfer();
  for (const f of files) dt.items.add(new File([f.text], f.name, {type: f.type}));
  const target = document.querySelector(selector);
  const over = new DragEvent('dragover', {bubbles: true, cancelable: true, dataTransfer: dt});
  target.dispatchEvent(over);
  const hover = document.getElementById('wsPage').classList.contains('drop-hover-v0281');
  const drop = new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer: dt});
  target.dispatchEvent(drop);
  return {hover, prevented: drop.defaultPrevented};
}'''


def payload(paths):
    rows = []
    for p in paths:
        kind = 'application/json' if p.suffix == '.json' else 'text/plain'
        rows.append({'name': p.name, 'text': p.read_text(encoding='utf-8'), 'type': kind})
    return rows


async def nav(page, key):
    if not await page.locator('#wsNav').is_visible():
        await page.click('#wsChatBack')
    await page.click(f'#wsNavItems [data-path="{key}"]')
    await page.wait_for_function("k=>document.getElementById('app').dataset.wsPage===k", arg=key)


async def main():
    checks = []
    try:
        async with BrowserSession() as server:
            page = await server.browser.new_page(viewport={'width': 1366, 'height': 860})
            errors = []
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
            await install_dialog_answers(page)
            await page.route('**/api.deepseek.com/**', handle)
            await page.goto(server.origin); await ready(page); await configure(page)

            await nav(page, 'settings')
            ignored = await page.evaluate(DROP, {'files': payload([V2]), 'selector': '#wsPage'})
            assert not ignored['hover'], ignored
            await page.wait_for_timeout(300)
            assert await page.locator('dialog[open]').count()==0 and await page.evaluate("document.getElementById('app').dataset.wsPage")=='settings'
            checks.append('Drops outside the create page are left alone')

            await nav(page, 'create')
            await expect(page.locator('#wsPage .drop-hint-v0281')).to_be_visible()
            od_files = [p for p in sorted(LINA.glob('*')) if p.name[:2] in {'01', '02', '03', '04', '05', '06', '07'}]
            result = await page.evaluate(DROP, {'files': payload(od_files), 'selector': '#wsPage .creation-grid'})
            assert result['hover'] and result['prevented'], result
            await expect(page.locator('#odImportDialog')).to_have_attribute('open', '')
            await expect(page.locator('#odApply')).to_be_enabled(timeout=10000)
            await page.screenshot(path=str(REPORTS / 'v0281_drop_od.png'))
            await page.click('[data-close="odImportDialog"]')
            await expect(page.locator('#wsPage')).not_to_have_class('drop-hover-v0281')
            checks.append('Dropping OD 01-07 files on the create page opens the OD import dialog with the files loaded')

            name = json.loads(V2.read_text(encoding='utf-8'))['data']['name']
            preset = await page.get_by_role('button', name='角色扮演').get_attribute('aria-pressed') == 'true'
            result = await page.evaluate(DROP, {'files': payload([V2]), 'selector': '#wsPage'})
            assert result['prevented'], result
            await page.wait_for_function("document.getElementById('app').dataset.wsPage!=='create' || document.querySelectorAll('dialog[open]').length>0", timeout=15000)
            if not preset and await page.locator('dialog[open]').count():
                text = await page.locator('dialog[open]').first.inner_text()
                cache_choice = at_least(await page.title(), 'v0.29.0') and await cache_import_dialog_v029(page).count()
                if not cache_choice:
                    assert '选择角色模式' in text, text[:300]
                    await choose_rp(page)
            await finish_cache_import_v029(page)
            if preset:
                # The RP default skips mode selection. The report can open before or after navigation.
                await expect(page.locator('#mzChoice[open]')).to_have_count(0)
                await expect(page.locator('#v016Details[open] #v016DetailsTitle')).to_have_text('酒馆卡导入报告')
            await page.wait_for_function("n=>document.getElementById('app').dataset.wsPage!=='create' && document.getElementById('wsPage').textContent.includes(n)", arg=name, timeout=15000)
            await page.screenshot(path=str(REPORTS / 'v0281_drop_v2.png'))
            checks.append('Dropping a single tavern card JSON starts the tavern-card import')
            assert not errors, errors
        finish_report('browser_v0281_drop', checks)
    except BaseException as e:
        finish_report('browser_v0281_drop', checks, repr(e)); raise


if __name__ == '__main__':
    asyncio.run(main())
