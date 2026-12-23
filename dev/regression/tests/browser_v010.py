"""Real browser acceptance tests for the role workspace and history."""
import asyncio
import json
import os
from pathlib import Path
import tempfile
from browser_common import install_dialog_answers, BrowserSession, ready, configure, import_lina, send, REPORTS, finish_report, CARD, start_role_chat, choose_rp
from browser_mock import handle, LOG
from test_version import at_least

BRIDGE = """
window.wsTest={
 chat:()=>currentChat, role:()=>currentCharacter, busy:()=>operationBusy,
 renameRole:async n=>{const c=currentCharacter;c.name=n;c.displayName=n;await db.putCharacter(c,'appearance-save');await reloadCharacters();},
 characters:()=>db.listCharacters(), get:id=>db.getChat(id), list:()=>db.listChats(),
 versions:id=>db.getMeta(roleHistoryKey(id)),
 seed:async()=>{
  currentChat.memo='测试手写记忆';
  currentChat.memory.summary='测试自动摘要';
  currentCharacter.lore=[{id:'fixture',content:'合成灯塔资料'}];
  currentCharacter.supplement='合成角色补充';
  await db.putCharacter(currentCharacter);
  await persistChat(currentChat);
 }
};
"""

async def idle(page):
    # wsShell and the version store can change before runUI releases the page.
    await page.wait_for_function('!wsTest.busy() && !document.getElementById("mzChoice")?.open')

async def nav(page,key):
    await idle(page)
    if not await page.locator('#wsNav').is_visible():
        await page.click('#wsChatBack')
        await idle(page)
    await page.click(f'#wsNavItems [data-path="{key}"]')
    await page.wait_for_function("key=>document.getElementById('app').dataset.wsPage===key",arg=key)
    await idle(page)

async def open_profile(page):
    await idle(page)
    await page.click('#chooseCharacter')
    await page.wait_for_function("document.getElementById('app').dataset.wsPage==='character'")
    await idle(page)

async def main():
    checks=[]
    try:
        async with BrowserSession() as server:
            ctx=await server.browser.new_context(viewport={'width':390,'height':780},has_touch=True,is_mobile=True,device_scale_factor=1)
            page=await ctx.new_page()
            errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
            reject=[False]
            async def answer(dialog):
                if reject[0]: await dialog.dismiss()
                else: await dialog.accept()
            page.on('dialog',lambda dialog:asyncio.ensure_future(answer(dialog)))
            await install_dialog_answers(page,reject=lambda:reject[0])
            html=Path(os.environ['MIZUKI_HTML']).read_text().replace('\nstart();','\n'+BRIDGE+'\nstart();')
            await page.route(server.origin+'/',lambda r:r.fulfill(body=html,content_type='text/html'))
            await page.route('**/api.deepseek.com/**',handle)
            await page.goto(server.origin);await ready(page);await configure(page)
            assert page.url.endswith('#/chats')
            for key in ['characters','create','settings']:
                await nav(page,key)
            await page.reload();await ready(page)
            assert page.url.endswith('#/settings')
            await page.go_back()
            await page.wait_for_function("document.getElementById('app').dataset.wsPage==='create'")
            checks.append('四个页面、刷新、后退与手机导航')
            await configure(page);await import_lina(page);await send(page,'预览测试 KEY=retained')
            await page.evaluate('wsTest.seed()')
            chat=await page.evaluate('wsTest.chat()');role=await page.evaluate('wsTest.role()')
            await page.screenshot(path=str(REPORTS/'v010_dialogue_Lina.png'))
            await open_profile(page)
            await page.screenshot(path=str(REPORTS/'v010_profile_Lina.png'))
            await page.get_by_role('button',name='角色卡',exact=True).click()
            ed=page.get_by_label('额外细节',exact=True)
            original=await ed.input_value()
            await ed.fill('DRAFT SHOULDN’T SAVE')
            reject[0]=True
            await page.get_by_role('button',name='概览',exact=True).click()
            await idle(page)
            assert await ed.input_value()=='DRAFT SHOULDN’T SAVE'
            reject[0]=False
            await ed.fill(original+'\nNEW-ED-TEST')
            await page.get_by_role('button',name='保存角色卡').click()
            await idle(page)
            assert len(await page.evaluate('id=>wsTest.versions(id)',role['id']))==2
            await page.get_by_role('button',name='概览',exact=True).click()
            await page.locator('.ws-subrow .ws-row-main').first.click()
            await send(page,'编辑后验证')
            assert 'NEW-ED-TEST' in LOG['chat'][-1]['messages'][0]['content']
            await open_profile(page);await page.get_by_role('button',name='版本历史',exact=True).click()
            await page.get_by_text('第 1 版 · 初次导入',exact=False).click()
            await page.get_by_role('button',name='恢复到这个版本').click()
            await idle(page)
            assert len(await page.evaluate('id=>wsTest.versions(id)',role['id']))==3
            await page.get_by_role('button',name='概览',exact=True).click()
            await page.locator('.ws-subrow .ws-row-main').first.click()
            await send(page,'恢复后验证')
            assert 'NEW-ED-TEST' not in LOG['chat'][-1]['messages'][0]['content']
            checks.append('ED 编辑进入模型请求、历史恢复与未保存提醒')
            with tempfile.TemporaryDirectory() as tmp:
                files=[]
                for path in sorted(CARD.iterdir()):
                    if path.name[:2] not in {'01','02','03','04','05','06','07'}:continue
                    text=path.read_text()
                    if path.name.startswith('02'):text='IMPORT-ED v0.5b\n'+text
                    if path.name.startswith('07'):
                        t=json.loads(text)
                        t['fields']=[f for f in t['fields'] if f['key']!='storm']
                        t['fields'].append({'key':'fixture_new','label':'Fixture New','type':'text','initial':'just added','visible':True})
                        text=json.dumps(t)
                    out=Path(tmp)/path.name;out.write_text(text);files.append(str(out))
                await nav(page,'create')
                await page.get_by_role('button',name='导入 OD 角色卡',exact=True).click()
                await page.set_input_files('#odFiles',files);await page.click('#odApply')
                await page.click('#wsImportUpdate')
                await page.wait_for_selector('#wsChanges[open]')
                change=await page.locator('#wsChangeText').inner_text()
                assert 'fixture_new' in change and 'storm' in change and 'ed' in change
                assert (await page.evaluate('id=>wsTest.versions(id)',role['id']))[-1]['note']=='v0.5b'
                await page.get_by_role('button',name='完成',exact=True).click()
                await page.locator('.ws-subrow .ws-row-main').first.click()
                await page.wait_for_function('id=>wsTest.chat()?.id===id && !wsTest.busy()',arg=chat['id'])
                latest=await page.evaluate('wsTest.chat()')
                assert latest['id']==chat['id'] and latest['memo']==chat['memo'] and latest['memory']['summary']==chat['memory']['summary']
                current=await page.evaluate('wsTest.role()')
                assert current['lore'][0]['content']=='合成灯塔资料' and current['supplement']=='合成角色补充'
                assert latest['tracker']['values']['probe']=='retained' and latest['tracker']['values']['fixture_new']=='just added'
                assert 'storm' not in latest['tracker']['values']
                assert any('storm' in m.get('trackerSnapshot',{}).get('values',{}) for m in latest['messages'])
                await nav(page,'create')
                await page.get_by_role('button',name='导入 OD 角色卡',exact=True).click()
                await page.set_input_files('#odFiles',files);await page.click('#odApply')
                await page.get_by_role('button',name='另存为新角色').click();await choose_rp(page)
                if at_least(await page.title(),'v0.28.0'):
                    await page.wait_for_function("id=>wsTest.role().id!==id&&!!wsTest.role().copyOfV028",arg=current['id'])
                    assert (await page.evaluate('wsTest.role()'))['name']==current['name']
                    # v0.28 keeps the copy's name (tags tell them apart); rename it here so the later list assertions stay unambiguous.
                    await idle(page)
                    await page.evaluate("wsTest.renameRole('Lina Hart 副本')")
                else:
                    await page.wait_for_function("wsTest.role().name.endsWith('（2）')")
                await start_role_chat(page,language='zh')
                await page.wait_for_function("id=>wsTest.chat()&&wsTest.chat().id!==id",arg=chat['id'])
                assert (await page.evaluate('wsTest.chat()'))['id']!=chat['id']
                await send(page,'为副本分组测试保存对话')
            checks.append('同名 OD 更新保留对话、记忆、资料库和状态，保留旧快照，另存副本加后缀')
            for template,name in [('od','Lina 脚架 OD'),('simple','Lina 脚架简单')]:
                await nav(page,'create');await page.locator('#wsPage').get_by_label('角色名字',exact=True).fill(name)
                await page.get_by_text('高级 · 角色卡结构',exact=True).click()
                await page.get_by_label('模板',exact=True).select_option(template)
                await page.get_by_role('button',name='新建空白角色').click();await choose_rp(page)
                await page.get_by_role('button',name='角色卡',exact=True).click()
                field=page.get_by_label('补充性格细节' if template=='od' else '设定',exact=True)
                await field.fill('测试定义');await page.get_by_role('button',name='保存角色卡').click()
                await idle(page)
                await page.get_by_role('button',name='概览',exact=True).click()
                await idle(page)
                await start_role_chat(page);await send(page,'为分组测试保存 Lina 对话')
            checks.append('两种空白模板可编辑、保存并开始对话')
            await nav(page,'characters')
            await page.get_by_role('searchbox').fill('Lina')
            await page.screenshot(path=str(REPORTS/'v010_library_Lina.png'))
            await page.get_by_role('searchbox').fill('')
            lina=page.locator('.ws-role-card').filter(has=page.locator('.ws-card-main strong').get_by_text('Lina Hart',exact=True))
            for _ in range(2):
                await start_role_chat(page,language='zh',button=lina.get_by_role('button',name='开始新对话'))
                await send(page,'为列表测试保存 Lina 对话')
                await nav(page,'characters')
            await nav(page,'chats')
            groups=page.locator('.ws-chat-group')
            assert await groups.count()==4
            assert 'Lina Hart' in await groups.first.inner_text()
            menu=groups.first.locator(':scope > .ws-row > .chat-row-actions')
            await menu.locator('summary').click()
            await menu.get_by_role('button',name='展开 Lina Hart 的对话',exact=True).click()
            await menu.locator('summary').click()
            assert await groups.first.locator('.ws-sublist:visible .ws-subrow').count()==3
            await page.screenshot(path=str(REPORTS/'v010_chats_Lina.png'))
            search=page.get_by_role('searchbox')
            await search.fill('脚架简单');assert await groups.count()==1
            await search.fill('恢复后验证');assert await groups.count()==0
            all_chats=await page.evaluate('wsTest.list()')
            preview=next(item['preview'] for item in all_chats if item['id']==chat['id'])
            assert preview
            await search.fill(preview[:12]);assert any('Lina Hart' in text for text in await groups.all_inner_texts())
            assert not errors,errors
            checks.append('全局聊天归组、最近活动排序、展开三条、按角色名和预览搜索')
        finish_report('browser_v010',checks)
    except BaseException as e:
        finish_report('browser_v010',checks,repr(e));raise

if __name__=='__main__':
    asyncio.run(main())
