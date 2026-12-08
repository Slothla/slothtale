"""Real Chromium engine acceptance: native regex Workers and SafeHTML extension.
The page is an isolated synthetic Lina fixture, not the full Mizuki UI. The test
loads the exact source modules packaged into the release and records their hashes.
"""
import asyncio, hashlib, json, os, shutil
from pathlib import Path
from playwright.async_api import async_playwright
from browser_common import APP, REPORTS, version_of
DEV=Path(__file__).resolve().parents[2]
def finish_report(name,tests,error=None):
 data={'version':version_of(APP.read_text()),'suite':name,'artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),'scope':'Real Chromium standalone source-module tests of regex Worker and SafeHTML extension. Synthetic Lina only. Full application integration and IndexedDB are covered by separate suites.','tests':tests,'passed':len(tests),'failed':int(error is not None),'error':error}
 (REPORTS/(name+'.json')).write_text(json.dumps(data,ensure_ascii=False,indent=2)+'\n')
 print(json.dumps(data,ensure_ascii=False,indent=2))

PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a0uUAAAAASUVORK5CYII='
BASE='''<!doctype html><html lang="zh"><meta charset="utf-8"><style>body{margin:0;background:#f4f3f0;color:#253337;font:16px/1.6 sans-serif}.page{max-width:760px;margin:32px auto;padding:24px}h1{font-size:23px;margin:0 0 8px}.note{color:#637376;font-size:14px}.message{border:1px solid #d5dddd;border-radius:12px;padding:20px;margin-top:18px;background:white}#outside{color:rgb(37,51,55);background:rgb(255,255,255);padding:16px;margin-top:16px;border-radius:10px}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style><main class="page"><h1>Lina · 合成状态栏验收</h1><p class="note">仅用合成数据检查显示、隔离与图片加载。</p><div id="message" class="message"></div><aside id="outside">消息外的页面：颜色、位置和尺寸保持不变。</aside></main></html>'''
PANEL='''<style>
@import url("https://panel-invalid.test/import.css");
@font-face { font-family: unsafe; src:url("https://panel-invalid.test/font.woff2") }
body, #outside { color:red !important;background:red !important; }
:host, :host-context(body) {position:fixed;inset:0;z-index:999999;}
.panel { --Accent:#28665e; color:#24443e; background:linear-gradient(120deg,#edf8ee,#e2f0f7);padding:20px;border:2px solid var(--Accent);border-radius:16px; }
.panel h2 {margin:0 0 8px;font-size:23px;color:var(--Accent);}
.stats {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}
.stat {padding:10px;border-radius:8px;background:#ffffffa8;}
.malicious {position:fixed;z-index:99999;background-image:url("https://panel-invalid.test/css.png");}
@media (max-width:500px) { .stats {grid-template-columns:1fr;} }
</style><section class="panel"><h2>Lina · 灯塔日志</h2><p>潮汐稳定，返程前检查信号灯。</p><div class="stats"><div class="stat"><b>体力</b><br>80 / 100</div><div class="stat"><b>心情</b><br>专注</div></div><details open><summary>本轮状态</summary><ruby>灯塔<rt>lighthouse</rt></ruby>的备用电源已开启。</details></section><script>window.panelExecuted=true</script><iframe src="https://panel-invalid.test/frame"></iframe><form action="https://panel-invalid.test/form"><input name="leak"><button>发送</button></form><link rel="stylesheet" href="https://panel-invalid.test/link.css"><img src="https://panel-invalid.test/image.png" onerror="window.panelExecuted=true"><a href="javascript:window.panelExecuted=true">无效脚本链接</a><div class="malicious" style="position:fixed;top:0;z-index:9999;background-image:url(https://panel-invalid.test/inline.png)">安全过滤后的测试文本</div>'''
async def main():
 checks=[];details={};errors=[]
 try:
  async with async_playwright() as pw:
   browser=await pw.chromium.launch(executable_path=os.environ.get('MIZUKI_CHROME') or shutil.which('chromium'),args=['--no-sandbox'])
   page=await browser.new_page(viewport={'width':1000,'height':1000})
   page.on('pageerror',lambda e: errors.append(str(e)))
   requests=[]
   async def remote(route):
    import base64
    requests.append({'url':route.request.url,'referer':route.request.headers.get('referer')})
    await route.fulfill(status=200,content_type='image/png',body=base64.b64decode(PNG))
   await page.route('https://panel-invalid.test/**',remote)
   await page.set_content(BASE)
   await page.add_script_tag(path=str(DEV/'tavern-regex-v025.js'))
   await page.add_script_tag(path=str(DEV/'tavern-html-v025.js'))
   outside=await page.locator('#outside').evaluate('(el)=>({color:getComputedStyle(el).color,bg:getComputedStyle(el).backgroundColor,width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})')
   await page.locator('#message').evaluate('(el)=>{const pre=document.createElement("pre");pre.textContent="<status>体力 80 / 100；心情：专注</status>";el.append(pre)}')
   await page.screenshot(path=str(REPORTS/'v025_html_before_Lina.png'))
   await page.evaluate('(source)=>{window.panelWarnings=[];document.getElementById("message").replaceChildren(TavernHTMLV025.render(source,{scope:"lina-message-01",onDiagnostic:x=>panelWarnings.push(x)}))}',PANEL)
   await page.wait_for_timeout(150)
   assert requests==[],requests
   checks.append('Inert parse and sanitized HTML/CSS make zero external requests before image click')
   data=await page.evaluate('''()=>{const host=document.querySelector('.tavern-html-v025'),r=host.shadowRoot;return {unsafe:r.querySelectorAll('script,iframe,object,embed,form,input,button[formaction],link').length,events:[...r.querySelectorAll('*')].flatMap(e=>[...e.attributes].filter(a=>a.name.startsWith('on'))).length,link:r.querySelector('a').getAttribute('href'),styles:[...r.querySelectorAll('style[data-v025-style]')].map(e=>e.textContent).join(''),panelColor:getComputedStyle(r.querySelector('.panel')).color,panelBorder:getComputedStyle(r.querySelector('.panel')).borderTopColor,position:getComputedStyle(r.querySelector('.malicious')).position,executed:!!window.panelExecuted,scope:host.dataset.panelScope,ruby:!!r.querySelector('ruby rt'),details:!!r.querySelector('details[open]'),hostContain:getComputedStyle(host).contain}}''')
   assert data['unsafe']==0 and data['events']==0 and data['link'] is None and not data['executed'],data
   assert 'position:fixed' not in data['styles'] and '@import' not in data['styles'] and 'http' not in data['styles'] and ':host' not in data['styles'],data
   assert '[data-v025-scope="'+data['scope']+'"]' in data['styles'],data
   assert data['panelColor']=='rgb(36, 68, 62)' and data['panelBorder']=='rgb(40, 102, 94)' and data['position']=='static',data
   assert data['ruby'] and data['details'] and ('paint' in data['hostContain'] or data['hostContain'] in ('content','strict')),data
   after=await page.locator('#outside').evaluate('(el)=>({color:getComputedStyle(el).color,bg:getComputedStyle(el).backgroundColor,width:el.getBoundingClientRect().width,height:el.getBoundingClientRect().height})')
   assert outside==after,(outside,after)
   checks+=['Common HTML, CSS variables, details and ruby render correctly in scoped ShadowRoot','Script, onerror, javascript link, fixed position, @import and external url/font blocked','Selector scope and paint containment preserve outside color and size']
   details['sanitizer']=data
   await page.screenshot(path=str(REPORTS/'v025_html_after_Lina.png'))
   await page.set_viewport_size({'width':390,'height':1000})
   assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
   await page.screenshot(path=str(REPORTS/'v025_html_mobile_Lina.png'))
   checks.append('390px panel layout has no document overflow')
   await page.get_by_role('button',name='点击加载图片',exact=True).click()
   await page.wait_for_timeout(150)
   assert len(requests)==1 and requests[0]['url'].endswith('/image.png') and requests[0]['referer'] is None,requests
   checks.append('External image loads only after click with no-referrer')
   images=await page.evaluate('''(png)=>{const h=TavernHTMLV025.render('<img src="data:image/png;base64,'+png+'"><div style="background-image:url(data:image/png;base64,'+png+')">data</div>',{scope:'data-test'});document.body.append(h);const r=h.shadowRoot;return {src:r.querySelector('img').src,css:r.querySelector('div div').style.backgroundImage,placeholders:r.querySelectorAll('button').length}}''',PNG)
   assert images['src'].startswith('data:image/png') and images['css'].startswith('url(') and images['placeholders']==0,images
   checks.append('Self-contained raster data images render directly in HTML and CSS')
   raw=await page.evaluate('''(source)=>{const h=TavernHTMLV025.render(source,{sourceMode:true});return {text:h.textContent,shadow:!!h.shadowRoot,pre:!!h.querySelector('pre')}}''',PANEL)
   assert raw['text']==PANEL and raw['shadow'] is False and raw['pre'],raw
   checks.append('Source mode preserves exact original text without HTML rendering')
   worker=await page.evaluate('''async()=>{let ticks=0;const timer=setInterval(()=>ticks++,10),t=performance.now();const text='a'.repeat(25000)+'!';const result=await TavernRegexV025.applyAsync(text,{placement:2,characterScripts:[{id:'catastrophic',scriptName:'synthetic catastrophic',findRegex:'/(a+)+$/',replaceString:'x',placement:[2]}]});clearInterval(timer);return {ticks,elapsed:performance.now()-t,unchanged:result.text===text,diagnostics:result.diagnostics}}''')
   assert worker['unchanged'] and worker['diagnostics'][0]['code']=='timeout' and worker['ticks']>=2 and worker['elapsed']<2500,worker
   details['worker']=worker
   checks.append('Real native RegExp Worker terminates catastrophic backtracking; UI timers continue')
   transformation=await page.evaluate('''async()=>{const source='<status>HP 80</status>',script={scriptName:'Lina panel',placement:[2],findRegex:'/<status>([\\\\s\\\\S]*?)<\\\\/status>/g',replaceString:'<div class="panel">$1</div>',markdownOnly:true};const display=await TavernRegexV025.applyAsync(source,{characterScripts:[script],placement:2,mode:'display'}),prompt=TavernRegexV025.apply(source,{characterScripts:[script],placement:2,mode:'prompt'});return {display,prompt,source}}''')
   assert transformation['display']['text']=='<div class="panel">HP 80</div>',transformation
   assert transformation['prompt']['text']==transformation['source'],transformation
   checks.append('Display regex formats HTML while outgoing prompt remains the exact original')
   assert errors==[],errors
   await browser.close()
  details['source_sha256']={name:hashlib.sha256((DEV/name).read_bytes()).hexdigest() for name in ['tavern-regex-v025.js','tavern-html-v025.js']}
  details['scope']='Standalone engine tests in real Chromium; integration covered by separate v025 app suites.'
  (REPORTS/'v025-html-engine-details.json').write_text(json.dumps(details,ensure_ascii=False,indent=2)+'\n')
  finish_report('browser_v025_html',checks)
 except Exception as e:
  finish_report('browser_v025_html',checks,repr(e));raise
if __name__=='__main__':asyncio.run(main())
