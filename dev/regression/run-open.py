"""Run current-profile suites from the audited public inventory."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
def sha(path):return hashlib.sha256(path.read_bytes()).hexdigest()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profile',required=True,choices=('public','local'))
    parser.add_argument('--suite',choices=('node','browser'),default='node')
    parser.add_argument('--list',action='store_true')
    args=parser.parse_args()
    inventory=json.loads((HERE/'open-tests.json').read_text())['suites']
    suites=[r for r in inventory if r['scope']=='open' and args.profile in r['profiles'] and r['kind']==args.suite]
    if args.list:
        print(json.dumps([r['suite'] for r in suites]));return 0
    if not suites:raise ValueError('No matching suites')
    page=ROOT/'build'/('public/public' if args.profile=='public' else 'local')/'index.html'
    if not page.is_file():subprocess.run([sys.executable,str(ROOT/'tools/assemble.py'),'--profile',args.profile],check=True)
    digest=sha(page)
    env={k:v for k,v in os.environ.items() if not k.startswith('MIZUKI_')}
    env.update(MIZUKI_HTML=str(page),MIZUKI_CARD=str(HERE/'测试卡/Lina_Hart'),PYTHONDONTWRITEBYTECODE='1')
    browser_block=None
    reports=HERE/'reports';reports.mkdir(exist_ok=True)
    if args.suite=='browser':
        try:
            from playwright.sync_api import sync_playwright
            with sync_playwright() as pw:
                managed=Path(pw.chromium.executable_path)
                chrome=os.environ.get('MIZUKI_CHROME') or (str(managed) if managed.is_file() else shutil.which('chromium'))
                if chrome:env['MIZUKI_CHROME']=chrome
                browser=pw.chromium.launch(headless=True,**({'executable_path':chrome} if chrome else {}))
                browser.close()
        except Exception as exc:
            browser_block='Chromium preflight failed: '+str(exc).splitlines()[0]
    def run(row):
        file=ROOT/row['file']
        command=['node' if row['kind']=='node' else sys.executable,str(file),*[x.replace('{html}',str(page)) for x in row.get('args',[])]]
        log=reports/(args.profile+'-'+row['suite']+'.log')
        if browser_block:
            log.write_text(browser_block+'\n');return dict(suite=row['suite'],exit=125,log=log.name,log_sha256=sha(log),status='blocked',reference_only=False)
        for name in row.get('screenshots',[]):(reports/name).unlink(missing_ok=True)
        with log.open('wb') as stream:
            try:code=subprocess.run(command,cwd=HERE if str(row['file']).startswith('dev/regression/') else ROOT,env=env,stdout=stream,stderr=subprocess.STDOUT,timeout=900).returncode
            except subprocess.TimeoutExpired:code=124
        screenshots={}
        if code==0:
            for name in row.get('screenshots',[]):
                path=reports/name
                if not path.is_file() or not path.read_bytes().startswith(b'\x89PNG\r\n\x1a\n'):
                    code=1
                    with log.open('a') as stream:stream.write('Missing screenshot: '+name+'\n')
                    break
                screenshots[name]=sha(path)
        print(row['suite'],code,flush=True)
        return dict(suite=row['suite'],exit=code,log=log.name,log_sha256=sha(log),status='passed' if code==0 else 'failed',reference_only=False,**({'screenshots_sha256':screenshots} if screenshots else {}))
    with ThreadPoolExecutor(4 if args.suite=='node' else 1) as pool:rows=list(pool.map(run,suites))
    if digest!=sha(page):raise ValueError('Build changed during run')
    sources={str(p.relative_to(ROOT)):sha(p) for p in sorted((ROOT/'dev').rglob('*')) if p.is_file() and 'reports' not in p.parts and '__pycache__' not in p.parts}
    summary=dict(version=json.loads((ROOT/'dev/test-version.json').read_text())['current'],sha256=digest,suite=args.suite,test_source_sha256=sources,commands=rows,profile=args.profile,skipped=0)
    (reports/f'results-open-{args.suite}-{args.profile}.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2)+'\n')
    return int(any(r['exit'] for r in rows))
if __name__=='__main__':sys.exit(main())
