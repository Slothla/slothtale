"""Headless Chromium, synthetic IDs and a loopback OpenAI-compatible service."""
import asyncio
import json
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from playwright.async_api import expect
from browser_common import REPORTS, BrowserSession, finish_report, open_settings

FLASH = 'deepseek/deepseek-v4.1-flash-1214'
OLD = 'deepseek/deepseek-v4.1-flash-1017'
ROUTER = 'https://openrouter.ai/api/v1/models'


class Models(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def reply(self, status, payload=None):
        self.send_response(status)
        if self.path != '/blocked/models':
            self.send_header('Access-Control-Allow-Origin', '*')
            self.send_header('Access-Control-Allow-Headers', 'authorization')
            self.send_header('Access-Control-Allow-Methods', 'GET')
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        if payload:
            self.wfile.write(json.dumps(payload).encode())

    def do_OPTIONS(self):
        self.reply(204)

    def do_GET(self):
        auth = self.headers.get('Authorization') == 'Bearer ' + self.server.fake
        self.server.calls.append((self.path, auth))
        if not auth:
            return self.reply(401, {'message': self.headers.get('Authorization')})
        if self.path != '/v1/models':
            return self.reply(404)
        self.reply(200, {'data': [{'id': 'lina/synthetic-one', 'debug': self.server.fake},
                                  {'id': 'lina/synthetic-two'}, {'id': 'lina/synthetic-one'},
                                  {'id': self.server.fake}, {'id': None}]})


async def check(server, api, checks):
    base = f'http://127.0.0.1:{api.server_port}'
    page = await server.browser.new_page(viewport={'width': 1280, 'height': 850})
    page.set_default_timeout(10000)
    logs, errors, urls, router_auth = [], [], [], []
    page.on('console', lambda msg: logs.append(msg.text))
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.on('request', lambda request: urls.append(request.url))

    async def router(route):
        router_auth.append('authorization' in route.request.headers)
        await route.fulfill(headers={'Access-Control-Allow-Origin': '*'}, json={'data': [
            {'id': FLASH, 'context_length': 1048576, 'pricing': {'prompt': '0.00000015', 'completion': '0.0000006'}},
            {'id': OLD}, {'id': 'lina/synthetic-search'}]})

    await page.goto(server.origin)
    dialog = page.locator('dialog.model-list[open]')
    status = dialog.get_by_role('status')
    choices = dialog.locator('.model-list-results button')

    async def idle():
        await expect(page.locator('#provider')).to_be_enabled()

    async def select(field, value):
        await idle()
        await page.select_option('#'+field, value)
        await idle()

    async def fill(field, value):
        await idle()
        await page.fill('#'+field, value)
        await page.locator('#'+field).blur()
        await idle()

    async def show(field, expected):
        await idle()
        await page.locator('#'+field+' + .model-list-open').click()
        await expect(status).to_contain_text(expected)

    async def close():
        await dialog.get_by_text('关闭', exact=True).click()
        await expect(dialog).to_have_count(0)

    await page.locator('#setupBody button').filter(has_text='其他兼容接口').click()
    await page.click('#setupNext')
    await fill('setupBase', base+'/v1/chat/completions')
    await fill('setupKey', api.fake)
    await show('setupModel', '找到 2 个')
    assert api.calls == [('/v1/models', True)]
    await dialog.get_by_role('searchbox').fill('TWO')
    await expect(choices).to_have_count(1)
    await choices.click()
    await expect(page.locator('#setupModel')).to_have_value('lina/synthetic-two')
    await fill('setupBase', base+'/different')
    await show('setupModel', '接口地址已变更')
    assert len(api.calls) == 1
    await close()
    await page.click('#setupLater')
    await idle()
    await open_settings(page)
    checks.append('引导页完整地址、鉴权、去重、搜索选中和旧 Key 地址隔离')

    await select('provider', 'custom')
    await fill('customBaseUrl', base+'/v1/')
    await fill('apiKey', api.fake)
    await fill('customModel', 'lina/manual')
    await show('customModel', '找到 2 个')
    await close()
    # 引导、自动检查和两次手动获取各一次，改模型复用内存中的检查结果。
    await show('customModel', '找到 2 个')
    assert api.calls == [('/v1/models', True)] * 4
    await dialog.get_by_text('刷新', exact=True).click()
    await expect(status).to_have_text('找到 2 个模型')
    assert api.calls == [('/v1/models', True)] * 5
    await expect(page.locator('#customModel')).to_have_value('lina/manual')
    assert api.fake not in await page.evaluate('JSON.stringify([localStorage,sessionStorage])')
    await choices.first.click()
    await expect(page.locator('#customModel')).to_have_value('lina/synthetic-one')
    await expect(page.locator('#customImageInput')).not_to_be_checked()
    await page.click('#basicMenu [value=aux]')
    await select('auxPreset', '__custom')
    await show('auxModel', '找到 2 个')
    assert api.calls == [('/v1/models', True)] * 6
    await choices.last.click()
    await expect(page.locator('#auxEffective')).to_contain_text('lina/synthetic-two')
    checks.append('自定义主模型和辅助模型共用自动检查缓存，手动获取和刷新重新请求，未选中时保留原值和图片设置')

    await page.evaluate('''() => {
        const name = Object.keys(localStorage).find(k=>k.startsWith('sloth-model-list:'));
        const entry = JSON.parse(localStorage[name]);
        entry.at -= 24*60*60*1000;
        localStorage[name] = JSON.stringify(entry);
    }''')
    await page.click('#basicMenu [value=model]')
    await show('customModel', '找到 2 个')
    assert api.calls == [('/v1/models', True)] * 7
    await close()
    await fill('apiKey', api.fake+'-invalid')
    await show('customModel', 'Key 无效')
    assert api.calls[-1] == ('/v1/models', False)
    await close()
    for path, error in [('missing', '不支持 /models'), ('blocked', '跨域')]:
        await fill('customBaseUrl', base+'/'+path)
        await fill('apiKey', api.fake)
        await show('customModel', error)
        await close()
        await fill('customModel', 'lina/manual-'+path)
        await expect(page.locator('#customModel')).to_have_value('lina/manual-'+path)
    assert api.calls[-1] == ('/missing/models', True)
    checks.append('缓存到期及更换 Key 重新获取，401、404、跨域预检被拦分别提示，失败后可手填')

    await page.route(ROUTER, router)
    await select('provider', 'deepseek')
    await expect(page.locator('#modelPreset option:checked')).to_have_text('DeepSeek Flash（官方当前版本）')
    await expect(page.locator('#modelPresetHelp')).to_contain_text('别名会自动指向官方最新 Flash')
    await select('provider', 'openrouter')
    await expect(page.locator('#modelPreset')).to_have_value(FLASH)
    await select('modelPreset', OLD)
    await expect(page.locator('#modelPresetHelp')).to_contain_text('旧版')
    await select('provider', 'deepseek')
    await select('provider', 'openrouter')
    await expect(page.locator('#modelPreset')).to_have_value(OLD)
    await fill('apiKey', api.fake)
    await select('modelPreset', '__custom')
    await show('model', '找到 3 个')
    await expect(choices.first).to_contain_text('1,048,576')
    await expect(choices.first).to_contain_text('$0.15')
    await page.screenshot(path=REPORTS/'model_list_desktop.png', animations='disabled')
    await close()
    await expect(page.locator('#model')).to_have_value(OLD)
    await select('webHelperPreset', 'custom')
    await page.set_viewport_size({'width': 390, 'height': 844})
    await show('webHelperCustom', '本机缓存')
    await dialog.get_by_role('searchbox').fill('flash')
    await expect(choices).to_have_count(2)
    assert await dialog.evaluate('d=>d.scrollWidth<=d.clientWidth && d.getBoundingClientRect().right<=innerWidth')
    await page.screenshot(path=REPORTS/'model_list_390.png', animations='disabled')
    await dialog.get_by_role('searchbox').fill('search')
    await choices.click()
    await expect(page.locator('#webHelperCustom')).to_have_value('lina/synthetic-search')
    await page.evaluate("document.querySelectorAll('details').forEach(d=>d.open=true)")
    await page.click('#basicMenu [value=aux]')
    before = len(router_auth)
    await show('trackerModel', '找到 3 个')
    assert len(router_auth) == before + 1
    await choices.first.click()
    await expect(page.locator('#trackerModel')).to_have_value(FLASH)
    await select('worldProvider', 'custom')
    await show('worldModel', '跨域')
    await close()
    await select('worldProvider', 'openrouter')
    before = len(router_auth)
    await show('worldModel', '找到 3 个')
    assert len(router_auth) == before + 1
    await choices.last.click()
    await expect(page.locator('#worldModel')).to_have_value('lina/synthetic-search')
    assert router_auth and not any(router_auth)
    checks.append('官方别名、OpenRouter 1214 默认和 1017 保留，主模型、联网助手、追踪器及独立世界模型按服务商选取')
    stored = await page.evaluate('JSON.stringify([localStorage,sessionStorage])')
    assert 'lina/synthetic-search' in stored
    assert api.fake not in stored and api.fake not in str(logs+urls+errors)
    assert not errors, errors
    checks.append('公开列表无鉴权，Key 及服务端回显未进入 URL、缓存或控制台')


async def main():
    checks, error = [], None
    with ThreadingHTTPServer(('127.0.0.1', 0), Models) as api:
        api.calls, api.fake = [], 'synthetic-'+uuid.uuid4().hex
        threading.Thread(target=api.serve_forever, daemon=True).start()
        try:
            async with BrowserSession() as server:
                await check(server, api, checks)
        except Exception as exc:
            error = type(exc).__name__
            raise
        finally:
            api.shutdown()
            finish_report('browser_v029_model_list', checks, error)


if __name__ == '__main__':
    asyncio.run(main())
