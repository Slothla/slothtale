"""Synthetic opaque-origin probe; no card/source execution and no relaxed browser policies."""
import asyncio,json,os,threading
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from playwright.async_api import async_playwright
REPORT=Path(__file__).resolve().parents[1]/'reports/browser_v028_origin_probe.json'
PAGE=r'''<!doctype html><meta charset="utf-8"><title>Lina synthetic origin probe</title><body><iframe id="outer" sandbox="allow-scripts"></iframe><script>
window.results=null;addEventListener('message',e=>{if(e.source===outer.contentWindow)window.results=e.data;});
outer.srcdoc=`<body><script>
const attempt=f=>{try{return {ok:true,value:f()}}catch(e){return {ok:false,name:e.name}}};
window.engine={sync:()=>42};const results={sameDoc:engine.sync(),top:attempt(()=>top.document.title),storage:attempt(()=>localStorage.length)};
(async()=>{for(const kind of ['initial-blank','explicit-blank','srcdoc','child-token']){const f=document.createElement('iframe');if(kind==='child-token')f.sandbox='allow-scripts allow-same-origin';if(kind==='explicit-blank')f.src='about:blank';if(kind==='srcdoc'||kind==='child-token')f.srcdoc='<p>synthetic</p>';const loaded=new Promise(r=>f.onload=r);document.body.append(f);await Promise.race([loaded,new Promise(r=>setTimeout(r,200))]);results[kind]=attempt(()=>{f.contentWindow.document.title='test';return f.contentWindow.parent.engine.sync()});f.remove();}parent.postMessage(results,'*')})();<\/script></body>`;
</script>'''
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*a):pass
 def do_GET(self):
  self.send_response(200);self.send_header('Content-Type','text/html; charset=utf-8');self.end_headers();self.wfile.write(PAGE.encode())
async def main():
 server=ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start();rows=[]
 try:
  async with async_playwright() as pw:
   for name,args in [('default',['--no-sandbox']),('strict',['--no-sandbox','--site-per-process','--enable-features=ConnectionAllowlists,OverrideConnectionAllowlistOriginTrial,IsolateSandboxedIframes:grouping/per-document'])]:
    row={'profile':name,'browser':None,'args':args}
    try:browser=await pw.chromium.launch(executable_path=os.environ.get('MIZUKI_CHROME','/usr/bin/chromium'),args=args)
    except Exception as error:
     row.update(status='blocked',error=str(error));rows.append(row);continue
    row['browser']=browser.version
    try:
     page=await browser.new_page();await page.goto(f'http://127.0.0.1:{server.server_port}/');await page.wait_for_function('window.results!==null');row['results']=await page.evaluate('results');assert row['results']['sameDoc']==42;assert not row['results']['top']['ok'];assert not row['results']['storage']['ok'];row['status']='passed'
    except Exception as e:row['status']='blocked' if 'ERR_BLOCKED_BY_ADMINISTRATOR' in str(e) else 'failed';row['error']=str(e)
    finally:await browser.close()
    rows.append(row)
 finally:server.shutdown();server.server_close()
 REPORT.parent.mkdir(parents=True,exist_ok=True);REPORT.write_text(json.dumps({'synthetic':True,'checks':rows},ensure_ascii=False,indent=2));print(json.dumps(rows,ensure_ascii=False));return 0 if all(r['status']=='passed' for r in rows) else 1
if __name__=='__main__':raise SystemExit(asyncio.run(main()))
