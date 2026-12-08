"""F1.8 through the SHIPPING application, with a real local HTTP forward proxy.

The proxy terminates requests for two synthetic public-looking .test origins and
never connects to an upstream server. The main app/loader stay real HTTP on
loopback, which Chromium bypasses by default. No route.fulfill, private-address
exception, fake dispatch, safety-gate override or browser-security bypass is used
for networking. Model mocks are installed by the shared harness but never used.
"""
import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

from playwright.async_api import expect

from browser_common import REPORTS, finish_report, start_role_chat
from browser_v016 import act
from browser_v025_cache import BRIDGE as SEED_BRIDGE, CacheModel
from browser_v026_support import V026BrowserSession, init_v026

ALLOWED = 'http://lina-allowed.test'
DENIED = 'http://lina-denied.test'
ORIGINS = {ALLOWED, DENIED}
SYNTHETIC_COOKIE = 'LINA_SYNTHETIC_COOKIE_MUST_NOT_LEAVE'
SYNTHETIC_AUTH = 'Bearer LINA_SYNTHETIC_AUTH_MUST_NOT_LEAVE'
BRIDGE = SEED_BRIDGE + r'''
Object.assign(v016, {
 networkState026:()=>({permissions:scriptPermissionsV026(),
  frames:[...scriptFramesV026.values()].map(r=>({key:r.key,state:r.sandbox?.getState()})),
  logs:[...(scriptLogsV026.get(currentCharacter?.id)||[])]}),
 networkDetails026:()=>scriptShowDetailsV026(currentCharacter),
 networkControls026:async patch=>{await scriptSavePermissionV026(currentCharacter,patch);},
});
'''


class SyntheticProxyHandler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *_):
        pass

    def reply(self, status, data=b'', headers=None):
        self.send_response(status)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Connection', 'close')
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(data)
        self.close_connection = True

    def do_CONNECT(self):
        # Chromium background HTTPS activity must never escape this test.
        self.server.refused.append({'method': 'CONNECT', 'target': self.path})
        self.reply(403)

    def request(self):
        parsed = urlsplit(self.path)
        origin = f'{parsed.scheme}://{parsed.netloc}'
        if origin not in ORIGINS or parsed.username or parsed.password:
            self.server.refused.append({'method': self.command, 'target': self.path})
            self.reply(403)
            return
        length = int(self.headers.get('Content-Length', 0))
        if length > 1024 * 1024:
            self.reply(413)
            return
        row = {'method': self.command, 'url': self.path, 'origin': origin,
               'path': parsed.path, 'query': parsed.query,
               'headers': {k.lower(): v for k, v in self.headers.items()},
               'body': self.rfile.read(length).decode('utf-8')}
        self.server.hits.append(row)
        cors = {'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
                'Access-Control-Allow-Headers': 'accept,content-type',
                'Content-Type': 'application/json; charset=utf-8'}
        if self.command == 'OPTIONS':
            self.reply(204, headers=cors)
        elif parsed.path == '/redirect':
            self.reply(302, headers={**cors, 'Location': DENIED + '/redirect-destination'})
        else:
            payload = {'ok': True, 'method': self.command, 'path': parsed.path,
                       'body': row['body'], 'text': 'Lina：海风测试 ✓'}
            self.reply(201 if self.command == 'POST' else 200,
                       json.dumps(payload, ensure_ascii=False).encode(),
                       {**cors, 'Set-Cookie': 'lina_response_cookie=SYNTHETIC; Path=/; SameSite=Lax'})

    do_GET = request
    do_HEAD = request
    do_POST = request
    do_OPTIONS = request


class SyntheticProxy:
    def __enter__(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), SyntheticProxyHandler)
        self.server.hits, self.server.refused = [], []
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f'http://127.0.0.1:{self.server.server_port}'
        return self

    def __exit__(self, *_):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def hits(self, *, origin=None, path=None, method=None):
        return [r for r in self.server.hits
                if (origin is None or r['origin'] == origin)
                and (path is None or r['path'] == path)
                and (method is None or r['method'] == method)]


def card():
    return {'spec': 'chara_card_v2', 'spec_version': '2.0', 'data': {
        'name': 'Lina Network Synthetic',
        'description': 'Lina is a fictional adult, age 26. Synthetic network acceptance. '
                       f'Allowed candidate: {ALLOWED}/card-resource; other candidate: {DENIED}/card-resource.',
        'personality': 'Precise and curious.', 'scenario': 'A synthetic test room.',
        'first_mes': '<section style="padding:18px;background:#edf5ef;border-radius:12px">'
                     '<h3>Lina · 合成网络验收</h3><p>仅由测试按钮请求已授权的合成来源。</p>'
                     '<output id="networkEvidence">等待测试</output></section>'
                     f'<script>window.linaNetworkReady=true;window.syntheticSources=()=>[fetch("{ALLOWED}/card-resource"),fetch("{DENIED}/card-resource")];</script>',
        'mes_example': '', 'creator_notes': 'Synthetic only; no real user data or external services.',
        'system_prompt': '', 'post_history_instructions': '', 'alternate_greetings': [],
        'tags': ['synthetic'], 'extensions': {}}}


async def running_frame(page):
    end = asyncio.get_running_loop().time() + 30
    while asyncio.get_running_loop().time() < end:
        for frame in page.frames:
            if frame != page.main_frame:
                try:
                    # In-frame wait_for_function uses eval, correctly disallowed
                    # by production CSP; automation evaluate is only observation.
                    if await frame.evaluate('location.href==="about:srcdoc" && window.linaNetworkReady===true && typeof Mizuki==="object"'):
                        return frame
                except Exception:
                    pass
        await asyncio.sleep(.1)
    raise AssertionError({'no_running_frame': await act(page, 'networkState026')})


async def request(frame, url, init=None):
    return await frame.evaluate('''async ({url,init})=>{
      try {const response=await fetch(url,init);return {ok:true,status:response.status,
        url:response.url,contentType:response.headers.get('content-type'),text:await response.text()};}
      catch(e){return {ok:false,code:e.code||e.name,message:e.message};}
    }''', {'url': url, 'init': init or {}})


async def deny_prompt(page, frame, url):
    pending = asyncio.create_task(request(frame, url))
    dialog = page.locator('#scriptPermissionDialogV026[open]')
    await expect(dialog).to_be_visible()
    await dialog.get_by_role('button', name='不允许', exact=True).click()
    result = await pending
    assert result['ok'] is False and result['code'] == 'PERMISSION_DENIED', result
    return result


def evidence_report(evidence):
    path = REPORTS / 'browser_v026_network.json'
    report = json.loads(path.read_text())
    report['application_network_evidence'] = evidence
    path.write_text(json.dumps(report, ensure_ascii=False, indent=2))


async def main():
    checks, evidence = [], {}
    try:
        with SyntheticProxy() as proxy:
            # Default Chromium loopback bypass preserves the real main page and
            # native network positive control. Only .test broker traffic uses it.
            proxy_config = {'server': proxy.url, 'bypass': '127.0.0.1,localhost'}
            async with V026BrowserSession(proxy=proxy_config) as server:
                model = CacheModel()
                page, errors = await init_v026(server, model, extra_bridge=BRIDGE)
                evidence['chromium_launch_args'] = server.args
                evidence['chromium_proxy'] = proxy_config
                evidence['browser_version'] = server.browser.version
                evidence['proxy_policy'] = 'Real local HTTP; only two synthetic .test origins accepted; no upstream connection.'
                await page.context.add_cookies([
                    {'name': 'lina_target_cookie', 'value': SYNTHETIC_COOKIE, 'url': ALLOWED},
                    {'name': 'lina_host_cookie', 'value': SYNTHETIC_COOKIE, 'url': server.origin},
                ])
                cookies = await page.context.cookies([ALLOWED, server.origin])
                assert {c['name'] for c in cookies} >= {'lina_target_cookie', 'lina_host_cookie'}
                await act(page, 'cacheSeed025', card())
                await start_role_chat(page)
                banner = page.locator('#scriptBannerV026')
                await expect(banner).to_be_visible()
                await banner.get_by_role('button', name='允许', exact=True).click()
                frame = await running_frame(page)
                initial = await act(page, 'networkState026')
                assert initial['permissions']['run'] and not initial['permissions']['network']
                assert initial['permissions']['domains'] == []
                assert not proxy.hits(), proxy.hits()
                await deny_prompt(page, frame, ALLOWED + '/before-grant')
                assert not proxy.hits(), proxy.hits()
                checks.append('F1.8 application: running scripts grants no network permission; actual Deny dialog prevents all proxy requests')

                # Grant exactly one origin with the real application controls.
                await act(page, 'networkDetails026')
                dialog = page.locator('dialog[open]').filter(has=page.get_by_role('button', name='保存脚本设置', exact=True))
                await expect(dialog).to_be_visible()
                await dialog.get_by_label('允许联网', exact=True).check()
                await dialog.get_by_label(ALLOWED, exact=True).check()
                await expect(dialog.get_by_label(DENIED, exact=True)).not_to_be_checked()
                await expect(page.locator('#toast')).to_be_hidden(timeout=4000)
                assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                await page.screenshot(path=str(REPORTS / 'v026_network_authorization_Lina.png'), animations='disabled')
                await dialog.get_by_role('button', name='保存脚本设置', exact=True).click()
                await expect(dialog).to_have_count(0)
                frame = await running_frame(page)
                granted = (await act(page, 'networkState026'))['permissions']
                assert granted['network'] and granted['domains'] == [ALLOWED], granted
                get = await request(frame, ALLOWED + '/allowed-get', {'credentials': 'include', 'headers': {'Accept': 'application/json'}})
                assert get['ok'] and get['status'] == 200 and get['url'] == ALLOWED + '/allowed-get', get
                assert json.loads(get['text'])['text'] == 'Lina：海风测试 ✓'
                get_hits = proxy.hits(path='/allowed-get', method='GET')
                assert len(get_hits) == 1 and get_hits[0]['headers']['origin'] == server.origin, get_hits
                assert not proxy.hits(origin=DENIED)
                evidence['authorized_get'] = get
                checks.append('F1.8 application: exact-origin UI authorization enables a real HTTP GET from the host broker; UTF-8 response reaches the opaque frontend')

                body = json.dumps({'character': 'Lina', 'synthetic': True, 'text': '海风'}, ensure_ascii=False)
                post = await request(frame, ALLOWED + '/allowed-post', {'method': 'POST', 'headers': {'Content-Type': 'application/json'}, 'body': body})
                assert post['ok'] and post['status'] == 201 and json.loads(post['text'])['body'] == body, post
                post_hits = proxy.hits(path='/allowed-post', method='POST')
                assert len(post_hits) == 1 and post_hits[0]['body'] == body, post_hits
                xhr = await frame.evaluate('''url=>new Promise(resolve=>{
                  const xhr=new XMLHttpRequest();xhr.open('GET',url);xhr.withCredentials=true;
                  xhr.onload=()=>resolve({status:xhr.status,text:xhr.responseText});
                  xhr.onerror=()=>resolve({status:xhr.status,error:true});xhr.send();
                })''', ALLOWED + '/allowed-xhr')
                assert xhr['status'] == 200 and json.loads(xhr['text'])['text'] == 'Lina：海风测试 ✓', xhr
                assert len(proxy.hits(path='/allowed-xhr', method='GET')) == 1
                assert all(not any(k in r['headers'] for k in ('cookie', 'authorization', 'referer')) for r in proxy.hits())
                cookies_after = await page.context.cookies(ALLOWED)
                assert not any(c['name'] == 'lina_response_cookie' for c in cookies_after), cookies_after
                evidence['authorized_post'] = post
                evidence['authorized_xhr'] = xhr
                checks.append('F1.8 application: POST body and XHR response round-trip through real HTTP; pre-existing cookies, credentials:include/withCredentials, Referer and response Set-Cookie never cross the broker')

                negative = {}
                negative['other_origin'] = await request(frame, DENIED + '/unauthorized')
                negative['authorization_header'] = await request(frame, ALLOWED + '/authorization-header', {'headers': {'Authorization': SYNTHETIC_AUTH}})
                # Some browser Request implementations discard forbidden Cookie
                # before the shim sees it. In either case it must not be sent.
                cookie_header_retained = await frame.evaluate('''([url,value])=>
                  new Request(url,{headers:{Cookie:value}}).headers.has('cookie')''', [ALLOWED, SYNTHETIC_COOKIE])
                negative['cookie_header'] = await request(frame, ALLOWED + '/cookie-header', {'headers': {'Cookie': SYNTHETIC_COOKIE}})
                assert negative['other_origin']['code'] == 'NETWORK_DENIED', negative
                assert negative['authorization_header']['code'] == 'FORBIDDEN_FIELD', negative
                if cookie_header_retained:
                    assert negative['cookie_header']['code'] == 'BAD_ARGUMENT' and not proxy.hits(path='/cookie-header'), negative
                else:
                    assert negative['cookie_header']['ok'] and len(proxy.hits(path='/cookie-header', method='GET')) == 1, negative
                assert not proxy.hits(origin=DENIED)
                assert not proxy.hits(path='/authorization-header')
                assert all(not any(k in r['headers'] for k in ('cookie', 'authorization', 'referer')) for r in proxy.hits())
                evidence['request_constructor_retains_cookie_header'] = cookie_header_retained
                checks.append('F1.8 application: unauthorized origin and Authorization header fail before any proxy request; an explicit Cookie attempt is rejected or stripped before transfer, verified against actual Request behavior')

                redirect = await request(frame, ALLOWED + '/redirect')
                assert redirect['ok'] is False and redirect['code'] == 'FAILED', redirect
                assert len(proxy.hits(path='/redirect', method='GET')) == 1
                assert not proxy.hits(path='/redirect-destination') and not proxy.hits(origin=DENIED)
                evidence['redirect'] = redirect
                checks.append('F1.8 application: a real 302 from the authorized origin is rejected, with zero redirect-target requests')

                # Deliberately seed hostile stored grants through the production
                # permission setter to prove the app adapter independently
                # rejects private addresses even when the core has an origin.
                loopbacks = [server.origin, f'http://localhost:{server.server.server_port}',
                             'http://127.0.0.2', 'http://10.23.45.67', 'http://192.168.22.33']
                await act(page, 'networkControls026', {'network': True, 'domains': [ALLOWED, *loopbacks]})
                before_local = len(server.server.hits)
                for index, origin in enumerate(loopbacks):
                    negative['local_' + str(index)] = await request(frame, origin + '/forbidden-app-network-' + str(index))
                assert negative['local_0']['code'] == 'NETWORK_DENIED', negative
                assert all(negative['local_' + str(i)]['code'] == 'FAILED' for i in range(1, len(loopbacks))), negative
                assert not [r for r in server.server.hits[before_local:] if '/forbidden-app-network-' in r['path']]
                assert not [r for r in proxy.server.refused if '/forbidden-app-network-' in r['target']]
                logs = (await act(page, 'networkState026'))['logs']
                assert sum('networkRequest：不允许脚本访问本机或私有网络地址' in r['message'] for r in logs) >= 4, logs
                evidence['denied_requests'] = negative
                checks.append('F1.8 application: own-origin, localhost, loopback and private literal grants are rejected; real host logs prove app-layer refusal and neither HTTP server receives the requests')

                await act(page, 'networkControls026', {'network': False, 'domains': []})
                await deny_prompt(page, frame, ALLOWED + '/after-revoke')
                assert not proxy.hits(path='/after-revoke')
                assert not model.requests, 'Network acceptance must never send a model request.'
                assert not errors, errors
                checks.append('F1.8 application: revocation immediately blocks later requests and no model request or page error occurs')
                evidence['proxy_received'] = proxy.server.hits
                evidence['proxy_refused_background'] = proxy.server.refused
                evidence['native_gate'] = 'Production HTTP Connection-Allowlist and CPU/network probes remained enabled; loopback main page and loader bypass proxy normally.'
                await page.context.close()
        finish_report('browser_v026_network', checks)
        evidence_report(evidence)
    except Exception as error:
        if 'proxy' in locals():
            evidence['proxy_received'] = proxy.server.hits
            evidence['proxy_refused_background'] = proxy.server.refused
        finish_report('browser_v026_network', checks, repr(error))
        evidence_report(evidence)
        raise


if __name__ == '__main__':
    asyncio.run(main())
