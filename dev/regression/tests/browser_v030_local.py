"""Exercise the local profile without a site or model service in real Chromium."""

import asyncio

import hashlib

import json

import os

from pathlib import Path

from urllib.parse import urlsplit

from playwright.async_api import expect

from browser_common import BrowserSession, REPORTS, open_settings, ready

from test_version import version_of

ROOT = Path(__file__).resolve().parents[3]

LOCAL = ROOT / 'build/local/index.html'

APP = Path(os.environ.get('MIZUKI_HTML', LOCAL)).resolve()

FORBIDDEN_TEXT = ('小站', '云端')

API_PATHS = ('/chats', '/cards', '/companion', '/library', '/admin', '/me')

API_ROUTES = API_PATHS + tuple('/api' + path for path in API_PATHS)

async def check_visible(page):
    visible = await page.locator('body').inner_text()
    assert all(word not in visible for word in FORBIDDEN_TEXT), page.url

async def create_role(page, name, purpose):
    await page.locator('#wsNavItems [data-path="create"]').click()
    await page.locator('.creation-purpose-card').filter(has_text=purpose).click()
    await page.locator('#wsPage').get_by_label('角色名字', exact=True).fill(name)
    await page.get_by_role('button', name='新建空白角色', exact=True).click()
    await expect(page.locator('#wsPage h1')).to_have_text(name)
    return urlsplit(page.url).fragment

def finish_report(checks, requests, api_requests, unexpected, errors, failure=None):
    data = APP.read_bytes()
    report = {
        'version': version_of(data.decode('utf-8')),
        'suite': 'browser_v030_local',
        'artifact_sha256': hashlib.sha256(data).hexdigest(),
        'scope': 'Chromium / Playwright, 390 px, static release files served by Playwright routing',
        'tests': checks,
        'passed': len(checks),
        'failed': int(failure is not None),
        'error': failure,
        'same_origin_requests': requests,
        'same_origin_api_requests': api_requests,
        'unexpected_same_origin_requests': unexpected,
        'console_errors': errors,
    }
    rendered = json.dumps(report, ensure_ascii=False, indent=2)
    (REPORTS / 'browser_v030_local.json').write_text(rendered + '\n', encoding='utf-8')
    print(rendered)

async def main():
    checks = []
    requests = []
    api_requests = []
    unexpected = []
    errors = []
    try:
        async with BrowserSession(listen=False) as server:
            context = await server.browser.new_context(
                service_workers='block', viewport={'width': 390, 'height': 844})
            origin = urlsplit(server.origin)
            document = server.origin + '/index.html'
            static = {
                '/sandbox-v026.html': APP.with_name('sandbox-v026.html'),
            }
            static.update({f'/{path.relative_to(APP.parent).as_posix()}': path
                           for path in (APP.parent / 'plugins').rglob('*') if path.is_file()})

            async def intercept(route):
                url = urlsplit(route.request.url)
                if (url.scheme, url.netloc) == (origin.scheme, origin.netloc):
                    method = route.request.method
                    target = f'{url.path}?{url.query}' if url.query else url.path
                    request = f'{method} {target}'
                    if method == 'GET' and not url.query:
                        if url.path == '/index.html' and route.request.resource_type == 'document':
                            await route.fulfill(path=APP, content_type='text/html; charset=UTF-8')
                            return
                        if url.path in static:
                            requests.append(request)
                            await route.fulfill(path=static[url.path])
                            return
                    if any(target == path or target.startswith((path + '/', path + '?'))
                           for path in API_ROUTES):
                        api_requests.append(request)
                    requests.append(request)
                    unexpected.append(request)
                await route.abort()

            await context.route('**/*', intercept)
            page = await context.new_page()
            page.on('pageerror', lambda error: errors.append(str(error)))
            page.on('console', lambda message: errors.append(message.text) if message.type == 'error' else None)
            await page.goto(document)
            await ready(page)
            await open_settings(page)
            await expect(page.locator('#wsSettingsPage')).to_be_visible()
            await check_visible(page)

            name = 'Lina 合成本地回归'
            path = await create_role(page, name, '人机陪伴')
            await create_role(page, 'Lina 合成合并目标', '角色扮演')
            await page.locator('#wsNavItems [data-path="chats"]').click()
            await page.get_by_role('button', name='新建对话', exact=True).click()
            picker = page.locator('#wsChatPick')
            await expect(picker).to_be_visible()
            await picker.get_by_label('角色').select_option(label=name)
            await picker.get_by_role('button', name='开始对话', exact=True).click()
            await expect(page.locator('#composerWrap')).to_be_visible()
            await check_visible(page)

            await page.locator('#wsChatBack').click()
            await page.locator('#wsNavItems [data-path="characters"]').click()
            await expect(page.locator('#wsPage h1')).to_have_text('我的角色')
            await page.locator('#wsPage .ws-tabs').get_by_role('button', name='陪伴', exact=True).click()
            await check_visible(page)
            card = page.locator('.ws-role-card').filter(has_text=name)
            await card.locator('.ws-card-main').click()
            await expect(page.locator('#wsPage h1')).to_have_text(name)
            assert urlsplit(page.url).fragment == path
            await check_visible(page)
            await page.get_by_role('button', name='记忆档案', exact=True).click()
            await expect(page.get_by_role('heading', name='关系说明', exact=True)).to_be_visible()
            await check_visible(page)

            await page.locator('#wsNavItems [data-path="characters"]').click()
            await card.locator('summary').click()
            await card.get_by_role('button', name='合并到……', exact=True).click()
            merge = page.locator('dialog.role-merge-v028')
            await expect(merge).to_be_visible()
            await expect(merge).to_contain_text('段本机对话')
            await check_visible(page)
            await merge.get_by_role('button', name='取消', exact=True).click()
            await expect(merge).to_be_hidden()
            assert not api_requests, api_requests
            assert not unexpected, unexpected
            assert not errors, errors
            checks.append('设置、新建对话、角色工作区、记忆档案及合并对话框均无同源接口请求、控制台错误或站点字样')

            # Check both plugin entry points from Settings, including the manual catalog.
            await open_settings(page)
            await page.locator('#tavernHubV027 > summary').click()
            await page.get_by_role('button', name='一键安装兼容插件').click()
            await expect(page.locator('#toast')).to_contain_text('从文件导入插件')
            assert 'GET /plugins/plugins.json' not in requests, requests
            assert not api_requests, api_requests
            assert not unexpected, unexpected
            checks.append('一键安装在无站点配置时提示从文件导入，未获取站点插件清单')

            scripts = page.locator('#scriptGlobalV026')
            await scripts.locator(':scope > summary').click()
            catalog = scripts.locator('details').filter(
                has=page.get_by_text('站点提供的插件', exact=True))
            await catalog.locator('summary').click()
            manifest = json.loads((ROOT / 'plugins-v026/plugins.json').read_text(encoding='utf-8'))
            rows = catalog.locator('.script-entry-v026')
            await expect(rows).to_have_count(len(manifest['plugins']))
            for plugin in manifest['plugins']:
                label = f"{plugin['name']} {plugin['version']}"
                await expect(rows.get_by_text(label, exact=True)).to_be_visible()
            assert 'GET /plugins/plugins.json' in requests, requests
            assert not api_requests, api_requests
            assert not unexpected, unexpected
            assert not errors, errors
            checks.append(f"手动展开清单后列出全部 {len(manifest['plugins'])} 个本地插件，同源接口请求和控制台错误均为 0")
        finish_report(checks, requests, api_requests, unexpected, errors)
    except BaseException as error:
        finish_report(checks, requests, api_requests, unexpected, errors, str(error))
        raise

if __name__ == '__main__':
    asyncio.run(main())
