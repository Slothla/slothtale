"""Single version authority for current builds and feature gates in tests."""
import re, json
from pathlib import Path
_CONFIG=json.loads(Path(__file__).with_name("test-version.json").read_text())
CURRENT_VERSION=_CONFIG["current"]
def version_of(text):
    title=re.search(r'<title>(.*?)</title>',str(text),re.S)
    text=title[1] if title else str(text)
    match=re.search(r'v(\d+)\.(\d+)\.(\d+)',text)
    if not match: raise ValueError('No semantic version in title: '+text[:100])
    return 'v'+'.'.join(match.groups())
def parts(text):return tuple(map(int,version_of(text)[1:].split('.')))
def at_least(text,minimum):return parts(text)>=parts(minimum)

def history_count(version):
    if at_least(version,"v0.24.0"):return _CONFIG["release_history_count"]
    return {"v0.23.0":21,"v0.22.1":20,"v0.22.0":19,"v0.21.0":18,"v0.20.2":17,"v0.20.1":16,"v0.20.0":15,"v0.19.0":14,"v0.18.0":13,"v0.17.1":12,"v0.17.0":11}.get(version_of(version),10)
