"""Exercise the public GitHub settings in Chromium against the loopback Git Data fixture."""
import argparse
import json
import os
import re
import runpy
import shutil
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
existing = runpy.run_path(str(HERE / 'github-browser.py'))
ORIGIN, API, BRIDGE = (existing[key] for key in ('ORIGIN', 'API', 'BRIDGE'))
erase = existing['erase']
mock = runpy.run_path(str(HERE / 'mock_github.py'))
TOKENS = ('synthetic-ui-first-pat', 'synthetic-ui-replacement-pat', 'synthetic-ui-invalid pat')


def run(html_path, screenshots):
    html = html_path.read_text(encoding='utf-8')
    assert html.count('\nstart();') == 1 and 'function syncGithubRenderSettingsV030' in html
    bridge = BRIDGE + """
Object.assign(ghTest, {
    barrier:()=>syncGithubBarrier(syncGithubConfigV030()),
    workspaceReady:()=>wsReady&&!document.body.hasAttribute('data-opening'),
    allowPrivateCard,
    renderWorkspace:wsRender,
    savedPreferences:()=>JSON.parse(localStorage.getItem('mizuki.site.'+mzMe.email))
});
"""
    html = html.replace('\nstart();', '\n' + bridge + '\nstart();')
    lina = json.loads((ROOT / 'dev/regression/测试卡/v028_synthetic/Lina_Shared_CCv2.json').read_text(encoding='utf-8'))
    screenshots.mkdir(parents=True, exist_ok=True)
    violations, github = [], []
    failure = None
    with ThreadingHTTPServer(('127.0.0.1', 0), mock['Handler']) as server, sync_playwright() as pw:
        server.state = mock['Fixture']()
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        loopback = f'http://127.0.0.1:{server.server_port}' + mock['PREFIX']
        browser = pw.chromium.launch(executable_path=os.environ.get('MIZUKI_CHROME') or shutil.which('chromium'),
                                     args=['--no-sandbox'])
        context = browser.new_context(service_workers='block', viewport={'width': 1280, 'height': 900})
        context.add_init_script("if(window.top===window){localStorage.setItem('sloth-usage-notice','1')}")
        page = context.new_page()
        page.set_default_timeout(15000)
        page_errors = []
        page.on('pageerror', lambda error: page_errors.append(str(error)))

        def intercept(route):
            req = route.request
            headers = dict(req.all_headers())
            auth = headers.pop('authorization', None)
            is_github = req.url == API or req.url.startswith(API + '/')
            if (any(pat in req.url or pat in (req.post_data or '') or any(pat in v for v in headers.values())
                    for pat in TOKENS)
                    or (is_github and auth not in {'Bearer ' + pat for pat in TOKENS[:2]})
                    or (not is_github and auth is not None)
                    or urlsplit(req.url).path.startswith('/api/')):
                violations.append('unexpected credential destination or site request')
                return route.abort()
            if is_github:
                token_id = TOKENS.index(auth.removeprefix('Bearer '))
                github.append((req.method, token_id))
                forwarded = {'Accept': headers['accept'], 'Content-Type': 'application/json'}
                if failure and token_id == 1:
                    if failure == 'network':
                        return route.abort('internetdisconnected')
                    forwarded['X-Mock-Scenario'] = failure
                response = route.fetch(url=loopback + req.url[len(API):], headers=forwarded, max_redirects=0)
                return route.fulfill(response=response)
            if req.url == ORIGIN + '/':
                return route.fulfill(content_type='text/html; charset=utf-8', body=html)
            return route.abort()

        context.route('**/*', intercept)
        settings = page.locator('#wsSiteSettings')
        panel = settings.locator('#syncGithubSettings')
        dialog = page.locator('#mzChoice')
        status = panel.get_by_role('status')
        error = panel.get_by_role('alert')
        passwords = panel.locator('input[type=password]')

        def open_settings():
            page.wait_for_function('window.ghTest?.ready && ghTest.workspaceReady()')
            setup = page.locator('#setupDialog')
            if setup.is_visible():
                page.locator('#setupLater').click()
                expect(setup).to_be_hidden()
            if not settings.is_visible():
                expect(setup).to_be_hidden()
                page.locator('#wsNavItems [data-path=settings]').click()
            expect(settings).to_be_visible()

        def clean():
            assert page.evaluate("""pats=>{
                const surfaces=[document.body.textContent,JSON.stringify(localStorage),
                    ...Array.from(document.querySelectorAll('input'),el=>el.value)];
                return !surfaces.some(s=>pats.some(pat=>s.includes(pat)));
            }""", list(TOKENS))
            assert passwords.evaluate_all('inputs=>inputs.every(input=>!input.value && !input.hasAttribute("value"))')
            assert not page.locator('meta[name=mizuki-site]').count()
            for element_id in ('mzSiteBtn', 'mzSiteSettings', 'wsExport'):
                expect(page.locator('#' + element_id)).to_be_hidden()

        def remember_private_in_chat():
            check = page.locator('#mzAutoPrivate')
            check.uncheck()
            page.locator('#wsNavItems [data-path=chats]').click()
            expect(settings).to_be_hidden()
            page.evaluate('() => { void ghTest.allowPrivateCard(); }')
            expect(dialog).to_contain_text('上传角色卡')
            expect(dialog).to_contain_text('这张卡会一起上传，否则另一台设备打不开这段对话。')
            dialog.get_by_role('checkbox').check()
            dialog.get_by_role('button', name='上传并发送').click()
            expect(dialog).to_be_hidden()
            page.wait_for_function('ghTest.savedPreferences()?.autoPrivate === true')
            open_settings()
            expect(check).to_be_checked()

        def capture(state):
            clean()
            expect(page.locator('#toast')).to_be_hidden()
            for width in (390, 1280):
                page.set_viewport_size({'width': width, 'height': 900})
                assert settings.evaluate('el=>el.scrollWidth <= el.clientWidth + 1')
                path = str(screenshots / f'{state}-{width}.png')
                if state in ('paused', 'readonly'):
                    settings.evaluate('el=>el.scrollIntoView({block:"start"})')
                    expect(status).to_be_in_viewport()
                    expect(nav_settings).to_be_in_viewport()
                    page.screenshot(path=path, animations='disabled')
                else:
                    settings.screenshot(path=path, animations='disabled')

        nav_settings = page.locator('#wsNavItems [data-path=settings]')
        status_classes = re.compile(r'\bsync-state-(?:paused|readonly)\b')

        def check_status_color(state):
            state_class = f'sync-state-{state}'
            expect(status).to_have_class(state_class)
            if state == 'ready':
                expect(nav_settings).not_to_have_class(status_classes)
                assert nav_settings.evaluate("el=>getComputedStyle(el,'::after').content") == 'none'
                return
            expect(nav_settings).to_have_class(state_class)
            color = status.evaluate('el=>getComputedStyle(el).color')
            dot = nav_settings.evaluate("""el=>{
                const dot=getComputedStyle(el,'::after');
                return [dot.backgroundColor,parseFloat(dot.width),parseFloat(dot.height)];
            }""")
            assert dot[0] == color and dot[1] > 0 and dot[2] > 0, dot

        try:
            page.goto(ORIGIN + '/#/settings')
            open_settings()
            expect(settings.get_by_role('heading', name='GitHub 同步')).to_be_visible()
            expect(passwords).to_have_attribute('autocomplete', 'off')
            expect(nav_settings).not_to_have_class(status_classes)
            expect(panel.get_by_text('聊天记录很多（尤其是长期陪伴）时，仓库会很快变大，同步也会变慢。数据量大时建议改用其他存储方式。',
                                     exact=True)).to_be_visible()
            capture('unbound')
            repository = panel.get_by_text('仓库', exact=True).locator('..').get_by_role('textbox')
            bind = panel.get_by_role('button', name='绑定', exact=True)
            repository.fill('synthetic/..')
            passwords.fill(TOKENS[0])
            bind.click()
            expect(error).to_contain_text('完整的 GitHub 仓库链接')
            repository.fill('https://github.com/synthetic/sync')
            passwords.fill(TOKENS[2])
            bind.click()
            expect(error).to_have_text('令牌里有空格、中文或不可见字符，请重新复制。')
            clean()
            assert not github

            init = panel.get_by_role('checkbox', name='这是第一次用来同步的新仓库，帮我初始化同步目录')
            submit = panel.locator('form button[type=submit]')
            expect(panel.get_by_text(
                '仓库里已有同步目录时会直接沿用，不会覆盖；仓库里其他文件不受影响。',
                exact=True)).to_be_visible()
            passwords.fill(TOKENS[0])
            bind.click()
            expect(error).to_contain_text('这是用于同步的新仓库')
            expect(bind).to_be_enabled()
            checked_repo = len(github)

            init.check()
            passwords.fill(' ' + TOKENS[0] + ' ')
            bind.click()
            expect(dialog).to_contain_text('mizuki-sync/')
            expect(submit).to_have_text('绑定中…')
            expect(submit).to_be_disabled()
            clean()
            dialog.get_by_role('button', name='取消', exact=True).click()
            expect(dialog).to_be_hidden()
            expect(bind).to_be_enabled()
            assert len(github) == checked_repo
            repository.fill('synthetic/sync')
            passwords.fill(TOKENS[0])
            bind.click()
            with page.expect_navigation():
                dialog.get_by_role('button', name='初始化并绑定').click()
            open_settings()
            expect(status).to_have_text('就绪')
            check_status_color('ready')
            expect(panel.get_by_text('synthetic/sync', exact=True)).to_be_visible()
            expect(page.locator('#wsDefault')).to_be_visible()
            expect(page.locator('#mzAutoPrivate')).to_be_visible()
            expect(settings.get_by_role('checkbox', name='以后自动上传对应角色卡')).to_be_visible()
            page.locator('#wsDefault').select_option('cloud')
            expect(dialog).to_contain_text('你自己的 GitHub 私有仓库')
            page.evaluate("""async () => {
                window.dispatchEvent(new Event('mizuki-sync-status'));
                await ghTest.renderWorkspace();
            }""")
            dialog.get_by_role('button', name='同意并继续').click()
            page.wait_for_function('ghTest.savedPreferences()?.consent === true')
            saved = page.evaluate('ghTest.savedPreferences()')
            assert saved.get('defaultCloud') is True, f"saved defaultCloud: {saved.get('defaultCloud')!r}"
            expect(page.locator('#wsDefault')).to_have_value('cloud')
            page.locator('#mzAutoPrivate').check()
            capture('ready')

            replace = panel.get_by_role('button', name='更换令牌')
            replace.click()
            passwords.fill(TOKENS[1])
            save = panel.get_by_role('button', name='保存新令牌')
            failure = 'unauthorized'
            save.click()
            expect(error).to_contain_text('请检查令牌是否已过期')
            clean()
            failure = None
            writes = sum(method in ('POST', 'PATCH') for method, _ in github)
            passwords.fill(TOKENS[1])
            with page.expect_navigation():
                save.click()
            open_settings()
            expect(status).to_have_text('就绪')
            assert github[-1][1] == 1
            assert writes == sum(method in ('POST', 'PATCH') for method, _ in github)
            expect(page.locator('#wsDefault')).to_have_value('cloud')
            expect(page.locator('#mzAutoPrivate')).to_be_checked()
            clean()

            remember_private_in_chat()

            sync = panel.get_by_role('button', name='立即同步')
            page.locator('#wsNavItems [data-path=chats]').click()
            expect(settings).to_be_hidden()
            page.reload()
            page.wait_for_function('window.ghTest?.ready && ghTest.workspaceReady() && ghTest.status().state === "ready"')
            expect(panel).to_have_count(0)
            context.set_offline(True)
            page.wait_for_function('!navigator.onLine')
            expect(nav_settings).to_have_class('sync-state-paused')
            open_settings()
            offline_status = '暂停 · 网络连接异常，联网后可点「立即同步」重试。'
            expect(status).to_have_text(offline_status)
            expect(sync).to_be_enabled()
            requests_before = len(github)
            sync.click()
            page.wait_for_function('ghTest.ready')
            expect(status).to_have_text(offline_status)
            assert len(github) == requests_before
            def is_github_response(response):
                return response.url.startswith(API + '/')

            with page.expect_response(is_github_response):
                context.set_offline(False)
                page.wait_for_function('navigator.onLine')
            page.wait_for_function('ghTest.ready')
            assert len(github) > requests_before
            requests_before = len(github)
            with page.expect_response(is_github_response):
                sync.click()
            expect(status).to_have_text('就绪')
            check_status_color('ready')
            page.wait_for_function('ghTest.ready')
            assert len(github) > requests_before

            failure = 'network'
            sync.click()
            expect(status).to_have_text('暂停 · 网络连接异常，联网后可点「立即同步」重试。')
            expect(sync).to_be_enabled()
            remember_private_in_chat()
            expect(status).to_have_text('暂停 · 网络连接异常，联网后可点「立即同步」重试。')
            check_status_color('paused')
            capture('paused')
            failure = None
            sync.click()
            expect(status).to_have_text('就绪')

            failure = 'limited'
            sync.click()
            expect(status).to_have_text(re.compile(r'^暂停 · GitHub 限流，约 \d{2}:\d{2} 恢复$'))
            expect(sync).to_be_disabled()
            check_status_color('paused')
            failure = None
            page.reload()
            open_settings()
            expect(status).to_have_text('就绪')

            ids = page.evaluate('raw=>ghTest.seed(raw)', lina)
            open_settings()
            erase(loopback, ids, 'objects')
            sync.click()
            expect(status).to_contain_text('只读')
            expect(status).to_contain_text('请检查远端同步文件')
            expect(panel.get_by_text(
                '同步已暂停，本机仍可继续编辑。如果你在 GitHub 网页上手动改过或删过仓库里的文件：到仓库的提交历史里撤回那次修改，再点「立即同步」。 '
                '不确定的话：点「以远端为准重建」，可先核验远端，现有映射和本机内容都会保留。 '
                '也可以先查看缺失清单核对仓库文件与本机副本。',
                exact=True)).to_be_visible()
            check_status_color('readonly')
            expect(sync).to_be_disabled()
            rebuild = panel.get_by_role('button', name='以远端为准重建')
            expect(rebuild).to_be_visible()
            inspect = panel.get_by_role('button', name='查看缺失清单')
            expect(inspect).to_be_visible()
            expect(panel.get_by_role('button', name=re.compile('写回|仅本机'))).to_have_count(0)
            context.set_offline(True)
            page.wait_for_function('!navigator.onLine')
            expect(status).to_contain_text('只读')
            expect(sync).to_be_disabled()
            context.set_offline(False)
            page.wait_for_function('navigator.onLine')
            capture('readonly')

            page.locator('#wsNavItems [data-path=chats]').click()
            expect(settings).to_be_hidden()
            page.reload()
            page.wait_for_function('window.ghTest?.ready && ghTest.workspaceReady()')
            expect(settings).to_be_hidden()
            expect(nav_settings).to_have_class('sync-state-readonly')
            expect(nav_settings).to_be_visible()
            assert nav_settings.evaluate("el=>getComputedStyle(el,'::after').content") != 'none'
            open_settings()

            barrier_before = page.evaluate('ghTest.barrier()')
            assert barrier_before['phase'] == 'blocked'
            rebuild.click()
            expect(dialog).to_contain_text('仅本机')
            dialog.get_by_role('button', name='继续').click()
            expect(dialog).to_contain_text('再次确认重建')
            dialog.get_by_role('button', name='取消', exact=True).click()
            expect(dialog).to_be_hidden()
            expect(status).to_contain_text('只读')
            assert page.evaluate('ghTest.barrier()') == barrier_before
            assert page.evaluate('id=>ghTest.mapped(id)', ids['chat'])
            expect(sync).to_be_disabled()

            before = len(github)
            inspect.click()
            result = panel.locator('section')
            expect(result).to_contain_text('本次仓库结构检查完成')
            expect(result).to_contain_text('缺少描述')
            expect(result).to_contain_text('本机副本：')
            for width in (390, 1280):
                page.set_viewport_size({'width':width, 'height':900})
                assert panel.evaluate('el=>el.scrollWidth <= el.clientWidth + 1')
                assert page.evaluate('document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1')
                panel.screenshot(path=str(screenshots / f'inspection-{width}.png'))
            erase(loopback, ids, 'bodies')
            panel.get_by_role('button', name='重新检查缺失清单').click()
            expect(result).to_contain_text('描述和正文均缺失')
            page.wait_for_function('ghTest.ready')
            expect(status).to_contain_text('只读')
            expect(sync).to_be_disabled()
            assert all(method == 'GET' for method, _ in github[before:])
            assert page.evaluate('id=>ghTest.mapped(id)', ids['chat'])
            assert page.evaluate('id=>ghTest.link(id)', ids['role'])
            assert page.evaluate('id=>ghTest.chat(id)', ids['chat'])['title'] == 'Lina 合成对话'
            clean()

            rebuild.click()
            dialog.get_by_role('button', name='继续').click()
            before_verify = page.evaluate('ghTest.barrier()')
            dialog.get_by_role('button', name='确认重建').click()
            expect(error).to_have_text('已完成只读核验。恢复同步要等完整核对流程上线后才能使用，本机内容全部保留。')
            expect(status).to_contain_text('只读')
            expect(rebuild).to_be_visible()
            expect(sync).to_be_disabled()
            assert before_verify['phase'] == 'blocked'
            assert page.evaluate('ghTest.barrier()') == before_verify
            assert page.evaluate('id=>ghTest.mapped(id)', ids['chat'])
            assert page.evaluate('id=>ghTest.link(id)', ids['role'])
            assert page.evaluate('id=>ghTest.chat(id)', ids['chat'])['title'] == 'Lina 合成对话'
            clean()

            unbind = panel.get_by_role('button', name='解绑', exact=True)
            unbind.click()
            expect(dialog).to_contain_text('全部保留')
            forget = dialog.get_by_role('checkbox', name='同时从这台设备删除令牌')
            expect(forget).to_be_checked()
            with page.expect_navigation():
                dialog.get_by_role('button', name='解绑', exact=True).click()
            open_settings()
            expect(bind).to_be_visible()
            assert not page.evaluate('ghTest.hasToken(17)')
            assert page.evaluate('id=>ghTest.role(id)', ids['role'])['displayName'] == lina['data']['name']
            assert page.evaluate('id=>ghTest.chat(id)', ids['chat'])['messages'][0]['content'] == '合成灯塔日志'
            clean()
            assert not violations and not page_errors, (violations, page_errors)
            print('PASS: bind and initialization feedback, browser offline/reconnect, status colors, token handling, read-only recovery, unbind, isolation and diagnostic screenshots')
        finally:
            browser.close()
            server.shutdown()
            thread.join()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('html', nargs='?', type=Path, default=ROOT / 'build/public/public/index.html')
    parser.add_argument('--screenshots', type=Path, default=ROOT / 'dev/regression/reports/screens-github-ui')
    args = parser.parse_args()
    run(args.html, args.screenshots)
