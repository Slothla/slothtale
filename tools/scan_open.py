"""Audit an export or an unpacked release. Logs contain location and rule only."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import struct
import sys
import zlib

RULES = {
    'product-name': re.compile('Our'+'Dream'),
    'ai-signature': re.compile(r'\((?:Claude|Codex|GPT|Gemini)\)|Claude\s+acceptance|acceptance\s+fix(?:es)?\b'),
    'credential': re.compile(r'(?:sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16})'),
    'internal-site': re.compile('(?i)sloth-rp'+'-site|cruis'+'topia'),
    'home-windows': re.compile(r'(?i)\b[A-Z]:[\\/]+Users[\\/]+[^\\/\s"\x27]+'),
    'home-unix': re.compile(r'/home/(?!(?:runner|node|ubuntu|vscode)(?![\w.-]))[\w.-]+|/Users/(?!(?:runner|Shared)(?![\w.-]))[\w.-]+'),
    # Maintainer-only source branches are removed on export; the marker must not survive anywhere.
    'private-branch': re.compile('@if:'+'private'),
}
DOMAIN = re.compile(r'@([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})\b',re.I)
LOCAL = re.compile(r'[a-z0-9._%+\-]+$',re.I)
EXAMPLE = {'example.com','example.org','example.net','example.test','users.noreply.github.com'}
# Each entry pins a published upstream credit or a verified fixture to its exact
# token and the file(s) in which it was inspected. New values always need review.
ALLOWED = {('credential', '4276c25b412c8a439e448c279adb530d96e4b614e3c518d2f9fcb3b72ff79f02'): {'dev/cloud-tests/companion-sync.test.cjs': '离线测试模型密钥；测试断言检验脱敏。'},
 ('credential', '445b5553a2c2948e0dd28c2bc73b5472dc2731656d15af1d604288cdb2ac08a1'): {'dev/regression/tests/browser_actors.py': '离线测试模型密钥；测试断言检验脱敏。',
                                                                                      'dev/regression/tests/browser_common.py': '离线测试模型密钥；测试断言检验脱敏。',
                                                                                      'dev/regression/tests/browser_t1.py': '离线测试模型密钥；测试断言检验脱敏。',
                                                                                      'dev/regression/tests/browser_v0131.py': '离线测试模型密钥；测试断言检验脱敏。',
                                                                                      'dev/regression/tests/browser_v022_reroll.py': '离线测试模型密钥；测试断言检验脱敏。',
                                                                                      'dev/regression/tests/browser_v026_host.py': '离线测试模型密钥；测试断言检验脱敏。',
                                                                                      'dev/regression/tests/browser_v029_cache.py': '离线测试模型密钥；测试断言检验脱敏。'},
 ('credential', 'a0b8718e88f5ece94b0528e160c731a9fd84e12c1563e6f01149765f99b4b749'): {'dev/regression/tests/browser_v014.py': '离线测试模型密钥；测试断言检验脱敏。'},
 ('credential', 'a384adb1d5ba893e682a992cbc3543e72abc664fb433fe490ffc79c9cc76fee4'): {'dev/regression/tests/browser_v026_security.py': '沙箱隔离探测用的合成哨兵串，字面写明不可外发；测试断言检验它不离开页面。'},
 ('credential', 'e8d89b898bd76f98ce7fea1ac56501e9e3cb1a881e01370008ccf53e1a064863'): {'dev/cloud-tests/mock_site.py': '离线模型应答模拟用的合成哨兵密钥，字面写明不是真实密钥；测试断言检验它不外泄。'},
 ('email', '687194944b62f9c2d873bb7d1608a1eb8d9524aeba053fcfecc32783bbf5f9b2'): {'dev/regression/tests/v026-plugin-format.test.cjs': '测试 '
                                                                                                                                     'URL '
                                                                                                                                     '的用户信息或包版本语法；本地静态字符串。'},
 ('email', '6d6dace3460bd8a45881d2b4e24bc8b71a70f8b6aa88e50dfb1a99f1dbdbf082'): {'dev/regression/tests/v026-sandbox.test.cjs': '测试 '
                                                                                                                               'URL '
                                                                                                                               '的用户信息或包版本语法；本地静态字符串。'},
 ('email', 'ff7a21b718058e0782df42e5c857099010eea4061fb3f8f0ded28eabddc5b5fa'): {'dev/regression/tests/v028-shared.test.cjs': '测试 '
                                                                                                                              'URL '
                                                                                                                              '的用户信息或包版本语法；本地静态字符串。'}}
IMAGES = set()

def check_line(value, path, needles):
    rules=set()
    for name,pattern in RULES.items():
        for match in pattern.finditer(value):
            key=(name,hashlib.sha256(match.group().encode()).hexdigest())
            if path not in ALLOWED.get(key,{}):rules.add(name)
            if name in rules:break
    for m in DOMAIN.finditer(value):
        if m.group(1).lower() in EXAMPLE:continue
        local=LOCAL.search(value[max(0,m.start()-64):m.start()])
        if not local:continue
        token=local.group()+m.group()
        key=('email',hashlib.sha256(token.encode()).hexdigest())
        if path not in ALLOWED.get(key,{}):rules.add('email')
    if any(n in value for n in needles):rules.add('private-word')
    return rules

def png_metadata(data):
    pos=8
    while pos+12<=len(data):
        size=struct.unpack_from('>I',data,pos)[0]
        end=pos+12+size
        kind=data[pos+4:pos+8]
        if end>len(data) or zlib.crc32(data[pos+4:end-4])!=int.from_bytes(data[end-4:end],'big'):return True
        if kind in (b'tEXt',b'zTXt',b'iTXt',b'eXIf'):return True
        if kind==b'IEND':return end!=len(data)
        pos=end
    return True

def scan(folder,denylist=None,generic=False):
    if not folder.is_dir():raise ValueError('Scan directory is missing')
    needles=[]
    if not generic:
        file=denylist or Path(__file__).with_name('private_denylist.txt')
        if not file.is_file():raise ValueError('Full scan requires a private denylist')
        needles=[s.strip() for s in file.read_text(encoding='utf-8-sig').splitlines() if s.strip() and not s.lstrip().startswith('#')]
        if not needles:raise ValueError('Empty denylist')
    hits=[];binary=[]
    for p in sorted(folder.rglob('*')):
        name=p.relative_to(folder).as_posix()
        path_rules=check_line(name,name,needles)
        label=name if not path_rules else '[redacted path]'
        def add(line,rules):
            hits.extend(dict(file=label,line=line,rule=r) for r in sorted(rules))
        add(0,path_rules)
        if p.is_symlink():add(0,{'symlink'});continue
        if p.is_dir():continue
        data=p.read_bytes()
        if data.startswith(b'\x89PNG\r\n\x1a\n'):
            binary.append(label)
            if name not in IMAGES:add(0,{'unlisted-image'})
            if png_metadata(data):add(0,{'png-metadata'})
            continue
        try:
            if b'\x00' in data:raise ValueError
            content=data.decode('utf-8-sig')
        except ValueError:
            binary.append(label);add(0,{'unlisted-binary'});continue
        for line,value in enumerate(content.split('\n'),1):
            add(line,check_line(value,name,needles))
    return dict(mode='generic-only' if generic else 'full',files_with_binary_data=binary,hits=hits)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory',type=Path)
    modes=parser.add_mutually_exclusive_group()
    modes.add_argument('--denylist',type=Path)
    modes.add_argument('--generic-only',action='store_true')
    parser.add_argument('--report',type=Path)
    args=parser.parse_args()
    try:report=scan(args.directory,args.denylist,args.generic_only)
    except (ValueError,OSError) as exc:
        print(json.dumps({'error':str(exc)},ensure_ascii=False));return 2
    output=json.dumps(report,ensure_ascii=False,indent=2)
    if args.report:args.report.write_text(output+'\n',encoding='utf-8')
    print(output)
    return int(bool(report['hits']))
if __name__=='__main__':sys.exit(main())
