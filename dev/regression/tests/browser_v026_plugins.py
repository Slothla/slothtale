import asyncio

import json

from pathlib import Path

from urllib.parse import urlparse

from playwright.async_api import expect

from browser_v016 import act, SyntheticModel

from browser_common import APP, REPORTS, choose_rp, open_settings, send, start_role_chat, finish_report, CACHE_IMPORT_OPEN_V029, finish_cache_import_v029

from browser_mock import CORS, handle, usage

from browser_v026_support import V026BrowserSession, V026Handler, ENHANCED_ARGS, init_v026 as init

DEV = Path(__file__).resolve().parents[2]

PROJECT = DEV.parent

PACK = PROJECT / 'plugins-v026'

CARDS = Path(__file__).resolve().parents[1] / '测试卡/v026_synthetic'

BRIDGE = r"""
Object.assign(v016, {
 plugins026:()=>scriptPluginsV026.map(p=>({id:p.id,manifest:p.manifest,bytes:p.bytes,enabled:p.enabled,source:p.source,sha256:p.sha256,code:p.code})),
 pluginMeta026:()=>db.getMeta(SCRIPT_PLUGIN_META_V026),
 scriptState026:()=>({frames:[...scriptFramesV026.values()].map(r=>({key:r.key,messageId:r.messageId,panel:r.panel,state:r.sandbox?.getState()})),
   logs:[...(scriptLogsV026.get(currentCharacter?.id)||[])],permissions:scriptPermissionsV026(),resolved:MizukiPluginFormatV026.resolve(scriptPluginsV026,currentCharacter).plugins.map(p=>p.id)}),
 parse026:raw=>Content.importCardFile(new File([JSON.stringify(raw)],'Lina-synthetic-v026.json',{type:'application/json'}),{openZip:Zip.open}),
 exportBackup026:()=>exportBackup(true),
 fullBackup026:()=>fullBackup(),
 exportCard026:()=>exportCharacter(currentCharacter),
 preview026:()=>{const chat=clone(currentChat);const messages=promptMessages(chat,{showLore:false,preview:true});return {messages,assembly:tavernAssemblyV025.get(chat)};},
 allRoles026:()=>db.listCharacters(),
 select026:id=>selectChat(id),
});
"""

class PluginHandler(V026Handler):
    requests = []

    def do_GET(self):
        parsed = urlparse(self.path)
        self.requests.append(self.path)
        if parsed.path.startswith('/plugins/') and '/' not in parsed.path.removeprefix('/plugins/'):
            file = PACK / parsed.path.removeprefix('/plugins/')
            if not file.is_file():
                self.send_error(404)
                return
            data = file.read_bytes()
            kind = 'application/json' if file.suffix == '.json' else 'application/javascript'
        else:
            return super().do_GET()
        self.send_response(200)
        self.send_header('Content-Type', kind)
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

class PluginModel(SyntheticModel):
    def __init__(self):
        super().__init__()
        self.reply = 'Lina 点点头。今天的散步路线已经记在这份合成记录里。'

    async def route(self, route):
        if route.request.method == 'OPTIONS':
            return await handle(route)
        packet = json.loads(route.request.post_data)
        self.packets.append(('chat', packet))
        if packet.get('stream'):
            chunks = [{'choices': [{'index': 0, 'delta': {'content': self.reply[i:i + 40]}}]} for i in range(0, len(self.reply), 40)]
            chunks += [{'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}]}, {'choices': [], 'usage': usage()}]
            await route.fulfill(status=200, headers=CORS, content_type='text/event-stream', body=''.join('data: ' + json.dumps(c, ensure_ascii=False) + '\n\n' for c in chunks) + 'data: [DONE]\n\n')
        else:
            await route.fulfill(status=200, headers=CORS, json={'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': self.reply}, 'finish_reason': 'stop'}], 'usage': usage()})

async def shot(page, name):
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'Horizontal overflow'
    # Let the real transient toast expire; a modal may correctly prevent
    # clicking it while an import report is open.
    await expect(page.locator('#toast')).to_be_hidden(timeout=4000)
    await page.mouse.move(0, 0)
    await page.screenshot(path=str(REPORTS / f'v026_plugins_{name}_Lina.png'), animations='disabled')

async def import_card(page, filename, version26=True):
    await act(page, 'go', 'create')
    await page.get_by_role('button', name='导入酒馆角色卡（V1 / V2 / V3，JSON / PNG / CHARX）', exact=True).click()
    await page.set_input_files('#characterFile', str(CARDS / filename))
    # Create defaults to a chosen mode in recent builds. The chooser is only
    # present when the actual import flow needs it.
    await page.wait_for_function("() => document.getElementById('mzChoice')?.open || document.getElementById('v016Details')?.open || document.getElementById('app').dataset.wsPage==='character' || (" + CACHE_IMPORT_OPEN_V029 + ")")
    if await page.locator('#mzChoice[open]').count():
        await choose_rp(page)
    await finish_cache_import_v029(page)
    await page.wait_for_function("!window.v016.busy() && document.getElementById('app').dataset.wsPage==='character'")
    role = await act(page, 'role')
    assert role['name'].startswith('Lina')
    report = role.get('cardImportReport', {})
    if await page.locator('#v016Details[open]').count():
        if version26:
            await expect(page.locator('#v016DetailsBody')).to_contain_text('酒馆助手')
            await expect(page.locator('#v016DetailsBody')).to_contain_text('需要')
            await shot(page, 'import_report_' + ('mvu' if 'MVU' in filename else 'frontend' if 'Frontend' in filename else 'status'))
        else:
            await expect(page.locator('#v016DetailsBody')).to_contain_text('extensions.tavern_helper')
        await page.locator('#v016Details [data-close="v016Details"]').click()
    return role, report

async def wait_frame(page, selector, timeout=30000):
    end = asyncio.get_running_loop().time() + timeout / 1000
    while asyncio.get_running_loop().time() < end:
        for frame in page.frames:
            if frame == page.main_frame:
                continue
            try:
                if await frame.locator(selector).count():
                    return frame
            except Exception:
                pass
        await asyncio.sleep(.1)
    state = await act(page, 'scriptState026')
    raise AssertionError({'missing_frame': selector, 'state': state})
