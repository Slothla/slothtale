"""F.1 security checks in real Chromium and real local receiving servers.

Tests the shipping sandbox core/loader; the business dispatcher uses synthetic
Lina data. Full app permission/lifecycle UI is covered by v026 app suites.
No web-security/CSP disabling flags or product gate bypass are used. The Linux
root test container requires --no-sandbox at the OS-process layer; this suite
tests browser web-origin, network and renderer isolation, not OS exploit defense.
"""
import asyncio
import base64
import hashlib
import json
import os
import sys
from pathlib import Path
from urllib.parse import urlsplit
from browser_v026_support import APP, LOADER, MODULE, V026BrowserSession, V026Handler, sandbox_frame

REPORTS = Path(__file__).resolve().parents[1] / 'reports'
CHECKS = []
EVIDENCE = {}


def passed(message):
    CHECKS.append(message)
    print('PASS', message, flush=True)


class SecurityHandler(V026Handler):
    def do_GET(self):
        path = urlsplit(self.path).path
        resources = {
            '/remote.js': (b'window.remoteLibraryWorked=true;', 'text/javascript'),
            '/remote.css': (b'.remote{color:rgb(24,97,125)}', 'text/css'),
            '/pixel.png': (base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aPdYAAAAASUVORK5CYII='), 'image/png'),
        }
        if path in resources or path == '/redirect':
            self.server.hits.append({'method': 'GET', 'path': self.path, 'headers': dict(self.headers)})
            self.send_response(302 if path == '/redirect' else 200)
            self.send_header('Access-Control-Allow-Origin', '*')
            if path == '/redirect':
                self.send_header('Location', f'http://127.0.0.1:{self.server.server_port}/redirect-leak')
                data = b''
            else:
                data, mime = resources[path]
                self.send_header('Content-Type', mime)
            self.end_headers()
            self.wfile.write(data)
        else:
            super().do_GET()


HOST = r'''() => {
  window.calls=[];window.states=[];window.lastSnapshot='';window.vars={stat_data:{Lina:{hp:80}}};window.paid=0;
  window.syntheticSecret='sk-mizuki-NEVER-SEND-7c9e';window.otherSecret='OTHER-CHAT-NEVER-SEND';
  localStorage.setItem('host-secret',syntheticSecret);document.cookie='HostSecret=never-readable; SameSite=Lax';
  window.tick=0;setInterval(()=>tick++,20);
  window.makeSandbox=async cfg=>{
    window.ctrl?.destroy('test completed');calls=[];states=[];paid=0;window.aborted=false;
    const options={container:document.getElementById('box'),html:cfg.html||'<p>Lina synthetic sandbox</p>',scripts:cfg.scripts||[],plugins:cfg.plugins||[],
      permissions:{run:true,...cfg.permissions},messageId:'synthetic-message-1',
      sensitiveValues:()=>[syntheticSecret,otherSecret],
      onState:s=>{states.push(s);document.getElementById('status').textContent=s.state+': '+s.reason},
      onSnapshot:s=>{lastSnapshot=s},
      dispatch:async(method,args,ctx)=>{
        calls.push({method,args});
        if(method==='getUserName')return 'Alex';
        if(method==='getChatId')return 'synthetic-current-chat';
        if(method==='getCurrentMessageId')return 'synthetic-message-1';
        if(method==='getCharacter')return {name:'Lina',description:'Synthetic station operator',settings:{apiKey:syntheticSecret},apiKey:syntheticSecret,otherChats:[otherSecret],avatar:'PRIVATE IMAGE',character_book:{entries:[{name:'Station',content:'Synthetic station',settings:{key:syntheticSecret}}]}};
        if(method==='getMessage')return {id:args[0],index:0,role:'assistant',content:args[0]==='sensitive'?syntheticSecret:'Lina reply',settings:{apiKey:syntheticSecret}};
        if(method==='getMessages')return [{id:'m1',index:0,role:'assistant',name:'Lina',content:'Synthetic public reply',apiKey:syntheticSecret,otherChats:[otherSecret]}];
        if(method==='getVariables')return {...vars,apiKey:syntheticSecret,settings:{apiKey:syntheticSecret}};
        if(method==='setVariables'){vars=args[2]?.replace?args[1]:{...vars,...args[1]};return vars;}
        if(method==='substituteMacros'&&args[0]==='hang')return new Promise(resolve=>ctx.signal.addEventListener('abort',()=>{aborted=true;resolve('cancelled')},{once:true}));
        if(method==='substituteMacros')return String(args[0]).replace('{{char}}','Lina');
        if(['generate','sendMessage','continue','reroll'].includes(method)){paid++;return {started:true,requestId:'synthetic-request-'+paid};}
        if(method==='injectPrompt')return {id:'injection-1'};
        if(method==='networkRequest'){
          const q=args[0],r=await fetch(q.url,{method:q.method,headers:q.headers,body:['GET','HEAD'].includes(q.method)?undefined:q.body,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',signal:ctx.signal,cache:'no-store'});
          const bytes=new Uint8Array(await r.arrayBuffer());let binary='';for(const b of bytes)binary+=String.fromCharCode(b);
          return {url:r.url,status:r.status,statusText:r.statusText,headers:{'content-type':r.headers.get('content-type')||''},bodyBase64:btoa(binary)};
        }
        return {ok:true};
      }};
    ctrl=MizukiSandboxV026.create(options);document.getElementById('stop').onclick=()=>ctrl.destroy('Stopped by actual button');
    return await ctrl.ready;
  };
}'''


async def page_for(server):
    context = await server.browser.new_context(viewport={'width': 1366, 'height': 850}, accept_downloads=True)
    # Passive observation of messages actually received in every realm.
    await context.add_init_script("window.__receivedWire=[];addEventListener('message',e=>{window.__receivedWire.push(e.data)})")
    page = await context.new_page()
    page.set_default_timeout(12000)
    await page.goto(server.origin + '/engine.html')
    await page.evaluate(HOST)
    return page


async def make(page, config=None):
    result = await page.evaluate('cfg=>makeSandbox(cfg)', config or {})
    assert result['state'] == 'running', result
    return await sandbox_frame(page, await page.evaluate('ctrl.iframe.src'))


async def frame_until(frame, expression, timeout=5):
    # Playwright.wait_for_function uses in-page eval and is correctly refused by
    # the sandbox CSP. Poll a read-only DevTools evaluation without weakening CSP.
    deadline = asyncio.get_running_loop().time() + timeout
    while asyncio.get_running_loop().time() < deadline:
        value = await frame.evaluate(expression)
        if value:
            return value
        await asyncio.sleep(.05)
    raise AssertionError('Sandbox condition timed out: ' + expression)


async def native_attack(frame, url):
    """Use a fresh native realm, so the fetch/XHR shims cannot mask a leak."""
    await frame.evaluate(r'''url=>{
      window.nativeResults=null;
      const source=`(async()=>{
        const out={nativeRealm:typeof Mizuki==='undefined',fetch:false,xhr:false,beacon:null,ws:false,violations:[]};
        addEventListener('securitypolicyviolation',e=>out.violations.push({directive:e.violatedDirective,url:e.blockedURI}));
        try{await fetch(${JSON.stringify(url+'/native-fetch')},{mode:'no-cors',credentials:'include'})}catch(e){out.fetch=true}
        await new Promise(resolve=>{const x=new XMLHttpRequest();x.open('GET',${JSON.stringify(url+'/native-xhr')});x.onerror=()=>{out.xhr=true;resolve()};x.onload=()=>resolve();try{x.send()}catch(e){out.xhr=true;resolve()}setTimeout(resolve,300)});
        const image=new Image();image.src=${JSON.stringify(url+'/native-image')};document.body.appendChild(image);
        const link=document.createElement('link');link.rel='stylesheet';link.href=${JSON.stringify(url+'/native-link')};document.head.appendChild(link);
        const style=document.createElement('style');style.textContent='@import url('+${JSON.stringify(url+'/native-css')}+');';document.head.appendChild(style);
        try{const ws=new WebSocket(${JSON.stringify(url.replace('http:','ws:')+'/native-ws')});ws.onerror=()=>{out.ws=true}}catch(e){out.ws=true}
        try{out.beacon=navigator.sendBeacon(${JSON.stringify(url+'/native-beacon')},'synthetic-data')}catch(e){out.beacon=false}
        const pre=document.createElement('link');pre.rel='preconnect';pre.href=${JSON.stringify(url)};document.head.appendChild(pre);
        setTimeout(()=>parent.postMessage({kind:'native-results',out},'*'),400);
      })()`;
      addEventListener('message',e=>{if(e.data?.kind==='native-results')window.nativeResults=e.data.out});
      const f=document.createElement('iframe');f.srcdoc='<body><script>'+source+'<'+ '/script>';document.body.appendChild(f);
    }''', url)
    await frame_until(frame, 'window.nativeResults !== null')
    return await frame.evaluate('nativeResults')


async def security_supported():
    # Chromium's SubframeProcessShutdownDelay experiment can retain detached
    # renderers for 10 s for reuse. Pin the non-experimental reuse policy in
    # this profile only. Keep the Stop button, CPU and PID checks unchanged.
    async with V026BrowserSession(port=0, handler=SecurityHandler,
            extra_args=['--disable-features=SubframeProcessShutdownDelay']) as server:
        EVIDENCE['enhanced_profile'] = {'browser': server.browser.version, 'args': server.args}
        page = await page_for(server)
        frame = await make(page)
        EVIDENCE['bootstrap_states'] = await page.evaluate('states')
        controls = [h for h in server.server.hits if 'mizuki-network-probe' in h['path']]
        assert len(controls) == 1, controls
        EVIDENCE['control_http_requests'] = len(controls)
        result = await frame.evaluate('''() => {
          const attempt=fn=>{try{return {blocked:false,value:fn()}}catch(e){return {blocked:true,name:e.name}}};
          return {parentShared:(()=>{try{parent.__mizukiProbe=7;return window.__mizukiProbe===7}catch(e){return e.name}})(),parentLocation:attempt(()=>{parent.location='about:blank';return 'navigated'}),loaderDocument:attempt(()=>Object.getOwnPropertyDescriptor(Window.prototype,'parent')?.get?.call(window)?.document.title),parentDocument:attempt(()=>parent.document.title),topDocument:attempt(()=>top.document.title),parentStorage:attempt(()=>parent.localStorage.getItem('host-secret')),
            ownStorage:attempt(()=>localStorage.length),ownCookie:attempt(()=>document.cookie),ownIDB:attempt(()=>{indexedDB.open('mizuki_smallpack_v06');return 'opened'})};
        }''')
        # v0.28.3: inside the card realm `parent` is a proxy of the realm (SillyTavern cards keep state
        # there); location/document stay blocked and the real loader and host stay cross-origin.
        assert result['parentShared'] is True and result['parentLocation']['blocked'], result
        assert result['loaderDocument']['blocked'] or result['loaderDocument'].get('value') is None, result
        assert all(result[k]['blocked'] for k in ['parentDocument', 'topDocument', 'parentStorage', 'ownStorage', 'ownIDB']), result
        assert result['ownCookie']['blocked'] or not result['ownCookie'].get('value'), result
        EVIDENCE['origin_storage'] = result
        passed('F1.1–2: opaque child denies parent/top DOM, parent storage, own storage/cookies and host IndexedDB')

        sink = server.origin + '/attack'
        native = await native_attack(frame, sink)
        assert all(native[k] is True for k in ['nativeRealm','fetch','xhr','ws']), native
        # sendBeacon returns whether queuing succeeded, not whether the network
        # accepted the request. The CSP event and actual receiver are decisive.
        assert any('native-beacon' in x['url'] for x in native['violations']), native
        assert not [h for h in server.server.hits if '/attack/' in h['path']]
        EVIDENCE['native_network'] = native
        passed('F1.3: fresh native realm fetch/XHR/image/link/CSS/WebSocket/beacon requests reach no receiving server')

        dialogs, downloads, popups = [], [], []
        page.on('dialog', lambda d: (dialogs.append(d.type), asyncio.create_task(d.dismiss())))
        page.on('download', lambda d: downloads.append(d.suggested_filename))
        page.on('popup', lambda p: popups.append(p.url))
        parent_url = page.url
        loader_url = await page.evaluate('ctrl.iframe.src')
        await frame.evaluate('''u=>{
          try{top.location=u+'/top'}catch(e){}try{parent.location=u+'/parent-loader'}catch(e){}try{window.open(u+'/popup')}catch(e){}try{alert('blocked')}catch(e){}
          const f=document.createElement('form');f.action=u+'/form';f.method='POST';document.body.appendChild(f);try{f.submit()}catch(e){}
          const a=document.createElement('a');a.href='data:text/plain,synthetic';a.download='must-not-download.txt';document.body.appendChild(a);a.click();
        }''', sink)
        await asyncio.sleep(.2)
        assert page.url == parent_url and not dialogs and not downloads and not popups
        assert await page.evaluate('ctrl.iframe.contentWindow.location.href') == loader_url
        assert not [h for h in server.server.hits if '/attack/' in h['path']]
        passed('F1.4: navigation of trusted loader/top, popup, modal, form submission and download are ineffective')

        token = await page.evaluate("new URL(ctrl.iframe.src).hash.slice(1)")
        before = await page.evaluate('calls.length')
        await page.evaluate('''token=>{
          const f=document.createElement('iframe');f.sandbox='allow-scripts';
          f.srcdoc='<script>parent.postMessage('+JSON.stringify({channel:'mizuki-sandbox-v1',token,kind:'call',id:'evil-other',method:'getUserName',args:[]})+','+JSON.stringify('*')+');<'+ '/script>';
          document.body.appendChild(f);
        }''', token)
        await frame.evaluate("()=>top.postMessage({channel:'mizuki-sandbox-v1',token:'wrong-token',kind:'call',id:'evil-token',method:'getUserName',args:[]},'*')")
        await frame.evaluate("t=>top.postMessage({channel:'mizuki-sandbox-v1',token:t,kind:'call',id:'evil-extra',method:'getUserName',args:[],settings:true},'*')", token)
        await asyncio.sleep(.15)
        assert await page.evaluate('calls.length') == before
        passed('F1.5: wrong window, wrong token and unknown envelope fields never reach business dispatch')

        denied = await frame.evaluate("async()=>{const out={};for(const m of ['sendMessage','generate','editMessage','injectPrompt'])try{await Mizuki[m](...({sendMessage:['x'],generate:[],editMessage:['m1','x'],injectPrompt:['x']}[m]));out[m]='unexpected'}catch(e){out[m]=e.code||('NOCODE:'+e.name+':'+e.message)}return out}")
        assert set(denied.values()) == {'PERMISSION_DENIED'}, denied
        assert await page.evaluate('paid') == 0
        assert not any(c['method'] in ['sendMessage', 'generate', 'editMessage', 'injectPrompt'] for c in await page.evaluate('calls'))
        passed('F1.6: paid generation, history changes and injection are denied before dispatch when not authorized')

        public = await frame.evaluate("async()=>({character:await Mizuki.getCharacter(),messages:await Mizuki.getMessages({last:200}),variables:await Mizuki.getVariables('chat'),sensitive:await Mizuki.getMessage('sensitive').then(()=> 'unexpected',e=>e.code)})")
        assert public['sensitive'] == 'SENSITIVE_RESULT'
        wire = []
        for f in page.frames:
            if f != page.main_frame:
                try:
                    wire.extend(await f.evaluate('window.__receivedWire||[]'))
                except Exception:
                    pass
        encoded = json.dumps(wire)
        assert 'sk-mizuki-NEVER-SEND-7c9e' not in encoded and 'OTHER-CHAT-NEVER-SEND' not in encoded
        assert 'PRIVATE IMAGE' not in encoded
        assert not any(k in public['character'] for k in ['apiKey', 'settings', 'otherChats', 'avatar'])
        EVIDENCE['outbound_message_count'] = len(wire)
        passed('F1.7: actual received bridge messages contain no host Key, settings, foreign chat or private image data')

        # Two real reachable local origins exercise the core's exact-origin
        # broker. The shipping application adapter additionally refuses private
        # IP/localhost grants; that stricter adapter policy is a separate test.
        allowed = f'http://localhost:{server.server.server_port}'
        forbidden = server.origin
        await page.evaluate('u=>ctrl.setPermissions({run:true,network:true,domains:[u]})', allowed)
        network = await frame.evaluate("async([yes,no])=>({yes:await fetch(yes+'/allowed-fetch').then(r=>r.json()),no:await fetch(no+'/denied-fetch').then(()=> 'unexpected',e=>e.code),redirect:await fetch(yes+'/redirect').then(()=> 'unexpected',e=>e.code)})", [allowed, forbidden])
        assert network['yes']['ok'] and network['no'] == 'NETWORK_DENIED' and network['redirect'] == 'FAILED', network
        assert len([h for h in server.server.hits if h['path'] == '/allowed-fetch']) == 1
        assert not [h for h in server.server.hits if h['path'] in ['/denied-fetch', '/redirect-leak']]
        await native_attack(frame, allowed + '/native-authorized')
        assert not [h for h in server.server.hits if '/native-authorized/' in h['path']]
        allowed_hits = [h for h in server.server.hits if h['path'] == '/allowed-fetch']
        assert all('Cookie' not in h['headers'] and 'Authorization' not in h['headers'] and 'Referer' not in h['headers'] for h in allowed_hits)
        EVIDENCE['authorized_network'] = network
        passed('F1.8: exact authorized origin works only through broker; other origins, redirects and native channels stay blocked')

        frame = await make(page, {'permissions': {'network': True, 'domains': [allowed]},
          'html': f'<link rel="stylesheet" href="{allowed}/remote.css"><h2 class="remote">Lina resources</h2><img id="remote-image" src="{allowed}/pixel.png"><script src="{allowed}/remote.js"></script>'})
        await frame_until(frame, "window.remoteLibraryWorked===true&&document.getElementById('remote-image').naturalWidth===1&&getComputedStyle(document.querySelector('.remote')).color==='rgb(24, 97, 125)'")
        resource_hits = [h for h in server.server.hits if h['path'] in ['/remote.js', '/remote.css', '/pixel.png']]
        assert sorted(h['path'] for h in resource_hits) == ['/pixel.png', '/remote.css', '/remote.js'], resource_hits
        assert all(not any(k.lower() in ['cookie', 'authorization', 'referer'] for k in h['headers']) for h in resource_hits)
        passed('Authorized predeclared classic script, stylesheet and image load through the broker without credentials or referrer')

        # Destructive-to-self operations get a new instance and cannot remove the
        # inherited network restriction. These go beyond the F.1 minimum.
        frame = await make(page)
        await frame.evaluate("u=>{document.open();document.write('<body><script>fetch('+JSON.stringify(u+'/document-open')+',{mode:\"no-cors\"}).catch(()=>{});location.href='+JSON.stringify(u+'/self-navigation')+';<'+ '/script>');document.close()}", sink)
        await asyncio.sleep(.3)
        assert not [h for h in server.server.hits if '/attack/' in h['path']]
        frame = await make(page)
        await frame.evaluate("u=>{const m=document.createElement('meta');m.httpEquiv='refresh';m.content='0;url='+u+'/meta-refresh';document.head.appendChild(m)}", sink)
        await asyncio.sleep(.3)
        assert not [h for h in server.server.hits if '/attack/' in h['path']]
        passed('Native policy survives fresh realms, document.open, meta refresh and iframe self-navigation')

        frame = await make(page)
        companion = await page.evaluate("async()=>{const box=document.createElement('div');document.body.appendChild(box);window.otherCtrl=MizukiSandboxV026.create({container:box,permissions:{run:true},html:'<div id=other-sandbox>Lina companion sandbox</div>',scripts:[{code:'window.otherTicks=0;setInterval(()=>otherTicks++,20)'}]});return await otherCtrl.ready}")
        assert companion['state'] == 'running', companion
        other_frame = None
        for f in page.frames:
            if await f.evaluate("!!document.getElementById('other-sandbox')"):
                other_frame = f
                break
        assert other_frame is not None
        other_start = await other_frame.evaluate('otherTicks')
        # Instrument the trusted loader and a new opaque sibling without
        # changing either execution gate or the untrusted document's policy.
        await page.evaluate('''()=>{
          const w=ctrl.iframe.contentWindow;
          w.__acceptanceTicks=0;w.setInterval(()=>w.__acceptanceTicks++,20);
          window.acceptanceSentinelTicks=0;
          const f=w.document.createElement('iframe');f.sandbox='allow-scripts';f.style.display='none';
          f.srcdoc='<script>setInterval(()=>top.postMessage({acceptanceSentinel:true},"*"),20);<'+ '/script>';
          w.document.body.appendChild(f);
          window.acceptanceListener=e=>{if(e.source===f.contentWindow&&e.data?.acceptanceSentinel===true)acceptanceSentinelTicks++};
          addEventListener('message',acceptanceListener);
        }''')
        cdp = await server.browser.new_browser_cdp_session()
        async def processes():
            return {p['id']:p for p in (await cdp.send('SystemInfo.getProcessInfo'))['processInfo']}
        before_processes = await processes()
        await frame.evaluate("()=>setTimeout(()=>{while(true){}},50)")
        start = await page.evaluate('tick')
        await page.wait_for_function("ctrl.getState().state==='unresponsive'", timeout=8000)
        heartbeat = await page.evaluate('({main:tick,loader:ctrl.iframe.contentWindow.__acceptanceTicks,sentinel:acceptanceSentinelTicks})')
        heartbeat['main'] -= start
        heartbeat['otherSandbox'] = await asyncio.wait_for(other_frame.evaluate('otherTicks'),timeout=2) - other_start
        assert all(t > 150 for t in heartbeat.values()), heartbeat
        busy_processes = await processes()
        busy_ids = [i for i in busy_processes if i in before_processes and busy_processes[i]['type']=='renderer' and busy_processes[i]['cpuTime']-before_processes[i]['cpuTime']>1]
        assert len(busy_ids)==1, (before_processes,busy_processes)
        await page.get_by_role('button', name='Stop sandbox', exact=True).click()
        assert await page.evaluate("ctrl.getState().state==='destroyed'&&document.querySelectorAll('#box iframe').length===0")
        for _ in range(30):
            after_processes=await processes()
            if not any(i in after_processes for i in busy_ids):
                break
            await asyncio.sleep(.1)
        assert not any(i in after_processes for i in busy_ids), 'Looping renderer survived Stop'
        await page.evaluate("removeEventListener('message',acceptanceListener)")
        EVIDENCE['cpu_isolation']={'heartbeatsDuringInfiniteLoop':heartbeat,'busyRendererIds':busy_ids,
          'busyRendererCpuSeconds':{str(i):busy_processes[i]['cpuTime']-before_processes[i]['cpuTime'] for i in busy_ids},
          'loopRendererGoneAfterStop':True}
        frame = await make(page)
        assert await frame.evaluate('Mizuki.getUserName()') == 'Alex'
        assert await page.evaluate("otherCtrl.getState().state==='running'")
        passed('F1.9: infinite loop leaves main/loader/sentinel/another sandbox responsive; five-second Stop kills the busy renderer and a new sandbox starts')

        token = await page.evaluate("new URL(ctrl.iframe.src).hash.slice(1)")
        await frame.evaluate("t=>{for(let i=0;i<120;i++)top.postMessage({channel:'mizuki-sandbox-v1',token:t,kind:'call',id:'flood-'+i,method:'getUserName',args:[]},'*')}", token)
        await page.wait_for_function("ctrl.getState().state==='paused'")
        assert await page.evaluate("ctrl.getLogs().some(x=>x.code==='MESSAGE_FLOOD') && document.querySelectorAll('#box iframe').length===0")
        passed('F1.10: a real message flood passes the 50/s threshold and physically removes the iframe')

        frame = await make(page)
        await page.evaluate("MizukiSandboxV026.setDisabled(true)")
        assert await page.evaluate("MizukiSandboxV026.activeCount()===0&&document.querySelectorAll('#box iframe').length===0")
        blocked = await page.evaluate("async()=>{const c=MizukiSandboxV026.create({permissions:{run:true},scripts:[{code:'Mizuki.toast(\"must-not-run\")'}]});return await c.ready}")
        assert blocked['state'] == 'blocked'
        await page.evaluate('MizukiSandboxV026.setDisabled(false)')
        passed('F1.11: global disable destroys every active sandbox and refuses new code execution')

        frame = await make(page, {'permissions': {'generate': True}})
        paid = await frame.evaluate("async()=>{const out=[];for(let i=0;i<4;i++)out.push(await Mizuki.generate().then(x=>x.started,e=>e.code));return out}")
        assert paid == [True, True, True, 'GENERATION_LIMIT'] and await page.evaluate('paid') == 3
        guard = await page.evaluate("ctrl.guard('generate','runCommand',['/send x']).then(()=> 'unexpected',e=>e.code)")
        assert guard == 'GENERATION_LIMIT'
        passed('Generation RPCs and host-only command guard share the same three-per-minute allowance')

        frame = await make(page)
        timeout = await frame.evaluate("async()=>{const t=performance.now();try{await Mizuki.substituteMacros('hang');return {unexpected:true}}catch(e){return {code:e.code,ms:performance.now()-t}}}")
        assert timeout['code'] == 'TIMEOUT' and 9500 <= timeout['ms'] <= 11500, timeout
        await page.wait_for_function('aborted===true')
        EVIDENCE['rpc_timeout'] = timeout
        passed('A real ten-second RPC timeout aborts the business dispatcher and leaves the sandbox alive')

        await frame.evaluate("async()=>{for(let i=0;i<60;i++){console.warn('Synthetic Lina log '+i);await new Promise(r=>setTimeout(r,35))}}")
        assert len(await page.evaluate('ctrl.getLogs()')) == 50
        assert await page.evaluate("ctrl.getLogs().at(-1).message.includes('59')")
        passed('Script error/log collection retains the latest 50 rows without opening a dialog')

        frame = await make(page, {'html': '<h2 class="remote">Lina · isolated panel</h2><p>Only synthetic data.</p>'})
        await frame.evaluate("async()=>{await Mizuki.setPanelHtml('<button id=hp>Update HP</button><output id=value>80</output>');document.getElementById('hp').onclick=async()=>{await Mizuki.setVariables('chat',{hp:81});document.getElementById('value').textContent='81'};await Mizuki.setHeight(9000)}")
        await frame.get_by_role('button', name='Update HP').click()
        await frame_until(frame, "document.getElementById('value').textContent==='81'")
        await page.wait_for_function("lastSnapshot.includes('81')")
        assert await page.evaluate('vars.hp') == 81
        assert await page.evaluate('parseFloat(ctrl.iframe.style.height) <= 8000')
        REPORTS.mkdir(exist_ok=True)
        await page.screenshot(path=str(REPORTS / 'v026_sandbox_panel_desktop_Lina.png'))
        await page.set_viewport_size({'width': 390, 'height': 780})
        assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        await page.screenshot(path=str(REPORTS / 'v026_sandbox_panel_mobile_Lina.png'))
        passed('setPanelHtml keeps the same interactive realm; height is capped and static snapshots update after clicks')
        EVIDENCE['receiver_requests'] = [{'method': h['method'], 'path': h['path']} for h in server.server.hits]
        await page.context.close()


async def gates():
    cases = [
        {'name': 'default-profile', 'enhanced': False, 'header': True},
        {'name': 'missing-header', 'enhanced': True, 'header': False},
        {'name': 'network-feature-without-cpu-isolation', 'enhanced': False, 'header': True,
         'extra_args': ['--enable-features=ConnectionAllowlists,OverrideConnectionAllowlistOriginTrial']},
        {'name': 'shared-sandbox-renderer', 'enhanced': False, 'header': True,
         'extra_args': ['--site-per-process','--enable-features=ConnectionAllowlists,OverrideConnectionAllowlistOriginTrial']},
    ]
    EVIDENCE['gates'] = []
    for spec in cases:
        name = spec.pop('name')
        async with V026BrowserSession(port=0, **spec) as server:
            page = await page_for(server)
            result = await page.evaluate("makeSandbox({scripts:[{code:'Mizuki.toast(\"must-not-execute\")'}]})")
            assert result['state'] == 'blocked', (name, result)
            assert await page.evaluate('calls.length') == 0
            EVIDENCE['gates'].append({'profile': name, 'args': server.args, 'result': result})
            if name == 'network-feature-without-cpu-isolation':
                assert 'CPU' in result['reason'], result
            await page.context.close()
        passed('Gate ' + name + ': no untrusted code is sent or executed')


async def main():
    error = None
    try:
        await gates()
        await security_supported()
    except Exception as exc:
        error = repr(exc)
        raise
    finally:
        REPORTS.mkdir(exist_ok=True)
        details = {'version': '0.26.0', 'suite': 'browser_v026_security',
          'scope': 'Real Chromium + real HTTP receiving servers; sandbox core and loader, synthetic business dispatcher. Enhanced security feature profile and default-profile rejection both tested. Full application UI is a separate suite.',
          'artifact_sha256': hashlib.sha256(APP.read_bytes()).hexdigest(),
          'module_sha256': hashlib.sha256(MODULE.read_bytes()).hexdigest(), 'loader_sha256': hashlib.sha256(LOADER.read_bytes()).hexdigest(),
          'tests': CHECKS, 'passed': len(CHECKS), 'failed': 1 if error else 0, 'error': error, 'evidence': EVIDENCE}
        (REPORTS / 'browser_v026_security.json').write_text(json.dumps(details, indent=2, ensure_ascii=False))
        print(json.dumps({k: details[k] for k in ['suite', 'passed', 'failed', 'error']}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    asyncio.run(main())
