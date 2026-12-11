"""Run the real local launcher off the browser's fixed test origin."""
from contextlib import contextmanager
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from urllib.parse import urlsplit
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import time

ORIGIN = 'http://127.0.0.1:18771'


@contextmanager
def launcher_process(folder, *, port=0):
    log = Path(folder) / 'launcher-test.log'
    with log.open('wb') as stream:
        process = subprocess.Popen(
            [sys.executable, str(folder / 'local_server.py'), '--test-port', str(port)],
            cwd=folder, stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.STDOUT,
            env=dict(os.environ, PYTHONIOENCODING='utf-8'),
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
        )
        try:
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                output = log.read_text(encoding='utf-8', errors='replace')
                match = re.search(r'已启动：(http://127\.0\.0\.1:[1-9]\d*/)', output)
                if match:
                    break
                if process.poll() is not None:
                    raise AssertionError('启动器未启动：' + output)
                time.sleep(.05)
            else:
                raise AssertionError('启动器启动超时：' + output)
            yield process, match[1].rstrip('/'), log
        finally:
            if process.poll() is None:
                if os.name == 'nt':
                    process.terminate()
                else:
                    process.send_signal(signal.SIGINT)
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
                    raise AssertionError('启动器未按时停止')
                expected = 1 if os.name == 'nt' else 0
                assert process.returncode == expected, (process.returncode, log.read_text(encoding='utf-8'))

@contextmanager
def mapped_launcher_origin(target):
    """Keep probes on Chromium's network stack and retain the page's actual origin."""
    backend = urlsplit(target)

    class Forward(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_GET(self):
            self.forward()

        def do_HEAD(self):
            self.forward()

        def forward(self):
            connection = HTTPConnection(backend.hostname, backend.port, timeout=5)
            try:
                headers = {
                    key: value for key, value in self.headers.items()
                    if key.lower() not in {'host', 'connection'}
                }
                connection.request(self.command, self.path, headers=headers)
                response = connection.getresponse()
                self.send_response_only(response.status)
                for key, value in response.getheaders():
                    if key.lower() not in {'connection', 'transfer-encoding'}:
                        self.send_header(key, value)
                self.send_header('Connection', 'close')
                self.end_headers()
                self.wfile.write(response.read())
            finally:
                connection.close()

    with ThreadingHTTPServer(('127.0.0.1', 0), Forward) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield '--host-resolver-rules=MAP 127.0.0.1:18771 127.0.0.1:' + str(server.server_port)
        finally:
            server.shutdown()
            thread.join(timeout=5)


async def route_launcher(context, target):
    async def forward(route):
        response = await route.fetch(url=target+route.request.url[len(ORIGIN):], max_redirects=0)
        try:
            await route.fulfill(response=response)
        finally:
            await response.dispose()

    await context.route(ORIGIN+'/**', forward)
