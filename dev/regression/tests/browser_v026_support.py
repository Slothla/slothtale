import asyncio

import json

import os

import threading

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from pathlib import Path

from urllib.parse import urlsplit

from playwright.async_api import async_playwright

PROJECT = Path(__file__).resolve().parents[3]

APP = Path(os.environ.get('MIZUKI_HTML', PROJECT / 'build/public/public/index.html'))

module_candidates=[PROJECT/'dev/script-sandbox-v0291.js',PROJECT/'dev/script-sandbox-v029.js',PROJECT/'dev/script-sandbox-v0284.js',PROJECT/'dev/script-sandbox-v0283.js',PROJECT/'dev/script-sandbox-v0282.js',PROJECT/'dev/script-sandbox-v0281.js',PROJECT/'dev/script-sandbox-v028.js',PROJECT/'dev/script-sandbox-v027.js',PROJECT/'dev/script-sandbox-v026.js']

MODULE=next((candidate for candidate in module_candidates if candidate.is_file() and candidate.read_text().strip() in APP.read_text()),module_candidates[-1])

LOADER = APP.with_name('sandbox-v026.html')

ENHANCED_ARGS = ['--no-sandbox', '--site-per-process',
                 '--enable-features=ConnectionAllowlists,OverrideConnectionAllowlistOriginTrial,IsolateSandboxedIframes:grouping/per-document']

class V026Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path
        self.server.hits.append({'method': 'GET', 'path': self.path, 'headers': dict(self.headers)})
        if path in ['/sandbox-v026', '/sandbox-v026.html']:
            data, mime = LOADER.read_bytes(), 'text/html; charset=utf-8'
        elif path == '/script-sandbox-v026.js':
            data, mime = MODULE.read_bytes(), 'text/javascript; charset=utf-8'
        elif path == '/engine.html':
            data, mime = b'''<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="frame-src 'self'; object-src 'none'; base-uri 'none'"><title>Lina sandbox acceptance</title><style>body{font-family:system-ui;margin:28px;background:#faf7f1;color:#352d27}.card{padding:18px;border:1px solid #d5c9b9;border-radius:12px;max-width:850px}iframe{border:0}</style><h1>Lina sandbox acceptance</h1><p id="status">Idle</p><button id="stop">Stop sandbox</button><div class="card" id="box"></div><script src="/script-sandbox-v026.js"></script>''', 'text/html; charset=utf-8'
        elif path == '/':
            data, mime = getattr(self.server, 'main_html', None) or APP.read_bytes(), 'text/html; charset=utf-8'
        else:
            data, mime = json.dumps({'ok': True, 'path': self.path}).encode(), 'application/json'
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Access-Control-Allow-Origin', '*')
        if path in ['/sandbox-v026', '/sandbox-v026.html'] and self.server.network_header:
            self.send_header('Connection-Allowlist', '()')
            self.send_header('Cross-Origin-Resource-Policy', 'cross-origin')
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self.server.hits.append({'method': 'OPTIONS', 'path': self.path, 'headers': dict(self.headers)})
        self.send_response(204)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
        self.send_header('Access-Control-Allow-Headers', 'content-type,accept,x-requested-with')
        self.end_headers()

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        self.server.hits.append({'method': 'POST', 'path': self.path, 'body': body.decode(errors='replace'), 'headers': dict(self.headers)})
        self.send_response(200)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(b'{"ok":true}')

class V026BrowserSession:
    def __init__(self, *, enhanced=True, port=18771, header=True, handler=V026Handler, extra_args=None, proxy=None):
        self.enhanced, self.port, self.header, self.handler = enhanced, port, header, handler
        self.extra_args = list(extra_args or [])
        self.proxy = proxy

    async def __aenter__(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', self.port), self.handler)
        self.server.hits = []
        self.server.network_header = self.header
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.origin = f'http://127.0.0.1:{self.server.server_port}'
        self.args = list(ENHANCED_ARGS if self.enhanced else ['--no-sandbox']) + self.extra_args
        self.pw = await async_playwright().start()
        try:
            self.browser = await self.pw.chromium.launch(executable_path=os.environ.get('MIZUKI_CHROME', '/tmp/chromium'), args=self.args, **({'proxy': self.proxy} if self.proxy else {}))
        except BaseException:
            await self.pw.stop()
            self.server.shutdown()
            self.server.server_close()
            raise
        from browser_common import init_browser_preferences
        init_browser_preferences(self.browser, quiet_cost=False)
        return self

    async def __aexit__(self, *exc):
        await asyncio.wait_for(self.browser.close(), timeout=10)
        await self.pw.stop()
        self.server.shutdown()
        self.server.server_close()

async def sandbox_frame(page, loader_url=None):
    for frame in page.frames:
        if frame == page.main_frame:
            continue
        if loader_url and (not frame.parent_frame or frame.parent_frame.url != loader_url):
            continue
        try:
            # Per-document OOPIFs in Chromium 158 can expose an empty protocol
            # URL in Playwright. Check the actual document, not that metadata.
            if await frame.evaluate('location.href === "about:srcdoc" && typeof Mizuki === "object"'):
                return frame
        except Exception:
            pass
    raise AssertionError('No initialized opaque sandbox frame')

async def init_v026(server, model, mobile=False, initial='2026-11-02T03:20:00+01:00', extra_bridge='', timezone_id='Europe/Berlin', app=None):
    """Equivalent app fixture to browser_v016.init, with a REAL HTTP main page.

    Do not route.fulfill the main document: doing so loses Chromium's local IP
    address-space classification and makes an opaque frame's loopback control
    fetch fail due to Local Network Access. No extra browser permission is used.
    """
    from datetime import datetime
    from browser_v016 import BRIDGE, act
    from browser_common import configure, install_dialog_answers, ready
    html = Path(app or APP).read_text().replace('\nstart();', '\n' + BRIDGE + extra_bridge + '\nstart();')
    server.server.main_html = html.encode('utf-8')
    context = await server.browser.new_context(viewport={'width': 390 if mobile else 1366, 'height': 780 if mobile else 860},
        timezone_id=timezone_id, has_touch=mobile, is_mobile=mobile, accept_downloads=True)
    page = await context.new_page()
    page.set_default_timeout(20000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    await page.route('**/api.deepseek.com/**', model.route)
    page.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
    await install_dialog_answers(page)
    await page.clock.set_fixed_time(datetime.fromisoformat(initial))
    await page.goto(server.origin)
    await ready(page)
    await configure(page)
    await act(page, 'settings', {'diceAutoAnalyze': False, 'autoMemoryInterval': '0', 'backupPreset': 'off'})
    return page, errors
