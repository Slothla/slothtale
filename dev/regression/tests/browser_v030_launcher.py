"""O4 hard gate 2: the macOS / Linux launcher serves a page the real app accepts.

packaging/launcher/local_server.py serves the page via Chromium’s fixed origin
http://127.0.0.1:18771 and serves the unmodified build. Headless Chromium then
checks, in the real application page:
  1. positive control - the app starts and its script sandbox reaches "running",
     which needs the loader's Connection-Allowlist header and the ?probe route;
  2. negative control - an otherwise identical server copy without that header
     makes the same sandbox request end in "blocked".
Nothing is mocked and no model request is made. Synthetic content only.
`--test-port 0` is used only so the launcher does not open a desktop browser.
"""
import asyncio
import os
import shutil
import sys
import tempfile
from pathlib import Path

PROJECT = Path(__file__).resolve().parents[3]
if len(sys.argv) > 1:
    os.environ['MIZUKI_HTML'] = str(Path(sys.argv[1]).resolve())
os.environ.setdefault('MIZUKI_HTML', str(PROJECT / 'build/local/index.html'))

from playwright.async_api import async_playwright
from browser_common import USAGE_ACCEPTED, APP, finish_report, ready
from browser_v026_support import ENHANCED_ARGS
from browser_launcher_process import ORIGIN, launcher_process, mapped_launcher_origin

LAUNCHER = PROJECT / 'packaging/launcher/local_server.py'
HEADER_LINE = "        rows.append('Connection-Allowlist: ()')\n"
SANDBOX = '''async()=>{
  const box=document.createElement('div');document.body.append(box);
  const loader=await fetch('sandbox-v026?mizuki-network-probe=1',{cache:'no-store'});
  const controller=MizukiSandboxV026.create({container:box,html:'<p>Lina 合成沙箱页面</p>',
    scripts:[{code:'Mizuki.getUserName()'}],plugins:[],permissions:{run:true},messageId:'o4-launcher-synthetic',
    dispatch:async()=>'Lina'});
  const result=await controller.ready,logs=controller.getLogs();
  controller.destroy('O4 launcher check finished');box.remove();
  return {state:result.state,reason:result.reason,logs,origin:location.origin,
    loaderStatus:loader.status,allowlist:loader.headers.get('Connection-Allowlist'),
    blockedPage:!document.getElementById('app')||document.getElementById('app').inert};
}'''


def make_folder(parent, name, strip_header):
    folder = Path(parent) / name
    folder.mkdir()
    shutil.copyfile(APP, folder / 'index.html')
    shutil.copyfile(APP.parent / 'sandbox-v026.html', folder / 'sandbox-v026.html')
    source = LAUNCHER.read_text(encoding='utf-8')
    if strip_header:
        assert source.count(HEADER_LINE) == 1, 'launcher source changed; update the negative control'
        source = source.replace(HEADER_LINE, '')
    (folder / 'local_server.py').write_text(source, encoding='utf-8')
    return folder


async def visit(browser):
    # Same context options as browser_v026_support.init_v026. Do not add service_workers='block':
    # Playwright's own blocker script then throws inside the sandboxed frames.
    context = await browser.new_context(viewport={'width': 1366, 'height': 860})
    try:
        await context.add_init_script(USAGE_ACCEPTED)
        page = await context.new_page()
        page.set_default_timeout(20000)
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        response = await page.goto(ORIGIN + '/')
        headers = response.headers
        assert response.status == 200 and headers.get('cross-origin-resource-policy') == 'same-origin', headers
        assert 'connection-allowlist' not in headers, headers
        await ready(page)
        result = await page.evaluate(SANDBOX)
        assert not errors, errors
        return result
    finally:
        await context.close()


async def main():
    checks = []
    try:
        with tempfile.TemporaryDirectory(prefix='o4-launcher-browser-') as temp:
            async with async_playwright() as playwright:
                executable = os.environ.get('MIZUKI_CHROME')
                browser_options = {'executable_path': executable} if executable else {}

                async def visit_test_server(name, strip_header):
                    folder = make_folder(temp, name, strip_header)
                    with launcher_process(folder) as (_, target, _log), mapped_launcher_origin(target) as mapping:
                        browser = await playwright.chromium.launch(
                            headless=True, args=[*ENHANCED_ARGS, mapping], **browser_options)
                        try:
                            return await visit(browser)
                        finally:
                            await browser.close()

                good = await visit_test_server('树懒 正对照', False)
                assert good['origin'] == ORIGIN and not good['blockedPage'], good
                assert good['loaderStatus'] == 200 and good['allowlist'] == '()', good
                assert good['state'] == 'running', good
                checks.append('随机端口提供未改动的构建：页面仍使用固定来源，loader 保留 Connection-Allowlist: ()，沙箱进入 running')

                bad = await visit_test_server('树懒 反对照', True)
                assert bad['origin'] == ORIGIN and not bad['blockedPage'], bad
                assert bad['loaderStatus'] == 200 and bad['allowlist'] is None, bad
                assert bad['state'] == 'blocked' and '网络隔离响应头' in bad['reason'], bad
                checks.append('去掉 Connection-Allowlist 的服务器副本：应用仍能打开，同一沙箱请求被拒绝（blocked：' + bad['reason'] + '）')
        finish_report('browser_v030_launcher', checks)
    except Exception as error:
        finish_report('browser_v030_launcher', checks, repr(error))
        raise


if __name__ == '__main__':
    asyncio.run(main())
