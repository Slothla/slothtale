"""O1：内置示范卡（周迟）与“恢复内置示范卡”入口，真实 Chromium + 真实 IndexedDB。

只用 examples/ 里的公开示范卡和 Lina 合成卡。“旧内置卡”用 Lina 合成数据冒充
id 'mizuki' 的旧记录。模型请求全部由 Playwright 路由在本机应答，不联网。
页面由路由直接提供（不占用本机端口），headless，临时 profile。

    python3 dev/regression/tests/browser_v030_o1_builtin.py --html release/index.html
"""

import argparse

import asyncio

import hashlib

import json

import os

import re

from pathlib import Path

REPO = Path(__file__).resolve().parents[3]

STARTER = REPO / 'examples/starter/Zhou_Chi'

LINA = REPO / 'dev/regression/测试卡/Lina_Hart'

ORIGIN = 'http://127.0.0.1:18771'

LOCKED_STORAGE_KEY = 'mizuki_local_rp_v01_5b730e3d64ae'

LEGACY_NAME = 'Lina Hart（合成旧内置）'

FIRST_LINE = '合成第一句：你好。'

CARD_KEYS = ('name', 'displayName', 'intro', 'od', 'cardV2', 'tracker', 'builtInRev')

CONFIRM = '用当前版本的内置示范卡（周迟）替换角色『' + LEGACY_NAME + '』的设定？聊天记录保留；替换前的设定会存进版本历史。'

READ = """async([store,key])=>{
 const open=indexedDB.open('mizuki_smallpack_v06');
 const db=await new Promise((ok,no)=>{open.onsuccess=()=>ok(open.result);open.onerror=()=>no(open.error)});
 try{
  const request=key===null?db.transaction(store).objectStore(store).getAll():db.transaction(store).objectStore(store).get(key);
  return await new Promise((ok,no)=>{request.onsuccess=()=>ok(request.result??null);request.onerror=()=>no(request.error)});
 }finally{db.close()}
}"""

WRITE_ROLE = """async role=>{
 const open=indexedDB.open('mizuki_smallpack_v06');
 const db=await new Promise((ok,no)=>{open.onsuccess=()=>ok(open.result);open.onerror=()=>no(open.error)});
 try{
  const tx=db.transaction('characters','readwrite');tx.objectStore('characters').put(role);
  await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onerror=tx.onabort=()=>no(tx.error)});
 }finally{db.close()}
}"""

KEY_PROBE = """(()=>{const read=Storage.prototype.getItem;window.__o1Keys=[];
Storage.prototype.getItem=function(key){window.__o1Keys.push(String(key));return read.call(this,key)};})();"""

def legacy_record():
    """A synthetic stand-in for a pre-O1 built-in record: no od, no tracker, no cardEdited."""
    text = lambda name: (LINA / name).read_text(encoding='utf-8')
    data = {'name': 'Lina Hart', 'description': text('01_APD.txt').strip() + '\n\n' + text('02_ED.txt').strip(),
            'personality': '', 'scenario': text('03_Scenario.txt').strip(), 'first_mes': text('05_Greeting.txt').strip(),
            'mes_example': '', 'creator_notes': text('04_Intro.txt').strip(), 'system_prompt': '',
            'post_history_instructions': '', 'alternate_greetings': [text('05_Greeting_zh.txt').strip()], 'tags': [],
            'creator': '', 'character_version': '合成', 'extensions': {}}
    return {'id': 'mizuki', 'name': 'Lina Hart', 'displayName': LEGACY_NAME, 'builtIn': True, 'avatar': '',
            'intro': '合成旧简介', 'supplement': '合成补充设定', 'lore': [],
            'cardV2': {'spec': 'chara_card_v2', 'spec_version': '2.0', 'data': data},
            'createdAt': '2026-01-02T03:04:05.000Z'}

async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--html', type=Path, default=Path(os.environ.get('MIZUKI_HTML', REPO / 'build/public/public/index.html')))
    args = parser.parse_args()
    app = args.html.resolve()
    os.environ['MIZUKI_HTML'] = str(app)  # browser_common reads it at import time
    from playwright.async_api import expect
    import browser_mock
    from browser_common import (BrowserSession, REPORTS, choose_rp, close_dialogs, configure, open_settings, ready,
                                send, start_role_chat)
    from test_version import version_of
    checks, errors, raw = [], [], []

    def report(failure=None):
        data = {'version': version_of(app.read_text(encoding='utf-8')), 'suite': 'browser_v030_o1_builtin',
                'artifact_sha256': hashlib.sha256(app.read_bytes()).hexdigest(),
                'scope': 'Headless Chromium via Playwright, real DOM and IndexedDB; page and model responses supplied by offline routes. Draft conflict and one-click rollback are covered in the Node suite only.',
                'tests': checks, 'passed': len(checks), 'failed': int(failure is not None), 'error': failure,
                'console_errors': errors}
        rendered = json.dumps(data, ensure_ascii=False, indent=2)
        (REPORTS / 'browser_v030_o1_builtin.json').write_text(rendered + '\n', encoding='utf-8')
        print(rendered)

    async def model(route):
        if route.request.method == 'POST':
            raw.append(route.request.post_data or '')
        await browser_mock.handle(route)

    async def serve(route):
        url = route.request.url
        if url in (ORIGIN + '/', ORIGIN + '/index.html'):
            await route.fulfill(path=app, content_type='text/html; charset=UTF-8')
        elif url == ORIGIN + '/sandbox-v026.html':
            await route.fulfill(path=app.with_name('sandbox-v026.html'), content_type='text/html; charset=UTF-8')
        elif url.startswith('https://api.deepseek.com/'):
            await model(route)
        elif url.startswith(ORIGIN + '/'):
            await route.fulfill(status=404, content_type='text/plain', body='')
        else:
            await route.abort()

    async def new_page(server):
        context = await server.browser.new_context(service_workers='block', viewport={'width': 1100, 'height': 900})
        await context.add_init_script(KEY_PROBE)
        await context.route('**/*', serve)
        page = await context.new_page()
        page.set_default_timeout(15000)
        page.on('pageerror', lambda error: errors.append(str(error)))
        await page.goto(ORIGIN + '/index.html')
        await ready(page)
        return context, page

    read = lambda page, store, key=None: page.evaluate(READ, [store, key])
    contents = lambda chats: {c['id']: [m['content'] for m in c['messages']] for c in chats if c.get('characterId') == 'mizuki'}

    async def role_page(page, name):
        await close_dialogs(page)
        if not await page.locator('#wsNav').is_visible():
            await page.click('#wsChatBack')
        await page.click('#wsNavItems [data-path="characters"]')
        await page.locator('.ws-role-card').filter(has_text=name).first.locator('.ws-card-main').click()
        await page.wait_for_function("document.getElementById('app').dataset.wsPage==='character'")

    async def first_round(page):
        """Start a new chat with the Chinese greeting, send one line, return the raw request bodies."""
        await start_role_chat(page, language='zh')
        # Compare the entire bubble separately from the portrait or fallback initial.
        greeting = await page.locator('#chatContent .bubble-row').first.locator('.bubble').inner_text()
        start = len(raw)
        await send(page, FIRST_LINE)
        # The character-side tracker call follows the reply; poll with a limit instead of sleeping blindly.
        for _ in range(100):
            if sum('external fictional state tracker' in body for body in raw[start:]) >= 2:
                break
            await asyncio.sleep(0.1)
        bodies = [body for body in raw[start:] if 'MIZUKI-DICE-ANALYZE' not in body]
        return greeting, bodies

    async def press_restore(page):
        await close_dialogs(page)
        await open_settings(page)
        panel = page.locator('#backupSettingsV028')
        if not await panel.evaluate('node=>node.open'):
            await panel.locator(':scope > summary').click()
        button = panel.get_by_role('button', name='恢复内置示范卡', exact=True)
        await expect(button).to_be_visible()
        await button.click()

    try:
        async with BrowserSession(listen=False) as server:
            # ---- 新安装：内置卡就是周迟；localStorage 键不变；与导入 examples 等价 ----
            context, page = await new_page(server)
            keys = await page.evaluate('window.__o1Keys')
            assert LOCKED_STORAGE_KEY in keys, keys
            assert not [k for k in keys if k.startswith('mizuki_local_rp_v01_') and k != LOCKED_STORAGE_KEY], keys
            checks.append('启动时读取的旧版 localStorage 键仍是 ' + LOCKED_STORAGE_KEY)

            builtin = await read(page, 'characters', 'mizuki')
            assert builtin['builtInRev'] == 'zhou-chi-v0.5.1'
            assert builtin['displayName'] == '周迟 · Zhou Chi' and builtin['name'] == 'Zhou Chi' and builtin['builtIn'] is True
            assert len(builtin['tracker']['definition']['fields']) == 4 and builtin['tracker']['enabled'] is True
            assert [s['name'] for s in builtin['od']['sources']] == sorted(p.name for p in STARTER.iterdir())
            assert builtin['od']['fields']['apd'] == (STARTER / '01_APD.txt').read_text(encoding='utf-8')
            assert builtin['intro'] == (STARTER / '04_Intro.txt').read_text(encoding='utf-8')
            assert 'Zhou Chi, 23,' in builtin['intro']
            assert builtin['cardV2']['data']['tags'] == ['OD']
            checks.append('新安装写入的内置角色是周迟，带 OD 字段和 4 字段追踪器')

            await configure(page)
            await press_restore(page)
            await expect(page.locator('#toast')).to_contain_text('已经是当前版本')
            assert not await page.locator('#mzChoice[open]').count()
            assert await read(page, 'characters', 'mizuki') == builtin
            checks.append('内置卡已是当前版本时，点“恢复内置示范卡”只提示、不询问、不写入')

            await role_page(page, '周迟')
            built_greeting, built_bodies = await first_round(page)
            assert builtin['avatar'].startswith('data:image/webp;base64,')
            portrait = page.locator('#chatContent .bubble-row').first.locator('.role-icon img')
            await expect(portrait).to_be_visible()
            assert await portrait.get_attribute('src') == builtin['avatar']
            tracked = [c for c in await read(page, 'chats') if c.get('characterId') == 'mizuki' and len(c['messages']) >= 3]
            assert len(tracked) == 1 and sorted(tracked[0]['tracker']['values']) == ['arc', 'on_mind', 'stay', 'time'], tracked

            # 真实 OD 导入：把 examples/starter/Zhou_Chi 的文件一起选进去，另存为新角色
            if not await page.locator('#wsNav').is_visible():
                await page.click('#wsChatBack')
            await page.click('#wsNavItems [data-path="create"]')
            await page.get_by_role('button', name='导入 OD 角色卡', exact=True).click()
            await page.set_input_files('#odFiles', [str(p) for p in sorted(STARTER.iterdir())])
            await page.wait_for_function("!document.getElementById('odApply').disabled")
            assert await page.locator('#odUseTracker').is_checked()
            await page.click('#odApply')
            await page.locator('#wsImportChoice[open]').get_by_role('button', name='另存为新角色', exact=True).click()
            await choose_rp(page)
            await page.wait_for_function("document.getElementById('app').dataset.wsPage==='character'")
            await close_dialogs(page)
            roles = await read(page, 'characters')
            imported = [r for r in roles if r['id'] != 'mizuki' and r['name'] == 'Zhou Chi']
            assert len(imported) == 1 and imported[0]['builtIn'] is False, [r['id'] for r in roles]
            assert imported[0]['od'] == builtin['od'] and imported[0]['tracker']['definition'] == builtin['tracker']['definition']
            expected_v2 = json.loads(json.dumps(imported[0]['cardV2']))
            expected_v2['data']['tags'] = ['OD']
            assert expected_v2 == builtin['cardV2'], 'built-in V2 differs from the importer result beyond tags'
            after_import = await read(page, 'characters', 'mizuki')
            assert all(after_import[key] == builtin[key] for key in CARD_KEYS) and 'cardEdited' not in after_import, 'importing a same-named card changed the built-in'
            import_greeting, import_bodies = await first_round(page)

            await expect(page.locator('#chatContent .bubble-row').first.locator('.role-icon')).to_have_text('Z')
            assert built_greeting == import_greeting
            kinds = lambda bodies: ['state' if 'external fictional state tracker' in b else 'chat' for b in bodies]
            assert kinds(built_bodies) == kinds(import_bodies) and kinds(built_bodies).count('chat') == 1 and 'state' in kinds(built_bodies), (kinds(built_bodies), kinds(import_bodies))
            for index, (a, b) in enumerate(zip(built_bodies, import_bodies)):
                assert a == b, f'first-round request {index} ({kinds(built_bodies)[index]}) differs'
            assert 'On Mind' in built_bodies[kinds(built_bodies).index('chat')]
            checks.append(f'内置周迟与导入 examples/starter/Zhou_Chi 的第一轮 {len(built_bodies)} 个请求体逐字节一致（含追踪器注入与结算请求）')
            await context.close()

            # ---- 老用户：库里已有旧内置卡 ----
            context, page = await new_page(server)
            legacy = legacy_record()
            await page.evaluate(WRITE_ROLE, legacy)
            await page.reload()
            await ready(page)
            await configure(page)  # the test key is kept in memory only, so it is gone after a reload
            stored = await read(page, 'characters', 'mizuki')
            assert all(stored[key] == legacy[key] for key in legacy) and 'od' not in stored and 'tracker' not in stored and 'builtInRev' not in stored, 'start-up replaced or altered the existing built-in record'
            await role_page(page, LEGACY_NAME)
            _, legacy_bodies = await first_round(page)
            data = legacy['cardV2']['data']
            legacy_chat = [body for body in legacy_bodies if 'external fictional state tracker' not in body]
            assert len(legacy_chat) == 1 and len(legacy_bodies) == 1, len(legacy_bodies)
            # Macros such as {{user}} are expanded in the prompt, so compare the text between them.
            system = json.loads(legacy_chat[0])['messages'][0]['content']
            if isinstance(system, list):
                system = ''.join(part.get('text', '') for part in system if isinstance(part, dict))
            pieces = [piece for piece in re.split(r'\{\{[^}]*\}\}|<USER>|<BOT>', data['description']) if len(piece) >= 20]
            assert pieces and all(piece in system for piece in pieces), 'persona does not come from the stored cardV2'
            assert 'Zhou Chi' not in legacy_chat[0] and '周迟' not in legacy_chat[0]
            opening = [c['messages'][0]['content'] for c in await read(page, 'chats') if c.get('characterId') == 'mizuki' and len(c['messages']) >= 3]
            assert len(opening) == 1 and opening[0] in (data['first_mes'], data['alternate_greetings'][0]), opening
            checks.append('没有 builtInRev 的旧内置记录：请求里的人设和开场来自它自己的 cardV2，不含周迟的内容')
            await page.reload()
            await ready(page)
            stored = await read(page, 'characters', 'mizuki')
            assert stored['cardV2'] == legacy['cardV2'] and stored['displayName'] == LEGACY_NAME and 'od' not in stored and 'tracker' not in stored
            chats_before = contents(await read(page, 'chats'))
            assert any(len(messages) >= 3 for messages in chats_before.values()), chats_before
            checks.append('已有旧内置卡（Lina 合成数据冒充）时，两次启动都没有替换它')

            await press_restore(page)
            dialog = page.locator('#mzChoice[open]')
            await expect(dialog.locator('#mzChoiceText')).to_have_text(CONFIRM)
            await dialog.locator('#mzChoiceActions button[value="cancel"]').click()
            await expect(dialog).to_have_count(0)
            assert await read(page, 'characters', 'mizuki') == stored
            assert not any(row.get('source') == '恢复内置示范卡前' for row in (await read(page, 'meta', 'role-history:mizuki') or {}).get('value', []))
            checks.append('点“恢复内置示范卡”后取消：角色和版本历史都没有变化')

            await press_restore(page)
            await expect(dialog.locator('#mzChoiceText')).to_have_text(CONFIRM)
            await dialog.locator('#mzChoiceActions button[value="yes"]').click()
            await expect(page.locator('#toast')).to_contain_text('已换成当前版本的内置示范卡')
            assert not await page.locator('#errorDialog[open]').count(), await page.locator('#errorDialog').text_content()
            saved = await read(page, 'characters', 'mizuki')
            assert saved['avatar'] == builtin['avatar']
            for key in CARD_KEYS:
                assert saved[key] == builtin[key], key
            assert saved['builtIn'] is True and saved['createdAt'] == legacy['createdAt'] and saved['supplement'] == legacy['supplement'] and 'cardEdited' not in saved
            assert contents(await read(page, 'chats')) == chats_before
            history = (await read(page, 'meta', 'role-history:mizuki'))['value']
            before = [row for row in history if row['source'] == '恢复内置示范卡前']
            assert len(before) == 1 and before[0]['card']['name'] == 'Lina Hart' and before[0]['card']['displayName'] == LEGACY_NAME
            assert before[0]['card']['cardV2']['data']['description'] == legacy['cardV2']['data']['description']
            assert history[-1]['source'] == '导入更新' and history[-1]['note'] == '恢复内置示范卡' and history[-1]['card']['name'] == 'Zhou Chi'
            checks.append('确认后：设定换成周迟，聊天记录原样保留，版本历史里有“恢复内置示范卡前”一版')

            await role_page(page, '周迟')
            await page.get_by_role('button', name='版本历史', exact=True).click()
            await expect(page.locator('#wsPage summary').filter(has_text='恢复内置示范卡前')).to_have_count(1)
            await press_restore(page)
            await expect(page.locator('#toast')).to_contain_text('已经是当前版本')
            again = await read(page, 'characters', 'mizuki')
            assert all(again[key] == saved[key] for key in CARD_KEYS) and again.get('cardVersion') == saved.get('cardVersion')
            assert (await read(page, 'meta', 'role-history:mizuki'))['value'] == history
            checks.append('版本历史页能看到替换前那一版；再点一次入口提示已经是当前版本')
            await context.close()
            assert not errors, errors
        report()
    except BaseException as error:
        report(repr(error))
        raise

if __name__ == '__main__':
    import sys
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    sys.path.insert(0, str(REPO / 'dev'))
    asyncio.run(main())
