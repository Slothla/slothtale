#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""SlothTale v0.30.2 - macOS / Linux local launcher. Python 3.8+, standard library only.

Mirrors local-server.ps1 route by route. Only serves the local app on
http://127.0.0.1:18771/ . Never receives or stores a model API key, writes no
file, reads nothing outside its own folder and makes no outbound connection
(the only request it sends is the read-only /api/version probe to this machine).
"""
import sys

if sys.version_info < (3, 8):
    sys.stdout.write('需要 Python 3.8 或更新的版本。当前版本：%d.%d。\n' % sys.version_info[:2])
    sys.exit(1)

import hashlib
import json
import os
import re
import signal
import socket
import threading
import urllib.request
import webbrowser

APP_ID = 'mizuki-smallpack'   # protocol marker for "is the port held by me?"; not a display name
VERSION = 'v0.30.2'
DISPLAY_NAME = '树懒物语 SlothTale ' + VERSION
HOST = '127.0.0.1'
PORT = 18771
MAX_LINE = 8192               # same limit as local-server.ps1
MAX_HEADERS = 100
SOCKET_TIMEOUT = 5.0
PROBE_TIMEOUT = 1.8
LOADER_PATHS = ('/sandbox-v026', '/sandbox-v026.html')
PLUGIN_PREFIX = '/plugins/'
PLUGIN_NAME = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$')   # same rule as local-server.ps1
TEXT = 'text/plain; charset=utf-8'
HTML = 'text/html; charset=utf-8'
JSON = 'application/json; charset=utf-8'
SCRIPT = 'text/javascript; charset=utf-8'
BINARY = 'application/octet-stream'


def sha256_hex(data):
    return hashlib.sha256(data).hexdigest()


def read_bytes(path):
    with open(path, 'rb') as handle:
        return handle.read()


def load_plugins(root):
    """Read-only snapshot of plugins/plugins.json and the files it registers.

    Returns {name: bytes}. Only names listed as a plugin's "file" are kept, a name
    is a plain file name (no folder part, no leading dot), and the file has to be a
    regular file that really sits in the plugins folder. Anything else is left out,
    so the route can only ever answer from this table: no listing, no way out.
    """
    folder = os.path.join(root, 'plugins')
    table = {}
    try:
        raw = read_bytes(os.path.join(folder, 'plugins.json'))
        listed = json.loads(raw.decode('utf-8-sig')).get('plugins')
        home = os.path.realpath(folder)
        for row in listed if isinstance(listed, list) else []:
            name = row.get('file') if isinstance(row, dict) else None
            if not isinstance(name, str) or not PLUGIN_NAME.match(name) or name == 'plugins.json':
                continue
            path = os.path.join(folder, name)
            if os.path.islink(path) or not os.path.isfile(path) or os.path.dirname(os.path.realpath(path)) != home:
                continue
            table[name] = read_bytes(path)
        table['plugins.json'] = raw
    except Exception:
        return {}                       # no plugins folder, or a list that cannot be read: nothing is served
    return table


def say(*lines):
    for line in lines:
        print(line, flush=True)


def response_head(code, content_type, length, loader=False):
    """Header names, order and values match local-server.ps1."""
    rows = [
        'HTTP/1.1 ' + code,
        'Content-Type: ' + content_type,
        'Content-Length: ' + str(length),
        'Connection: close',
        'X-Content-Type-Options: nosniff',
        'Referrer-Policy: no-referrer',
        'Cache-Control: no-store',
        'Cross-Origin-Resource-Policy: ' + ('cross-origin' if loader else 'same-origin'),
    ]
    if loader:
        rows.append('Connection-Allowlist: ()')
        rows.append('X-DNS-Prefetch-Control: off')
    return ('\r\n'.join(rows) + '\r\n\r\n').encode('ascii')


class App:
    def __init__(self, root, port):
        self.root = root
        self.port = port
        self.authority = '%s:%d' % (HOST, port)
        # One read: the served bytes and the version digest always agree.
        self.html = read_bytes(os.path.join(root, 'index.html'))
        self.plugins = load_plugins(root)
        self.content_hash = sha256_hex(self.html)
        self.root_hash = sha256_hex(root.lower().encode('utf-8'))
        self.refresh_version()

    def refresh_version(self):
        self.url = 'http://%s/' % self.authority
        self.info = {'app': APP_ID, 'version': VERSION,
                     'root_hash': self.root_hash, 'content_hash': self.content_hash}
        self.version_bytes = json.dumps(self.info, ensure_ascii=False, separators=(',', ':')).encode('utf-8')

    def text(self, message):
        return message.encode('utf-8')

    def respond(self, request_line, request_host, complete):
        """Return (status, content type, body, is_loader) for one parsed request."""
        parts = request_line.split(' ')
        if not complete or len(parts) < 3 or request_host != self.authority:
            return '400 Bad Request', TEXT, self.text('请求地址不正确。请使用 %s 。' % self.url), False
        if parts[0] != 'GET':
            return '405 Method Not Allowed', TEXT, self.text('本地服务器只用于打开页面，不接收聊天或 API Key。'), False
        target = parts[1]
        if target in ('/', '/index.html'):
            return '200 OK', HTML, self.html, False
        if target.split('?')[0] in LOADER_PATHS:
            loader = os.path.join(self.root, 'sandbox-v026.html')
            if os.path.isfile(loader):
                return '200 OK', HTML, read_bytes(loader), True
        elif target.startswith(PLUGIN_PREFIX):
            # Read-only: plugins/plugins.json and the files it registers, from the start-up snapshot.
            name = target.split('?')[0][len(PLUGIN_PREFIX):]
            if name in self.plugins:
                kind = JSON if name.endswith('.json') else SCRIPT if name.endswith('.js') else BINARY
                return '200 OK', kind, self.plugins[name], False
        elif target == '/api/version':
            return '200 OK', JSON, self.version_bytes, False
        return '404 Not Found', TEXT, self.text('没有这个页面。请打开 %s 。' % self.url), False


def read_request(reader):
    """Return (request line, lower-cased Host value, headers complete) or None for an empty connection."""
    raw = reader.readline(MAX_LINE + 2)
    if not raw:
        return None
    if not raw.endswith(b'\n'):
        return '', '', False            # request line too long, or cut off before its line ending
    line = raw.decode('latin-1').rstrip('\r\n')
    if len(line) > MAX_LINE:
        return '', '', False            # MAX_LINE counts the line without its ending, for CRLF and LF alike
    request_host = ''
    complete = False
    for _ in range(MAX_HEADERS):
        raw = reader.readline(MAX_LINE + 2)
        if not raw or not raw.endswith(b'\n'):
            break                       # connection ended early, or a header line is too long
        header = raw.decode('latin-1').rstrip('\r\n')
        if len(header) > MAX_LINE:
            break                       # same limit for every header line
        if header == '':
            complete = True
            break
        if header[:5].lower() == 'host:':
            request_host = header[5:].strip().lower()
    return line, request_host, complete


def handle(app, client):
    try:
        client.settimeout(SOCKET_TIMEOUT)
        # Browsers open spare connections ahead of time and often never use them.
        # A connection that ends or times out before sending a single byte is
        # closed quietly: nothing went wrong and there is nothing to retry.
        try:
            if not client.recv(1, socket.MSG_PEEK):
                return
        except OSError:
            return
        reader = client.makefile('rb')
        try:
            request = read_request(reader)
        finally:
            reader.close()
        if request is None:
            return
        code, content_type, body, loader = app.respond(*request)
        client.sendall(response_head(code, content_type, len(body), loader) + body)
        # Let the browser read the whole answer before the socket closes. Anything
        # still arriving (for example a refused POST body) is thrown away unread.
        try:
            client.shutdown(socket.SHUT_WR)
            client.settimeout(1.0)
            for _ in range(16):
                if not client.recv(4096):
                    break
        except OSError:
            pass
    except Exception:
        say('有一个本地页面连接中断，可在浏览器里刷新重试。')
    finally:
        try:
            client.close()
        except OSError:
            pass


def probe_existing(app):
    """Read-only look at whatever holds the port. Never touches the other process."""
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
        with opener.open(app.url + 'api/version', timeout=PROBE_TIMEOUT) as response:
            data = json.loads(response.read(65536).decode('utf-8'))
        return data if isinstance(data, dict) else None
    except Exception:
        return None


def listener_present(port):
    """True when something already accepts connections on the address. Sends nothing."""
    probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        probe.settimeout(1.0)
        return probe.connect_ex((HOST, port)) == 0
    except OSError:
        return False
    finally:
        probe.close()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def open_page(app, test_mode):
    if test_mode:
        say('[test] 不打开浏览器：' + app.url)
        return
    opened = False
    graphical = sys.platform == 'darwin' or os.name == 'nt' or bool(
        os.environ.get('DISPLAY') or os.environ.get('WAYLAND_DISPLAY'))
    if graphical:
        try:
            opened = bool(webbrowser.open(app.url))
        except Exception:
            opened = False
    if not opened:
        say('没有自动打开浏览器。请把下面的地址复制到浏览器地址栏：', app.url)


def parse_args(argv):
    """Users start this file with no arguments. --test-port exists only for the
    automated tests on a shared machine; the address stays 127.0.0.1."""
    if not argv:
        return PORT, False
    if len(argv) == 2 and argv[0] == '--test-port' and argv[1].isdigit() and int(argv[1]) < 65536:
        return int(argv[1]), True
    say('不认识的启动参数。请直接启动，不要加参数。')
    sys.exit(2)


def main(argv):
    try:
        sys.stdout.reconfigure(errors='replace')
    except Exception:
        pass
    port, test_mode = parse_args(argv)
    root = os.path.dirname(os.path.abspath(__file__))
    if not os.path.isfile(os.path.join(root, 'index.html')):
        say('启动失败：没有找到 index.html。',
            '请先把整个压缩包解压到一个文件夹，再从那个文件夹启动。不要只把启动文件拖出来。')
        return 1
    try:
        app = App(root, port)
    except Exception as error:
        say('启动失败：无法读取程序文件。',
            '请将整个压缩包重新解压到普通文件夹，例如“文稿”或主目录，再启动。',
            '详细信息：' + str(error))
        return 1

    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        if os.name == 'posix':
            # SO_REUSEADDR lets a quick restart through, but on macOS it would also let
            # this bind next to a program listening on every address. Look first.
            if port and listener_present(port):
                raise OSError('address in use')
            server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind((HOST, port))
        server.listen(32)
    except OSError:
        server.close()
        if port:
            existing = probe_existing(app)
            if existing is not None and all(existing.get(key) == value for key, value in app.info.items()):
                say(DISPLAY_NAME + ' 已经在运行，正在打开已有页面。')
                open_page(app, test_mode)
                return 0
        say('暂时无法启动：本地地址 %s 已被占用，或系统阻止了监听。' % app.authority,
            '如果之前开过树懒物语或它的旧版本，请关闭旧版或另一个文件夹打开的启动窗口，再重新启动。',
            '若找不到旧窗口，可以重启电脑后重试。请勿改端口；旧聊天保存在固定地址下。',
            '程序没有关闭其他进程，也没有改动聊天记录。')
        return 1

    if test_mode:
        app.port = server.getsockname()[1]
        app.authority = '%s:%d' % (HOST, app.port)
        app.refresh_version()

    def stop(*_):
        raise KeyboardInterrupt
    try:
        signal.signal(signal.SIGTERM, stop)
    except (ValueError, OSError, AttributeError):
        pass

    try:
        say(DISPLAY_NAME,
            '已启动：' + app.url,
            '这个窗口请保持打开。聊天结束后按 Ctrl+C 或关闭窗口即可。',
            '只有这台电脑能访问本地页面；聊天数据仍保存在当前浏览器里。')
        open_page(app, test_mode)
        while True:
            client, _ = server.accept()
            threading.Thread(target=handle, args=(app, client), daemon=True).start()
    except KeyboardInterrupt:
        say('', '已停止。可以关闭这个窗口了。')
        return 0
    finally:
        server.close()


if __name__ == '__main__':
    try:
        sys.exit(main(sys.argv[1:]))
    except KeyboardInterrupt:
        sys.exit(130)                   # Ctrl+C before the page was being served
