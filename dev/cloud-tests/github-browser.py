"""Public client GitHub integration, using independent Chromium profiles and a loopback Git Data fixture."""
import argparse
import importlib.util
import json
import os
import shutil
import sys
import threading
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, Request, build_opener

from playwright.sync_api import expect, sync_playwright

from mock_site import KEY as MODEL_KEY, MockSite

ROOT = Path(__file__).resolve().parents[2]
ORIGIN = 'https://slothtale.test'
API = 'https://api.github.com/repos/synthetic/sync'
TOKEN = 'synthetic-only-github-browser-pat'
MODEL_URL = 'https://api.deepseek.com/chat/completions'
BRIDGE = """
window.ghTest = {
  status:syncGithubStatusV030, bind:syncGithubBindV030, unbind:syncGithubUnbindV030,
  inspect:syncGithubDiagnoseV035, rebuild:syncGithubRebuildV030, config:syncGithubConfigV030, sync:mzSync,
  get ready(){return uiReady && !loading && !operationBusy && !mzRunning},
  get started(){return mzSyncStarted}, get active(){return currentChat?.id},
  automaticBackup:()=>SlothCloud.suppressAutoBackupDownload(),
  backup:fullBackup, hasToken:async id=>!!await db.getSecret('sync-cred:github:'+id),
  role:id=>db.getCharacter(id), chat:id=>db.getChat(id),
  mapped:id=>mzChatCloud(id), link:id=>mzCards.get(id)?.remoteId,
  localChat:id=>mzManifest?.chats[id]?.localId, open:id=>selectChat(id),
  remoteChat:id=>syncAdapterV030().get('chats',id),
  remoteIds:async()=> (await syncAdapterV030().list('chats')).rows.filter(row=>!row.deleted).map(row=>row.id),
  async edit(id,content) {
    const chat=await db.getChat(id);
    chat.messages[0].content=content;
    chat.updatedAt=iso();
    await db.putChat(chat);
    if(currentChat?.id===id) currentChat=chat;
    noteSiteChatSave(id);
  },
  async localContents() {
    const rows=await db.listChats({includeDeleted:true});
    return Promise.all(rows.map(async row=>(await db.getChat(row.id)).messages[0]?.content));
  },
  async seedRole(raw) {
    const imported=await Content.importCardFile(new File([JSON.stringify(raw)],'Lina-synthetic.json',
      {type:'application/json'}),{openZip:Zip.open});
    const role={...imported,id:uid(),displayName:raw.data.name,mode:'rp',createdAt:iso(),updatedAt:iso(),
      cardVersion:1,lore:[],avatar:'',supplement:'',tracker:{enabled:false},referenceSettings:{mode:'keyword',budget:1200,timeout:8}};
    tavernApplyCardV025(role);
    await db.putRoleVersion(role,roleHistoryKey(role.id),[roleInitial(role,'合成验收')],'card-create');
    await reloadCharacters();
    return role;
  },
  async draft(raw,key) {
    const role=await this.seedRole(raw);
    currentCharacter=role;
    liveKeys.set(secretId(),key);
    Object.assign(mzPrefs,{consent:true,defaultCloud:true,autoPrivate:false});
    mzSavePrefs();
    const chat=await createChat({draft:true});
    chat.title='Lina 合成对话';
    chat.titleSet=true;
    return {role:role.id,chat:chat.id};
  },
  async seed(raw) {
    const role=await this.seedRole(raw);
    const chat={id:uid(),characterId:role.id,title:'Lina 合成对话',createdAt:iso(),updatedAt:iso(),
      messages:[{role:'user',id:uid(),content:'合成灯塔日志',createdAt:iso()}]};
    await db.putChat(chat);
    await mzSetCloud(chat,{approvedPrivate:true});await mzSync();
    await selectChat(chat.id);
    return this.published({role:role.id,chat:chat.id});
  },
  published(ids) {
    const [remoteChat,entry]=Object.entries(mzManifest.chats).find(([,e])=>e.localId===ids.chat);
    if(!entry.rev)throw Error('Chat was not published');
    return {...ids,remoteChat,remoteCard:entry.characterRef};
  }
};
"""


# The mock service listens on loopback; an opener without proxies keeps HTTP_PROXY and friends out of it.
DIRECT = build_opener(ProxyHandler({}))


def git(origin, path, method='GET', value=None):
    data = None if value is None else json.dumps(value).encode()
    with DIRECT.open(Request(origin + path, method=method, data=data,
                             headers={'Content-Type': 'application/json'}), timeout=15) as response:
        return json.load(response)


def erase(origin, ids, group):
    head = git(origin, '/git/ref/heads/main')['object']['sha']
    root = git(origin, '/git/commits/' + head)['tree']['sha']
    rows = git(origin, '/git/trees/' + root + '?recursive=1')['tree']
    edits = []
    for kind, remote in [('chats', ids['remoteChat']), ('cards', ids['remoteCard'])]:
        entry, = [e for e in rows if f'/{group}/{kind}/' in e['path'] and e['path'].endswith('/' + remote + '.json')]
        edits.append({'path':entry['path'], 'mode':'100644', 'type':'blob', 'sha':None})
    tree = git(origin, '/git/trees', 'POST', {'base_tree':root,'tree':edits})['sha']
    sha = git(origin, '/git/commits', 'POST', {'tree':tree,'parents':[head],'message':'synthetic recovery fixture'})['sha']
    git(origin, '/git/refs/heads/main', 'PATCH', {'sha':sha,'force':False})


def run(html_path):
    mock_path = Path(__file__).resolve().with_name('mock_github.py')
    spec = importlib.util.spec_from_file_location('mock_github', mock_path)
    mock = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mock)
    html = html_path.read_text(encoding='utf-8')
    assert html.count('\nstart();') == 1 and 'function syncGithubBindV030' in html
    html = html.replace('\nstart();', '\n' + BRIDGE + '\nstart();')
    lina = json.loads((ROOT/'dev/regression/测试卡/v028_synthetic/Lina_Shared_CCv2.json').read_text(encoding='utf-8'))
    violations, methods, write_requests = [], set(), []
    model = MockSite()
    with ThreadingHTTPServer(('127.0.0.1', 0), mock.Handler) as server, sync_playwright() as pw:
        server.state = mock.Fixture()
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        origin = f'http://127.0.0.1:{server.server_port}' + mock.PREFIX
        browser = pw.chromium.launch(executable_path=os.environ.get('MIZUKI_CHROME') or shutil.which('chromium'),
                                     args=['--no-sandbox'])

        def intercept(route):
            req = route.request
            parts = urlsplit(req.url)
            github = req.url == API or req.url.startswith(API + '/')
            headers = dict(req.all_headers())
            auth = headers.pop('authorization', None)
            expected_auth = ('Bearer ' + TOKEN if github else
                             'Bearer ' + MODEL_KEY if req.url == MODEL_URL and req.method == 'POST' else None)
            if (TOKEN in req.url or TOKEN in (req.post_data or '') or any(TOKEN in v for v in headers.values())
                    or auth != expected_auth or parts.path.startswith('/api/')):
                violations.append('unexpected credential destination or site request')
                return route.abort()
            if github:
                methods.add(req.method)
                if req.method != 'GET':
                    write_requests.append(req.method)
                # The fake PAT is verified above and stripped before forwarding to loopback.
                response = route.fetch(url=origin + req.url[len(API):], headers={'Accept':headers['accept'],
                                       'Content-Type':'application/json'}, max_redirects=0)
                return route.fulfill(response=response)
            if req.url == ORIGIN + '/':
                return route.fulfill(content_type='text/html; charset=utf-8', body=html)
            if req.url == MODEL_URL:
                return model.intercept(route, 'synthetic@example.test', html, lambda: False)
            return route.abort()

        def device():
            ctx = browser.new_context(service_workers='block')
            ctx.add_init_script("if(window.top===window){localStorage.setItem('sloth-usage-notice','1')}")
            ctx.route('**/*', intercept)
            page = ctx.new_page()
            page.set_default_timeout(30000)
            page.goto(ORIGIN)
            page.wait_for_function('window.ghTest?.ready')
            # The first-run setup dialog can open a moment after ready; wait briefly for it
            # instead of sampling once (a late dialog intercepted every later click).
            try:
                page.locator('#setupDialog[open]').wait_for(state='visible', timeout=3000)
            except Exception:
                pass
            if page.locator('#setupDialog[open]').count():
                page.locator('#setupLater').click()
                page.locator('#setupDialog').wait_for(state='hidden', timeout=10000)
                page.wait_for_function('ghTest.ready')
            return page

        def bind(page, create):
            page.evaluate("o=>{void ghTest.bind(o).catch(e=>{window.bindError=e.message})}",
                          {'owner':'synthetic','repo':'sync','token':TOKEN,'create':create})
            page.wait_for_function("window.ghTest?.started && ghTest.ready && ghTest.status().state==='ready'")

        def clean(page):
            assert TOKEN not in page.evaluate("JSON.stringify(localStorage)")
            assert TOKEN not in json.dumps(page.evaluate("ghTest.backup()"))
            assert TOKEN not in page.locator('body').inner_text()
            assert not page.evaluate("ghTest.automaticBackup()")
            assert page.evaluate("localStorage.getItem('mizuki.site.account')") is None
            assert page.locator('#mzSiteBtn').is_hidden()

        try:
            a = device()
            # A failed bind must not persist configuration or a credential.
            error = a.evaluate("""async token=>{try{await ghTest.bind({owner:'synthetic',repo:'sync',token,create:false})}
                catch(e){return {status:e.status,message:e.message}}}""", TOKEN)
            assert error['status'] == 503 and TOKEN not in error['message']
            assert a.evaluate("ghTest.config()") is None and not a.evaluate("ghTest.hasToken(17)")
            bind(a, True)
            ids = a.evaluate("([raw,key])=>ghTest.draft(raw,key)", [lina, MODEL_KEY])
            a.locator('#messageBox').fill('合成灯塔日志')
            a.locator('#send').click()
            consent = a.locator('#mzChoice[open]')
            expect(consent).to_contain_text('这张卡会一起上传')
            consent.get_by_role('button', name='上传并发送').click()
            expect(a.locator('#toast')).to_have_text('正在上传角色卡，第一次会慢一点')
            expect(a.locator('#toast')).to_be_visible()
            expect(a.locator('#chatContent')).to_contain_text('测试回复 1')
            a.wait_for_function('ghTest.ready')
            a.evaluate("ghTest.sync()")
            ids = a.evaluate("ids=>ghTest.published(ids)", ids)
            assert a.evaluate("id=>ghTest.link(id)", ids['role']) == ids['remoteCard']
            a.locator('#wsNavItems [data-path=characters]').click()
            card = a.locator('.ws-role-card').filter(has_text=lina['data']['name'])
            expect(card.get_by_text('🔒 私人', exact=True)).to_be_visible()
            expect(card.get_by_text('我发布的 · 第 1 版', exact=True)).to_be_visible()
            a.evaluate("id=>ghTest.open(id)", ids['chat'])
            a.reload()
            a.wait_for_function("window.ghTest?.started && ghTest.ready")
            assert a.evaluate("ghTest.active") == ids['chat']
            assert a.evaluate("id=>ghTest.link(id)", ids['role']) == ids['remoteCard']
            clean(a)

            b = device()
            bind(b, False)
            assert b.evaluate("ghTest.config()") == a.evaluate("ghTest.config()")
            local = b.evaluate("id=>ghTest.localChat(id)", ids['remoteChat'])
            assert local
            b.evaluate("id=>ghTest.open(id)", local)
            remote_chat = b.evaluate("id=>ghTest.chat(id)", local)
            remote_role = b.evaluate("id=>ghTest.role(id)", remote_chat['characterId'])
            assert remote_chat['messages'][0]['content'] == '合成灯塔日志'
            assert remote_role['displayName'] == lina['data']['name']
            assert remote_role['cloudSource']['scope'] == 'github:17'
            clean(b)
            prior_head = git(origin, '/git/ref/heads/main')['object']['sha']
            kept = a.evaluate('raw=>ghTest.seed(raw)', lina)
            b.evaluate('ghTest.sync()')
            b.wait_for_function('ghTest.ready')
            with server.state.lock:
                advanced = server.state.head
                assert prior_head != advanced
                server.state.head = prior_head
            try:
                b.evaluate('ghTest.sync()')
                status = b.evaluate('ghTest.status()')
                assert status['state'] == 'readonly' and status['reason'] == 'HistoryRewritten'
                history_edit = '合成：历史回退后保留的本机编辑'
                b.evaluate('([id,text])=>ghTest.edit(id,text)', [local, history_edit])
                writes_before = len(write_requests)
                result = b.evaluate('ghTest.rebuild()')
                assert result['state'] == 'readonly'
                assert b.evaluate('ghTest.status()')['reason'] == 'HistoryRewritten'
                assert history_edit in b.evaluate('ghTest.localContents()')
                assert len(write_requests) == writes_before
                assert git(origin, '/git/ref/heads/main')['object']['sha'] == prior_head
            finally:
                b.context.close()
                with server.state.lock:
                    server.state.head = advanced
            erase(origin, ids, 'objects')
            a.evaluate("ghTest.sync()")
            assert a.evaluate("ghTest.status()")['reason'] == 'MissingDescriptor'
            writes_before = len(write_requests)
            status = a.evaluate("ghTest.rebuild()")
            assert status['state'] == 'readonly' and status['reason'] == 'MissingDescriptor'
            assert not status['verified']
            assert a.evaluate("id=>ghTest.mapped(id)", ids['chat'])
            assert len(write_requests) == writes_before
            # Reload before any inspection: the first ordinary failure already blocked this scope.
            a.reload()
            a.wait_for_function("window.ghTest?.ready && ghTest.status().state==='readonly'")
            result = a.evaluate("ghTest.inspect()")
            assert result['complete'] and any(i['reason']=='MissingDescriptor' for i in result['issues'])
            assert a.evaluate("id=>ghTest.mapped(id)", ids['chat'])
            edit = '合成：只读期间追加的记录'
            a.evaluate("([id,text])=>ghTest.edit(id,text)", [kept['chat'], edit])
            erase(origin, ids, 'bodies')
            head = git(origin, '/git/ref/heads/main')['object']['sha']
            result = a.evaluate("ghTest.inspect()")
            assert result['complete'] and result['head'] == head
            assert any(i['reason']=='MissingBoth' and i['copies'] for i in result['issues'])
            status = a.evaluate("ghTest.rebuild()")
            assert status['state'] == 'readonly' and status['verified']
            a.evaluate("ghTest.sync()")
            assert len(write_requests) == writes_before
            assert a.evaluate("ghTest.status()")['state'] == 'readonly'
            assert git(origin, '/git/ref/heads/main')['object']['sha'] == head
            assert a.evaluate("id=>ghTest.mapped(id)", ids['chat'])
            assert a.evaluate("id=>ghTest.link(id)", ids['role'])
            assert a.evaluate("id=>ghTest.chat(id)", ids['chat'])['title'] == 'Lina 合成对话'
            assert a.evaluate("ghTest.localContents()").count(edit) == 1
            with a.expect_navigation():
                a.evaluate("void ghTest.unbind({forgetToken:true})")
            a.wait_for_function("window.ghTest?.ready")
            assert a.evaluate("ghTest.config()") is None and not a.evaluate("ghTest.hasToken(17)")
            assert a.evaluate("id=>ghTest.role(id)", ids['role'])['displayName'] == lina['data']['name']
            assert a.evaluate("id=>ghTest.chat(id)", ids['chat'])['messages'][0]['content'] == '合成灯塔日志'
            clean(a)
            assert not violations and {'GET','POST','PATCH'} <= methods
            print('PASS: first send, upload toast, persistent private card link, two devices, read-only recovery, local data and request isolation')
        finally:
            browser.close()
            server.shutdown()
            worker.join()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('html', nargs='?', type=Path, default=ROOT/'build/public/public/index.html')
    run(parser.parse_args().html)
