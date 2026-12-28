"""Fingerprint the final public page and the plugin assets used by the client."""
import hashlib
import json
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parents[1]


def version_bytes(web):
    version = json.loads((ROOT / 'dev/test-version.json').read_bytes())['current']
    plugins = web / 'plugins'
    assets = [p for p in sorted(plugins.iterdir())
              if p.name == 'plugins.json' or p.suffix == '.js' or p.match('pdf-engine-*.json') or p.match('katex-engine-*.json')]
    data = dict(version=version, hash=hashlib.sha256((web / 'index.html').read_bytes()).hexdigest(),
                plugins={p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in assets})
    return (json.dumps(data, separators=(',', ':')) + '\n').encode()


def write_offline(web):
    shutil.copyfile(ROOT / 'tools/sw.js', web / 'sw.js')
    (web / 'version.json').write_bytes(version_bytes(web))
