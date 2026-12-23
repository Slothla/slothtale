from pathlib import Path as _VersionPath

import sys as _version_sys

_version_sys.path.insert(0,str(_VersionPath(__file__).resolve().parents[2]))

from test_version import at_least,version_of,history_count,CURRENT_VERSION

import asyncio, functools, hashlib, http.server, json, os, re, shutil, subprocess, sys, tempfile, threading

from pathlib import Path

from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[1]

APP = Path(os.environ.get('MIZUKI_HTML', ROOT.parents[1] / 'build/public/public/index.html')).resolve()

CARD = ROOT / '测试卡/Lina_Hart'

REPORTS = ROOT / 'reports'

REPORTS.mkdir(exist_ok=True)

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

# Suites use synthetic model IDs that have no known price. The unknown-price cost reminder would open a modal
# before every first send, so it starts switched off (its own "以后不再提示" key) unless a suite opts back in.
USAGE_ACCEPTED = "if(window.top===window){localStorage.setItem('sloth-usage-notice','1')}"
COST_REMINDER_OFF = "if(window.top===window){try{localStorage.setItem('sloth-cost-reminder:disabled','1')}catch{}}"


def init_browser_preferences(browser, *, quiet_cost=True):
    script = USAGE_ACCEPTED
    if quiet_cost and os.environ.get('MIZUKI_COST_REMINDER') != '1':
        script += COST_REMINDER_OFF
    new_context, new_page = browser.new_context, browser.new_page
    async def context(*args, **kwargs):
        created = await new_context(*args, **kwargs)
        await created.add_init_script(script)
        return created
    async def page(*args, **kwargs):
        created = await new_page(*args, **kwargs)
        await created.context.add_init_script(script)
        return created
    browser.new_context, browser.new_page = context, page


class BrowserSession:
    def __init__(self, listen=True):
        self.listen=listen

    async def __aenter__(self):
        # The app intentionally accepts only this fixed local origin.
        self.server=None
        if self.listen:
            self.server = http.server.ThreadingHTTPServer(('127.0.0.1', 18771), functools.partial(QuietHandler, directory=str(APP.parent)))
            self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
            self.thread.start()
        self.origin = 'http://127.0.0.1:18771'
        self.pw = await async_playwright().start()
        executable = os.environ.get('MIZUKI_CHROME') or shutil.which('google-chrome') or shutil.which('chromium')
        try:
            self.browser = await self.pw.chromium.launch(**({'executable_path': executable} if executable else {}), args=['--no-sandbox'])
        except BaseException:
            await self.pw.stop()
            if self.server:
                self.server.shutdown()
                self.server.server_close()
            raise
        init_browser_preferences(self.browser)
        return self
    async def __aexit__(self, *exc):
        await self.browser.close()
        await self.pw.stop()
        if self.server:
            self.server.shutdown()
            self.server.server_close()

async def close_dialogs(page):
    await page.evaluate("document.querySelectorAll('dialog[open]').forEach(d=>d.close())")
    previous=getattr(page,'mizuki_settings_origin',None)
    if previous and await page.evaluate("location.hash==='#/settings'"):
        page.mizuki_settings_origin=None
        await page.evaluate('hash=>{location.hash=hash}',previous)
        await page.wait_for_function("document.getElementById('app').dataset.wsPage!=='settings'")

async def ready(page):
    await page.wait_for_function("!document.getElementById('app').inert && document.getElementById('saveStatus').textContent.includes('已保存在')")
    await page.wait_for_timeout(100)
    if await page.locator('#setupLater').is_visible():
        await page.click('#setupLater')

async def open_settings(page):
    if await page.locator('#wsNavItems').count():
        previous=await page.evaluate('location.hash')
        if previous!='#/settings':
            if not await page.locator('#wsNav').is_visible():
                await page.click('#wsChatBack')
            await page.click('#wsNavItems [data-path="settings"]')
            await page.wait_for_function("document.getElementById('app').dataset.wsPage==='settings'")
            page.mizuki_settings_origin=previous
    else:
        await page.click('#settingsBtn')

O5_FALLBACKS_STORED = """async()=>{
 const request=indexedDB.open('mizuki_smallpack_v06');
 const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
 try{
  const read=db.transaction('meta').objectStore('meta').get('settings');
  const row=await new Promise((resolve,reject)=>{read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error)});
  const settings=row?.value||{};
  return settings.contentCalibration===true&&settings.refusalRetry==='auto'&&settings.diceAutoAnalyze===true;
 }finally{db.close()}
}"""

async def pin_legacy_content_fallbacks(page):
    """O5（开源准备）：全新安装的默认值改成“尺度提示关 / 拒答先询问”。

    沿用的套件锁的是改动前的请求字节和“拒答后自动重试”的行为，所以在真实设置页上
    显式把这两项设成老用户的值（尺度提示开、自动重试）。不改任何断言。
    旧版参考页没有这组单选，保持它自己的默认值，直接跳过。
    设置页必须已经打开。保存是异步的，所以轮询 IndexedDB 里存下的设置，限时 10 秒。
    O6：全新安装的“导入或新建后自动分析骰子”也改成默认关；沿用的套件同样按老用户的值（开）跑，
    之后各套件自己显式设的值照旧生效。
    """
    if not await page.locator('#refusalRetryAuto').count():
        return False
    for _ in range(100):
        await page.evaluate("""()=>{for(const id of ['contentCalibration','refusalRetryAuto','diceAutoAnalyze']){
          const input=document.getElementById(id);
          if(!input.checked){input.checked=true;input.dispatchEvent(new Event('change',{bubbles:true}))}
        }}""")
        if await page.evaluate(O5_FALLBACKS_STORED):
            return True
        await page.wait_for_timeout(100)
    raise AssertionError('O5 legacy content-fallback settings were not stored')

async def pin_legacy_reply_language(page):
    """Byte fixtures were recorded with the old default reply language (Chinese).

    New installs now default to following the user's message. Only pages that
    show the new default are switched back through the production select; older
    reference builds already default to Chinese and are left untouched.
    """
    changed = await page.evaluate("""() => {
        const select = document.getElementById('replyLanguage');
        if (!select || select.value !== 'auto' || !select.querySelector('option[value="zh"]')) return false;
        select.value = 'zh';
        select.dispatchEvent(new Event('change', {bubbles: true}));
        return true;
    }""")
    if changed:
        for _ in range(50):
            if await page.evaluate("() => document.getElementById('replyLanguage').value === 'zh'"):
                break
            await page.wait_for_timeout(100)
        await page.wait_for_timeout(200)


async def configure(page):
    await open_settings(page)
    await page.fill('#apiKey', 'sk-offline-test-not-a-real-key')
    await page.dispatch_event('#apiKey', 'change')
    await pin_legacy_content_fallbacks(page)
    await pin_legacy_reply_language(page)
    # Historical request fixtures use the saved DeepSeek off setting on both pages.
    effort = page.locator('#reasoning')
    if await effort.count() and await effort.input_value() == 'high':
        await effort.select_option('off', force=True)
        await page.wait_for_selector('#reasoning:enabled', state='attached')
    await close_dialogs(page)

async def choose_rp(page):
    if at_least(await page.title(),'v0.16.5'):
        # Creation now has a selected purpose. Older builds and imports outside that page still ask.
        await page.wait_for_function("""document.querySelector('#mzChoice[open]') ||
            document.querySelector('#app[data-ws-page=character]') ||
            [...document.querySelectorAll('dialog[open] h2')].some(h=>h.textContent==='导入前 · 缓存布局')""")
        if await page.locator('#mzChoice[open]').count():
            await page.locator('#mzChoice[open]').get_by_role('button',name='故事 / 角色扮演',exact=True).click()

CACHE_IMPORT_OPEN_V029 = "Array.from(document.querySelectorAll('dialog[open] h2')).some(h=>h.textContent==='导入前 · 缓存布局')"

def cache_import_dialog_v029(page):
    return page.locator('dialog[open]').filter(has=page.get_by_role('heading', name='导入前 · 缓存布局', exact=True))

async def accept_cache_history_v029(page):
    """Explicitly choose the byte-compatible layout in legacy import fixtures.

    This operates the production modal; it never replaces the review function,
    bypasses import validation, or changes any request/body assertion.
    """
    if not at_least(await page.title(), 'v0.29.0'):
        return False
    dialog = cache_import_dialog_v029(page)
    await dialog.wait_for(state='visible', timeout=15000)
    selector = dialog.locator('select')
    await selector.select_option('history')
    assert await selector.input_value() == 'history'
    await dialog.get_by_role('button', name='按所选布局导入', exact=True).click()
    await dialog.wait_for(state='hidden')
    return True

async def finish_cache_import_v029(page):
    """After a file import/mode choice, accept only the new cache modal if used."""
    if not at_least(await page.title(), 'v0.29.0'):
        return False
    await page.wait_for_function("() => (" + CACHE_IMPORT_OPEN_V029 + ") || document.getElementById('v016Details')?.open || document.getElementById('app').dataset.wsPage==='character'", timeout=15000)
    if await cache_import_dialog_v029(page).count():
        return await accept_cache_history_v029(page)
    return False

async def fixture_import_with_cache_v029(page, operation):
    """Keep direct bridge imports running while the actual modal is answered.

    Companion/constant-only cards can finish without a modal. Racing the actual
    import completion avoids both false waits and returning early merely because
    a previous role's page was already visible.
    """
    if not at_least(await page.title(), 'v0.29.0'):
        return await operation
    imported = asyncio.create_task(operation)
    visible = asyncio.create_task(cache_import_dialog_v029(page).wait_for(state='visible', timeout=15000))
    try:
        done, _ = await asyncio.wait({imported, visible}, return_when=asyncio.FIRST_COMPLETED)
        if imported not in done:
            await visible  # Surface a missing/unresponsive modal as a failure.
            await accept_cache_history_v029(page)
        return await imported
    finally:
        for task in (visible, imported):
            if not task.done():
                task.cancel()
        await asyncio.gather(visible, imported, return_exceptions=True)

async def open_history_import(page):
    title=await page.title()
    modern=at_least(title,'v0.23.0')
    # Stage 3.5a renamed the platform to "OD"; historical reference pages still show the old label.
    label=re.compile(r'^从 ChatGPT . DeepSeek . (?:Our' + r'Dream|OD) 导入聊天记录$') if modern else '导入以前的聊天'
    if version_of(title)==CURRENT_VERSION:
        label='从 ChatGPT / Claude / DeepSeek / OD 导入聊天记录'
    await page.get_by_role('button',name=label,exact=isinstance(label,str)).click()
    if modern:
        await page.locator('#importChatDialog[open]').wait_for()
        await page.wait_for_function('!window.v016?.busy?.()')

async def save_companion_fields(page, field):
    if at_least(await page.title(),'v0.23.0'):
        control=page.get_by_label(field,exact=False)
        await control.blur()
        await control.locator('..').get_by_text('已保存',exact=True).wait_for()
    else:
        await page.get_by_role('button',name='保存陪伴设置').click()

async def import_lina(page,*,start=True):
    assert CARD is not None, 'Lina test fixture directory is missing'
    if await page.locator('#wsNavItems').count():
        if not await page.locator('#wsNav').is_visible():
            await page.click('#wsChatBack')
        await page.click('#wsNavItems [data-path="create"]')
        await page.get_by_role('button',name='导入 OD 角色卡',exact=True).click()
    else:
        await page.click('#settingsBtn')
        await page.evaluate("document.getElementById('settingsODImport').click()")
    await page.set_input_files('#odFiles', [str(p) for p in sorted(CARD.iterdir()) if p.name.startswith(('01_', '02_', '03_', '04_', '05_', '06_', '07_'))])
    await page.wait_for_function("!document.getElementById('odApply').disabled")
    await page.click('#odApply')
    await choose_rp(page)
    if at_least(await page.title(),'v0.15.1'):
        await page.locator('#wsPage h1').filter(has_text='Lina').wait_for()
    else:await page.wait_for_function("document.getElementById('characterName').textContent.includes('Lina')")
    await close_dialogs(page)
    if at_least(await page.title(),'v0.15.1'):
        await page.wait_for_function("document.getElementById('app').dataset.wsPage==='character'")
        if start:await start_role_chat(page,language='zh')

async def start_role_chat(page,language=None,button=None):
    if button is None:button=page.get_by_role('button',name='开始新对话',exact=True)
    await button.click()
    dialog=page.locator('#greetingsDialog[open]')
    await page.wait_for_function("location.hash.startsWith('#/chat/') || document.getElementById('greetingsDialog')?.open")
    if await dialog.count():
        if language:
            label=dialog.locator(f'.greeting-choice[data-language="{language}"]')
            if not await dialog.locator('.greeting-choice[data-language]').count():
                label=dialog.locator('.greeting-choice').filter(has_text=' · '+language)
            if await label.count():await label.first.locator('input').check()
        else:
            # P9-B2：选择框的默认选中项现在跟着“新对话开场”设置走。没有指定语言的沿用套件锁的是
            # 改动前的行为（默认第一条），所以在真实选择框里显式选第一条。不改任何断言。
            await dialog.locator('input').first.check()
        await dialog.get_by_role('button',name='使用此开场白').click()
    await page.wait_for_function("location.hash.startsWith('#/chat/') && !document.getElementById('send').disabled")

async def open_chat_world(page):
    await page.click('#wsOptionsOpen')
    try:await page.locator('#chatWorldOpen').wait_for(state='visible',timeout=3000)
    except Exception:pass
    if await page.locator('#chatWorldOpen').is_visible():await page.locator('#chatWorldOpen').click()

async def confirm_reroll(page):
    await page.locator('#reroll').click()
    if at_least(await page.title(),'v0.20.2'):
        await page.locator('#rerollApply').click()

async def open_reroll_panel(page):
    control='#reroll' if at_least(await page.title(),'v0.20.2') else '#rerollExtra'
    await page.locator(control).click()

async def send(page, text):
    before = await page.locator('#chatContent .bubble-row').count()
    await page.fill('#messageBox', text)
    await page.click('#send')
    await page.wait_for_function("n=>document.querySelectorAll('#chatContent .bubble-row').length>=n+2 && !document.getElementById('send').disabled && !document.getElementById('streamRow')", arg=before, timeout=30000)
    assert not await page.locator('#errorDialog[open]').count(), await page.locator('#errorDialog').text_content()

async def active_chat(page):
    return await page.evaluate("""async()=>{const r=indexedDB.open('mizuki_smallpack_v06');const db=await new Promise((a,b)=>{r.onsuccess=()=>a(r.result);r.onerror=()=>b(r.error)});const meta=db.transaction('meta').objectStore('meta').get('activeId');const record=await new Promise((a,b)=>{meta.onsuccess=()=>a(meta.result);meta.onerror=()=>b(meta.error)});const q=db.transaction('chats').objectStore('chats').get(record?.value);const chat=await new Promise((a,b)=>{q.onsuccess=()=>a(q.result);q.onerror=()=>b(q.error)});db.close();return chat}""")

async def hud_values(page):
    return await page.evaluate("[...document.querySelectorAll('#trackerHUDFields .tracker-field')].map(f=>f.dataset.key+'='+(f.querySelector('input,select,textarea')?.value??f.querySelector('.tracker-value')?.textContent??'')).join(' ')")

def finish_report(name, tests, error=None):
    version = version_of(APP.read_text())
    data = {'version':version,'suite':name,'artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),'scope':'Real Chromium via Playwright, actual DOM and IndexedDB; model HTTP responses supplied by offline route mocks. No real API, Windows launcher or real phone tested.','tests':tests,'passed':len(tests),'failed':int(error is not None),'error':error}
    (REPORTS / f'{name}.json').write_text(json.dumps(data, ensure_ascii=False, indent=2))
    print(json.dumps(data, ensure_ascii=False, indent=2))

async def install_dialog_answers(page, reject=None, prompt_value='合成测试线路'):
    """Use actual app buttons for v022 replacements; retain browser-native handling on old references.

    The narrow title filter leaves mode selection, photo and other purpose-built
    review dialogs under each test's explicit control. New dialog-specific tests
    deliberately do not install this responder.
    """
    reject = reject or (lambda: False)
    page.mizuki_app_dialog_answers=[]
    async def responder():
        while not page.is_closed():
            try:
                dialog=page.locator('#mzChoice[open]')
                if await dialog.count():
                    title=await dialog.locator('#mzChoiceTitle').text_content()
                    if title in ('确认操作','输入内容','编辑世界事件'):
                        text=await dialog.locator('#mzChoiceText').text_content()
                        refused=bool(reject())
                        field=dialog.locator('#mzChoiceInput')
                        if not refused and await field.count() and await field.is_visible():
                            await field.fill(prompt_value)
                        await dialog.locator('#mzChoiceActions button[value="'+('cancel' if refused else 'yes')+'"]').click(timeout=1500)
                        page.mizuki_app_dialog_answers.append({'text':text,'accepted':not refused})
            except Exception:
                if page.is_closed():break
            await asyncio.sleep(.02)
    task=asyncio.create_task(responder())
    page.on('close',lambda _:task.cancel())
    page.mizuki_app_dialog_task=task
    return task

async def open_more(scope):
    """Follow the v0.24 advanced-menu layer, preserving the original interaction assertions."""
    more=scope.locator('.menu-more-v024')
    popover=scope.locator('.message-actions[popover]')
    if await popover.count():
        await popover.first.wait_for(state='visible')
    if await more.count() and await more.first.is_visible() and not await more.first.evaluate('(e)=>e.open'):
        await more.first.locator('summary').first.click()
