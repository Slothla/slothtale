"""Real-browser v0.8.2 acceptance suite. Prepared but not executed where Chrome is absent.
Run after installing Playwright and a compatible local Chrome; see README_TESTS.txt.
"""
from pathlib import Path as _VersionPath
import sys as _version_sys
_version_sys.path.insert(0,str(_VersionPath(__file__).resolve().parents[2]))
from test_version import at_least,version_of,history_count,CURRENT_VERSION
import asyncio, json
from browser_common import install_dialog_answers, open_settings, BrowserSession, ready, configure, import_lina, close_dialogs, send, active_chat, REPORTS, finish_report, start_role_chat, confirm_reroll
from browser_mock import handle, LOG, FAIL, CACHE, FINISH

def abc(messages):
    boundary=next(i for i,m in enumerate(messages) if m['role']=='system' and (m['content'].startswith('[Reference library') or "'s current state —" in m['content']))
    return messages[:boundary]

def a_region(messages):
    boundary=next(i for i,m in enumerate(messages) if m['role'] in ('user','assistant') or m['content'].startswith(('[User-authored continuity notes]','[Factual continuity summary')))
    return messages[:boundary]

async def settings(page, values):
    await open_settings(page)
    for key,value in values.items():
        await page.evaluate("([id,value])=>{const e=document.getElementById(id);if(e.type==='checkbox')e.checked=value;else e.value=String(value);e.dispatchEvent(new Event('change',{bubbles:true}))}",[key,value])
        await page.wait_for_timeout(400)  # v0.8.2 fix: let the async settings save finish before closing
    await close_dialogs(page)

async def update_fixture(page):
    await page.evaluate("""async()=>{const r=indexedDB.open('mizuki_smallpack_v06');const db=await new Promise((a,b)=>{r.onsuccess=()=>a(r.result);r.onerror=()=>b(r.error)});await new Promise((a,b)=>{const t=db.transaction('characters','readwrite'),s=t.objectStore('characters'),q=s.getAll();q.onsuccess=()=>{for(const c of q.result)if(c.name==='Lina Hart'){c.od.fields.apd+='\\nTEST_PROBE={Probe}';c.lore=[{id:'prefix-lore',title:'Tide reference',content:'Changing lore marker',keys:['evenword'],constant:false,enabled:true,priority:10}];s.put(c)}};t.oncomplete=a;t.onerror=()=>b(t.error)});db.close()}""")
    await page.reload();await ready(page);await configure(page)

async def main():
    checks=[]
    try:
        async with BrowserSession() as s:
            ctx=await s.browser.new_context(viewport={'width':1300,'height':900},accept_downloads=True)
            pg=await ctx.new_page();pg.set_default_timeout(45000);errors=[];pg.on('pageerror',lambda e:errors.append(str(e)))
            pg.on('dialog',lambda d:asyncio.ensure_future(d.accept()))
            await install_dialog_answers(pg)
            await pg.route('**/api.deepseek.com/**',handle);await pg.route('**/openrouter.ai/**',handle)
            await pg.goto(s.origin);await ready(pg);await configure(pg);await import_lina(pg);await update_fixture(pg)
            await settings(pg,{'contextFloor':16,'contextCeiling':26,'autoMemoryInterval':'10','loreScanMessages':1})
            if await pg.locator('#chatWorldOpen').count():
                await pg.locator('#wsNavItems [data-path="characters"]').click()
                await pg.locator('.ws-card-main').filter(has_text='Lina Hart').click()
                await pg.locator('#wsPage h1').filter(has_text='Lina Hart').wait_for()
                await start_role_chat(pg,language='zh')
            previous=None;start=None;first_a=None;transitions=[]
            for i in range(1,36):
                await send(pg,f'help KEY=round{i} '+('evenword' if i%2==0 else 'oddword'))
                chat=await active_chat(pg);messages=LOG['chat'][-1]['messages'];prefix=abc(messages);current_a=a_region(messages)
                if first_a is None:first_a=current_a
                assert current_a==first_a, f'A changed at round {i}'
                if previous is not None:
                    if chat['contextWindow']['startId']==start:assert prefix[:len(previous)]==previous,f'ABC changed without trim at {i}'
                    else:transitions.append(i)
                assert any('Changing lore marker' in m['content'] for m in messages)==(i%2==0)
                previous=prefix;start=chat['contextWindow']['startId']
            assert transitions and len([m for m in chat['messages'] if m['role']=='user'])==35
            checks.append('35轮Lina：A逐字节稳定；非裁剪ABC为原样消息前缀；lore交替变化不影响ABC；保存35轮原文')
            await pg.reload();await ready(pg);await configure(pg);assert (await active_chat(pg))['contextWindow']['startId']==start
            checks.append('实际刷新后 IndexedDB 窗口起点不变')
            await pg.screenshot(path=str(REPORTS/'v082_lina_35_rounds.png'))
            await settings(pg,{'contextFloor':2,'contextCeiling':3,'autoMemoryInterval':'50'})
            await pg.click('#wsNavItems [data-path="chats"]');await pg.get_by_role('button',name='新建对话',exact=True).click()
            await start_role_chat(pg,language='zh',button=pg.locator('#wsPickApply'))
            for i in range(3):await send(pg,f'failure setup {i}')
            start=(await active_chat(pg))['contextWindow']['startId'];count=len(LOG['all']);FAIL['summary']=True
            await send(pg,'summary failure fourth');assert (await active_chat(pg))['contextWindow']['startId']==start
            assert '保留' in await pg.inner_text('#toast');assert not await pg.locator('#errorDialog[open]').count()
            sequence=LOG['all'][count:];summary_index=next(i for i,b in enumerate(sequence) if 'archivist' in b['messages'][0]['content']);chat_index=next(i for i,b in enumerate(sequence) if b in LOG['chat']);assert summary_index<chat_index
            FAIL['summary']=False;await send(pg,'summary retry fifth');chat=await active_chat(pg)
            assert chat['contextWindow']['startId']!=start;assert chat['contextWindow']['startId']==[m for m in chat['messages'] if m['role']=='user'][-2]['id']
            checks.append('强制摘要先于正文；失败不裁剪且聊天继续；下一轮重试成功裁到保底')
            for mode,label in [('deepseek','90%'),('openrouter','85%'),('none','接口未返回缓存数据')]:
                CACHE['mode']=mode;await send(pg,'usage '+mode)
                await pg.locator('#chatContent .message-tools > summary').last.click()
                if at_least(await pg.title(),'v0.20.0'):
                    if at_least(await pg.title(),'v0.24.0'):
                        await pg.locator('#chatContent .menu-more-v024 > summary').last.click()
                    await pg.locator('#chatContent .usage-details summary').last.click()
                assert label in await pg.locator('#chatContent .message-usage').last.inner_text()
                message=(await active_chat(pg))['messages'][-1];assert all(isinstance(v,(int,float)) for v in message['usage'].values())
            checks.append('DeepSeek / OpenRouter / 无缓存字段：持久化数字、菜单实际展示')
            CACHE['mode']='deepseek';await settings(pg,{'trackerLegacyLabels':True});await send(pg,'KEY=legacy_value')
            assert 'TEST_PROBE=legacy_value' in LOG['chat'][-1]['messages'][0]['content']
            await settings(pg,{'trackerLegacyLabels':False});await send(pg,'KEY=fixed_value');assert 'TEST_PROBE=fixed_value' not in LOG['chat'][-1]['messages'][0]['content']
            assert '见本轮' in LOG['chat'][-1]['messages'][0]['content'];checks.append('旧占位符开关恢复当前值、默认关闭固定引用')
            start=(await active_chat(pg))['contextWindow']['startId'];await confirm_reroll(pg);await pg.wait_for_function("!document.getElementById('reroll').disabled && !document.getElementById('streamRow')");assert (await active_chat(pg))['contextWindow']['startId']==start
            FINISH['chat']='length';await send(pg,'A deliberately truncated mock reply');start=(await active_chat(pg))['contextWindow']['startId'];FINISH['chat']='stop'
            await pg.locator('#chatContent .footer').last.get_by_role('button',name='继续生成',exact=True).click();await pg.wait_for_function("!document.getElementById('send').disabled && !document.getElementById('streamRow')");assert (await active_chat(pg))['contextWindow']['startId']==start
            checks.append('实际按钮重写/继续生成保持窗口起点')
            row=pg.locator('#chatContent .bubble-row.user').last;await row.locator('.message-tools > summary').click();await row.get_by_role('button',name='编辑原文',exact=True).click();await row.locator('.message-edit textarea').fill('Edited historical user message')
            old_id=(await active_chat(pg))['id'];await row.get_by_role('button',name='保存原文',exact=True).click()
            await pg.wait_for_function("[...document.querySelectorAll('#chatContent .bubble-row.user .content')].some(e=>e.textContent.includes('Edited historical user message'))")
            edited=await active_chat(pg);assert edited['id']!=old_id;assert edited['contextWindow']['startId'] in [m['id'] for m in edited['messages'] if m['role']=='user'];checks.append('编辑旧消息新建分支并校验窗口起点')
            # Simulate the exact old schema: changed historyLimit, absent new settings/window.
            await pg.evaluate("""async()=>{const r=indexedDB.open('mizuki_smallpack_v06');const db=await new Promise(a=>r.onsuccess=()=>a(r.result));await new Promise((a,b)=>{const t=db.transaction(['meta','chats'],'readwrite'),meta=t.objectStore('meta'),q=meta.get('settings');q.onsuccess=()=>{const x=q.result;x.value.historyLimit=18;delete x.value.contextFloor;delete x.value.contextCeiling;meta.put(x)};const c=t.objectStore('chats'),all=c.getAll();all.onsuccess=()=>{for(const x of all.result){delete x.contextWindow;c.put(x)}};t.oncomplete=a;t.onerror=()=>b(t.error)});db.close()}""")
            await pg.reload();await ready(pg);await configure(pg);await open_settings(pg);assert await pg.input_value('#contextFloor')=='9';assert await pg.input_value('#contextCeiling')=='19';await close_dialogs(pg)
            checks.append('实际旧字段 IndexedDB 数据刷新迁移 historyLimit18→9/19，原消息仍可读')
            assert not errors,errors;checks.append('浏览器无 pageerror')
        finish_report('browser_v082',checks)
    except Exception as e:
        finish_report('browser_v082',checks,str(e));raise

if __name__=='__main__':asyncio.run(main())
