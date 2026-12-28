"""Real-browser v0.8.2 acceptance suite. Prepared but not executed where Chrome is absent.
Run after installing Playwright and a compatible local Chrome; see README_TESTS.txt.
"""
from pathlib import Path as _VersionPath
import sys as _version_sys
_version_sys.path.insert(0,str(_VersionPath(__file__).resolve().parents[2]))
from test_version import at_least,version_of,history_count,CURRENT_VERSION
import asyncio, json
from browser_common import install_dialog_answers, open_settings, BrowserSession, ready, configure, import_lina, close_dialogs, send, active_chat, REPORTS, finish_report, start_role_chat, confirm_reroll
from browser_mock import handle, LOG, FAIL, CACHE, FINISH, CORS, usage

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

async def background_summary(server, checks):
    """Synthetic Lina only. Hold the model response while using the real chat UI."""
    ctx=await server.browser.new_context(viewport={'width':1366,'height':860})
    page=await ctx.new_page()
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    await install_dialog_answers(page)
    calls=[]
    gate=asyncio.Event()
    started=asyncio.Event()
    mode='hold'

    async def model(route):
        if route.request.method=='OPTIONS':
            return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=route.request.post_data_json
        system=packet['messages'][0]['content']
        if 'continuity archivist' not in system and 'Compress this factual summary' not in system:
            return await handle(route)
        calls.append(packet)
        started.set()
        if mode=='hold':
            await gate.wait()
        if mode=='delay':
            await asyncio.sleep(3)
        content={'empty':'','long':'灯'*550,'longer':'灯'*591,'near':'灯'*1098}.get(mode,'合成灯塔摘要')
        message={'role':'assistant','content':content}
        if mode=='refusal':
            message['refusal']='synthetic refusal'
        finish='content_filter' if mode=='filter' else 'stop'
        await route.fulfill(headers=CORS,json={'choices':[{'message':message,'finish_reason':finish}],'usage':usage()})

    async def start(text):
        count=len(calls)
        started.clear()
        await send(page,text)
        await asyncio.wait_for(started.wait(),5)
        await page.wait_for_function("!document.querySelector('#stopSummary').hidden")
        assert len(calls)==count+1
        assert await page.is_visible('#send') and await page.is_enabled('#send') and not await page.is_visible('#stop')

    async def done():
        await page.wait_for_function("document.querySelector('#stopSummary').hidden && !document.querySelector('#send').disabled")
        return await active_chat(page)

    await page.route('**/api.deepseek.com/**',model)
    await page.route('**/openrouter.ai/**',model)
    await page.goto(server.origin)
    await ready(page)
    await configure(page)
    await settings(page,{'contextFloor':2,'contextCeiling':10,'autoMemoryInterval':'10','autoMemoryMaxChars':500,'diceAutoAnalyze':False})
    await import_lina(page)
    for i in range(9):
        await send(page,f'合成灯塔记录 {i}')
    await start('删除这一轮')
    row=page.locator('#chatContent .bubble-row.user').last
    await row.locator('.message-tools > summary').click()
    await row.locator('.menu-more-v024 > summary').click()
    await row.get_by_role('button',name='删除这条及之后',exact=True).click()
    await page.wait_for_function("document.querySelectorAll('#chatContent .bubble-row.user').length===9")
    gate.set()
    deleted=await done()
    assert not deleted['memory'].get('prepared') and not deleted['memory']['summary']
    checks.append('整理中删除最后一轮，丢弃旧结果')

    mode='delay'
    await start('保留这一轮')
    first=await active_chat(page)
    await send(page,'整理期间的新一轮')
    during=await active_chat(page)
    assert len(calls)==2 and not during['memory'].get('prepared')
    assert during['contextWindow']['deferred'] and during['contextWindow']['startId']==first['contextWindow']['startId']
    assert '整理期间的新一轮' not in str(calls[-1])
    after=await done()
    prepared=after['memory']['prepared']
    assert prepared['throughTurns']==10 and prepared['throughId']==first['messages'][-1]['id']
    assert after['messages'][-2:]==during['messages'][-2:] and after['tracker']==during['tracker']
    assert await page.locator('#replyUsage-'+prepared['throughId']+' [data-kind="summary"] .usage-entry').count()==1
    await send(page,'使用准备好的摘要')
    active=await active_chat(page)
    assert active['memory']['summary']=='合成灯塔摘要' and not active['contextWindow'].get('deferred') and len(calls)==2
    checks.append('合成摘要延迟 3 秒，发送可用、窗口延后、无重复请求，原锚点和新增一轮均保留，下一轮启用')

    await settings(page,{'contextCeiling':26,'contextFloor':16})
    for i in range(7):
        await send(page,f'合成灯塔后续 {i}')
    mode='hold'
    gate.clear()
    await start('整理期间修改原文')
    row=page.locator('#chatContent .bubble-row:not(.user)').last
    await row.locator('.message-tools > summary').click()
    await row.get_by_role('button',name='编辑原文',exact=True).click()
    await row.locator('.message-edit textarea').fill('合成的修订原文')
    await row.get_by_role('button',name='保存原文',exact=True).click()
    await page.wait_for_selector('#chatContent .message-edit',state='detached')
    gate.set()
    edited=await done()
    assert '合成的修订原文' in edited['messages'][-1]['content'] and not edited['memory'].get('prepared')
    gate.clear()
    await start('整理期间重写')
    before=(await active_chat(page))['messages'][-1]['id']
    await confirm_reroll(page)
    await page.wait_for_function("!document.querySelector('#reroll').disabled && !document.querySelector('#streamRow')")
    gate.set()
    rewritten=await done()
    assert rewritten['messages'][-1]['id']!=before and not rewritten['memory'].get('prepared')
    checks.append('同 ID 修改原文或重写回复后，丢弃整理结果')
    gate.clear()
    await start('停止这次整理')
    await page.click('#wsOptionsOpen')
    await page.click('#memoryPanel > summary')
    for width in (1366,390):
        await page.set_viewport_size({'width':width,'height':780})
        await page.locator('#stopSummary').scroll_into_view_if_needed()
        assert await page.is_visible('#stopSummary') and '正在整理回忆' in await page.inner_text('#autoMemoryStatus')
        await page.screenshot(path=str(REPORTS/f'summary_lina_{width}.png'),animations='disabled')
    for manual in (False,True):
        if manual:
            started.clear()
            await page.click('#summarizeNow')
            await asyncio.wait_for(started.wait(),5)
            await page.wait_for_selector('#stopSummary:visible')
            assert await page.is_visible('#send') and not await page.is_visible('#stop')
        await page.click('#stopSummary')
        stopped=await done()
        assert stopped['memory']['lastError']=='整理已取消' and '回忆暂未整理成功' not in await page.text_content('#toast')
        assert not await page.is_visible('#errorDialog')
    gate.set()
    await page.keyboard.press('Escape')
    checks.append('自动和手动整理均可在记忆面板单独停止，取消不报失败')
    for mode,reason in [('refusal','拒答'),('empty','空回复'),('filter','内容过滤'),('long','超过 500 字上限')]:
        await settings(page,{'autoMemoryMaxChars':1000 if mode in ('refusal','filter') else 500})
        count=len(calls)
        await send(page,'合成异常 '+mode)
        await page.wait_for_function("reason=>document.querySelector('#toast').textContent.includes(reason)",arg=reason)
        failed=await done()
        toast=await page.inner_text('#toast')
        assert len(calls)==count+(3 if mode=='long' else 1)
        assert toast.startswith('回忆暂未整理成功：') and '旧摘要与原文都保留。再完成 10 轮后重试。' in toast
        assert ('「辅助和生图」' in toast)==(mode!='long') and reason in failed['memory']['lastError']
        assert failed['memory']['summary']==active['memory']['summary'] and not failed['memory'].get('prepared')
    assert not errors,errors
    checks.append('拒答、空回复、过滤和精简后超长均说明原因，前三种提示换辅助模型')
    first,compress,again=[packet['messages'][0]['content'] for packet in calls[-3:]]
    assert 'at most 500 Unicode' in compress and 'at most 375 Unicode' in again
    assert 'one line per scene: the outcome and what it changed' in first
    assert 'Keep older scenes shortest and the latest scene a little fuller' in first
    assert all('with a count and the latest change' in prompt for prompt in (first,compress,again))
    for prompt in (compress,again):
        assert 'Keep the six headings' in prompt and 'Shorten older scenes first' in prompt
        assert 'Keep only the outcome and change per scene' in prompt
        assert 'Remove step-by-step actions, descriptions and quoted dialogue' in prompt
        assert 'Do not add, change or reinterpret facts' in prompt
    assert len(failed['memory']['lastUsageRequests'])==3
    count=len(calls)
    mode='longer'
    await settings(page,{'contextFloor':2,'contextCeiling':3})
    for i in range(9):
        await send(page,f'合成退避 {i+1}')
        deferred=await done()
        assert len(calls)==count and deferred['contextWindow']['deferred']
        assert deferred['memory']['summary']==active['memory']['summary']
    await send(page,'合成第十轮')
    await page.wait_for_function("document.querySelector('#autoMemoryStatus').textContent.includes('已暂停')")
    paused=await done()
    assert len(calls)==count+3 and '591' in paused['memory']['lastError']
    await send(page,'合成暂停后')
    assert (await done())['contextWindow']['deferred'] and len(calls)==count+3
    await page.click('#wsOptionsOpen')
    if not await page.locator('#memoryPanel').evaluate('e=>e.open'):
        await page.click('#memoryPanel > summary')
    status=page.locator('#autoMemoryStatus')
    await status.scroll_into_view_if_needed()
    status_text=await status.inner_text()
    assert await status.is_visible() and all(t in status_text for t in ('591','调大上限','现在整理'))
    await page.screenshot(path=str(REPORTS/'summary_pause_390.png'),animations='disabled')
    await page.keyboard.press('Escape')
    checks.append('500 字上限精简目标 500/375，550 字拒收，9 轮窗口延后零请求，第 10 轮再发 3 次，591 字同因暂停')
    mode='near'
    await settings(page,{'autoMemoryMaxChars':1000})
    await send(page,'合成改上限')
    resumed=await done()
    assert len(calls)==count+6 and resumed['memory']['summary']=='灯'*1098
    assert not resumed['memory'].get('summaryRetry') and not resumed['contextWindow'].get('deferred')
    assert '略超上限' in await page.text_content('#autoMemorySizeStatus')
    assert not errors,errors
    checks.append('调大上限恢复，1098 字完整采用并标注略超上限')
    await ctx.close()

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
            FAIL['summary']=False
            await send(pg,'summary deferred fifth')
            deferred=await active_chat(pg)
            assert deferred['contextWindow']['startId']==start and deferred['contextWindow']['deferred']
            assert sum('archivist' in b['messages'][0]['content'] for b in LOG['all'][count:])==1
            await settings(pg,{'autoMemoryMaxChars':6000})
            await send(pg,'summary retry sixth');chat=await active_chat(pg)
            assert chat['contextWindow']['startId']!=start;assert chat['contextWindow']['startId']==[m for m in chat['messages'] if m['role']=='user'][-2]['id']
            checks.append('强制摘要先于正文；失败不裁剪且聊天继续；下一轮退避，调大上限后重试成功裁到保底')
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
            # Close the last message menu; on desktop it can cover the lower nav entries.
            await pg.evaluate("document.querySelectorAll('#chatContent details[open]').forEach(d=>d.open=false)")
            CACHE['mode']='deepseek';await settings(pg,{'trackerLegacyLabels':True});await send(pg,'KEY=legacy_value')
            assert 'TEST_PROBE=legacy_value' in LOG['chat'][-1]['messages'][0]['content']
            await settings(pg,{'trackerLegacyLabels':False});await send(pg,'KEY=fixed_value');assert 'TEST_PROBE=fixed_value' not in LOG['chat'][-1]['messages'][0]['content']
            assert '见本轮' in LOG['chat'][-1]['messages'][0]['content'];checks.append('旧占位符开关恢复当前值、默认关闭固定引用')
            start=(await active_chat(pg))['contextWindow']['startId'];await confirm_reroll(pg);await pg.wait_for_function("!document.getElementById('reroll').disabled && !document.getElementById('streamRow')");assert (await active_chat(pg))['contextWindow']['startId']==start
            FINISH['chat']='length';await send(pg,'A deliberately truncated mock reply');start=(await active_chat(pg))['contextWindow']['startId'];FINISH['chat']='stop'
            await pg.locator('#chatContent .footer').last.get_by_role('button',name='继续生成',exact=True).click();await pg.wait_for_function("!document.getElementById('send').disabled && !document.getElementById('streamRow')");assert (await active_chat(pg))['contextWindow']['startId']==start
            checks.append('实际按钮重写/继续生成保持窗口起点')
            row=pg.locator('#chatContent .bubble-row.user').last;await row.locator('.message-tools > summary').click();await row.get_by_role('button',name='编辑原文',exact=True).click();await row.locator('.message-edit textarea').fill('Edited historical user message')
            old_id=(await active_chat(pg))['id'];await row.get_by_role('button',name='只保存',exact=True).click()
            await pg.wait_for_function("[...document.querySelectorAll('#chatContent .bubble-row.user .content')].some(e=>e.textContent.includes('Edited historical user message'))")
            edited=await active_chat(pg);assert edited['id']!=old_id;assert edited['contextWindow']['startId'] in [m['id'] for m in edited['messages'] if m['role']=='user'];checks.append('编辑旧消息新建分支并校验窗口起点')
            # Simulate the exact old schema: changed historyLimit, absent new settings/window.
            await pg.evaluate("""async()=>{const r=indexedDB.open('mizuki_smallpack_v06');const db=await new Promise(a=>r.onsuccess=()=>a(r.result));await new Promise((a,b)=>{const t=db.transaction(['meta','chats'],'readwrite'),meta=t.objectStore('meta'),q=meta.get('settings');q.onsuccess=()=>{const x=q.result;x.value.historyLimit=18;delete x.value.contextFloor;delete x.value.contextCeiling;meta.put(x)};const c=t.objectStore('chats'),all=c.getAll();all.onsuccess=()=>{for(const x of all.result){delete x.contextWindow;c.put(x)}};t.oncomplete=a;t.onerror=()=>b(t.error)});db.close()}""")
            await pg.reload();await ready(pg);await configure(pg);await open_settings(pg);assert await pg.input_value('#contextFloor')=='9';assert await pg.input_value('#contextCeiling')=='19';await close_dialogs(pg)
            checks.append('实际旧字段 IndexedDB 数据刷新迁移 historyLimit18→9/19，原消息仍可读')
            assert not errors,errors;checks.append('浏览器无 pageerror')
            await background_summary(s,checks)
        finish_report('browser_v082',checks)
    except Exception as e:
        finish_report('browser_v082',checks,str(e));raise

if __name__=='__main__':asyncio.run(main())
