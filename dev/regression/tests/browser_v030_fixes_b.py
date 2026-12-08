"""Batch B acceptance on the assembled client, using only synthetic Lina data."""
import asyncio
import os
from pathlib import Path

from playwright.async_api import expect
from browser_common import REPORTS, finish_report, start_role_chat
from browser_mock import CORS, handle
from browser_v016 import act
from browser_v025_cache import CacheModel
from browser_v026_plugins import PluginHandler
from browser_v026_support import V026BrowserSession, init_v026
from browser_v0282_panel import panel_frame
from browser_v029_ui import EXTRA, LARGE, SMALL, card

SCREENS = Path(os.environ.get('MIZUKI_SCREENSHOT_DIR') or REPORTS)
VIEW = """<section style="height:100vh" id="lina-viewport">Lina 合成视口
<button id="grow">添加内容</button></section>
<script>document.querySelector('#grow').onclick=()=>{
 const section=document.createElement('section');section.style.height='300px';
 section.textContent='Lina 合成新增内容';document.querySelector('#lina-viewport').after(section);
};</script>"""
WIDE_VIEW = """<section><table id="lina-wide" style="min-width:350px"><tr><td>Lina 合成宽表格</td></tr></table>
<div hidden style="height:100vh"></div></section>
<script type="module">
 await Mizuki.setHeight(200);
 await Mizuki.setHeight(200);
 window.linaHeightReady=true;
</script>"""
BRIDGE = EXTRA + r"""
Object.assign(v016,{
 sizeB:()=>{const r=[...scriptFramesV026.values()].find(r=>r.html?.includes('lina-viewport'));
  return {height:r?.sandbox?.iframe.offsetHeight,top:$('chatScroll').scrollTop,
   frozen:r?.frameSize?.frozen,logs:(scriptLogsV026.get(currentCharacter.id)||[]).filter(l=>l.message.includes('已固定显示高度')).length};},
 frameSequenceB:events=>{
  const iframe=document.createElement('iframe'),host=document.createElement('div');
  const record={html:'<!-- height:100vh --><style>/* height:100vh */</style><script>const css="height:100vh"',sandbox:{iframe},host};
  return events.map(event=>{
   if(typeof event==='number'){
    iframe.style.height=event+'px';scriptFrameHeightV030(record,event);
   }else if(event===null){record.viewEpoch=(record.viewEpoch||0)+1;}
   else scriptFrameSnapshotV030(record,event);
   return [parseInt(iframe.style.height)||0,record.frameSize?.frozen];
  });
 },
 removeStatusB:()=>{currentChat.messages.pop();renderAll();},
 addStatusB:()=>{currentChat.messages.push({role:'assistant',id:'lina-status-latest',content:'Lina 合成近况。\n<StatusPlaceHolderImpl/>'});renderAll();},
 versionFixtureB:async()=>{
  await roleWriteV027(currentCharacter.id,r=>{r.tavern={...r.tavern,mvu:true};});
  const chat=currentChat;delete chat.draft;
  const initial={stat_data:{x:0},token:'start'};
  const user={role:'user',id:uid(),content:'Lina 合成变量',tavernVariableSnapshot:clone(initial),tavernWorldSnapshot:{turn:7}};
  const reply=n=>({role:'assistant',id:'lina-version-'+n,content:"<UpdateVariable>_.add('x',"+n+");</UpdateVariable>",
   partial:n===2,tavernVariableSnapshot:{stat_data:{x:99},token:'v'+n},tavernWorldSnapshot:{turn:n}});
  const a=reply(1),b=reply(2),legacy=captureReplyVersionState(user);
  delete legacy.tavernSnapshots;delete legacy.user.tavernVariableSnapshot;delete legacy.user.tavernWorldSnapshot;
  rememberReplyVersion(a,b,legacy,captureReplyVersionState(user));
  chat.messages.push(user,b);chat.tavernVariables=clone(b.tavernVariableSnapshot);chat.tavernWorldState={turn:2};
  await persistChat(chat);renderAll();return chat.id;
 },
 pickB:n=>selectReplyVersion(currentChat.messages.findLast(m=>m.role==='assistant').id,'lina-version-'+n),
 versionB:async(id=null)=>{const c=id?await db.getChat(id):currentChat;
  return [c.id,c.tavernVariables.stat_data.x,c.tavernVariables.token,c.tavernWorldState.turn,c.messages.at(-1).id];},
 playerSnapshotsB:async id=>{const c=await db.getChat(id),u=c.messages.find(m=>m.role==='user');
  return [u.tavernVariableSnapshot,u.tavernWorldSnapshot,Object.hasOwn(c.messages.at(-1),'partial')];},
 laterB:async()=>{currentChat.messages.push({id:'later',role:'user',content:'Lina 合成后续'});await persistChat(currentChat);renderAll();},
 regexB:async()=>{
  const text='Lina '+'a'.repeat(2200)+'b';
  const rules=[['/a+a+b/g','body',2],['/(?<!X)Lina/g','thought',6],['/a+a+b/g','short',6]].map(([findRegex,replaceString,p],i)=>({
   id:'lina-fix-regex-'+i,scriptName:'Lina 合成规则 '+i,findRegex,replaceString,placement:[p],markdownOnly:true}));
  await roleWriteV027(currentCharacter.id,c=>{c.cardV2.data.extensions.regex_scripts=rules;});
  const m={role:'assistant',id:'lina-regex',content:text,reasoning:text};
  currentChat.messages.push(m);resetChatWindowV024();renderAll();
  return [2,6].map(placement=>TavernRegexV025.apply(text,{...tavernRegexContextV025(currentChat,m,'display',0),placement}).diagnostics.map(d=>d.code));
 },
 enableSharedB:async()=>{await scriptSaveSharedV028(currentCharacter,true,{ask:false});},
 regexUnavailableB:()=>{
  const Native=window.Worker;
  window.Worker=undefined;
  const m={role:'assistant',id:'lina-unavailable',content:'Lina '+'a'.repeat(2200)+'b',reasoning:'Lina'};
  currentChat.messages.push(m);resetChatWindowV024();renderAll();
  v016.restoreWorkerB=()=>{window.Worker=Native;};
 },
 regexDiagsB:(id='lina-regex')=>currentChat.tavernDiagnostics?.filter(d=>d.mode==='display'&&d.messageId===id)||[],
 concurrentB:async prepare=>{
  if(prepare)await roleWriteV027(currentCharacter.id,r=>{
   r.cardV2.data.character_book={scan_depth:2,entries:[]};r.tavern.worldMode='librarian';
  });
  const c=currentCharacter;
  const save=prepare?tavernPrepareRoleV027(c,{close(){}}):scriptSaveSharedV028(c,true,{ask:false});
  await Promise.all([save,roleWriteV027(c.id,r=>{r.statusSidebarCollapsedV028=prepare;})]);
  const stored=await db.getCharacter(c.id);
  return [stored.statusSidebarCollapsedV028,prepare?stored.tavern.worldMode==='tavern':await scriptSharedAllowedV028(stored)];
 },
 labelB:async kind=>{try{await companionAsk(kind,'Lina synthetic',{},undefined);}catch(e){return e.message;}},
});
"""


HEIGHT_BRIDGE = BRIDGE + r"""
const heightTraceB=[],heightCallbackB=scriptFrameHeightV030;
scriptFrameHeightV030=function(record,report){
 heightCallbackB(record,report);
 if(record.html?.includes('id="lina-wide"'))heightTraceB.push([report,record.sandbox.iframe.offsetHeight,record.frameSize.frozen]);
};
v016.heightTraceB=()=>heightTraceB.splice(0);
"""


async def check_sandbox_sizes(server, fixture):
    page, errors = await init_v026(server, CacheModel(), extra_bridge=HEIGHT_BRIDGE)
    try:
        await act(page, 'seedMvu026', fixture)
        await start_role_chat(page)
        visible = page.locator('.status-shell-v028:visible')
        await act(page, 'replaceStatus029', WIDE_VIEW)
        await act(page, 'prepareInteractive029')
        frame = await panel_frame(page, '#lina-wide')
        await expect(visible).to_have_attribute('data-viewport-v028', 'inline')
        # Sandbox CSP blocks eval, so poll with evaluate() instead of wait_for_function().
        for _ in range(100):
            if await frame.evaluate('() => window.linaHeightReady === true'):
                break
            await page.wait_for_timeout(100)
        else:
            raise AssertionError('sandbox height fixture did not finish')
        trace = await act(page, 'heightTraceB')
        first = next(i for i, row in enumerate(trace) if row[0] == 200)
        assert trace[first:first+2] == [[200, await page.evaluate('innerHeight'), False], [200, 200, False]], trace
        for reports, heights, frozen in [
            ([200, 300, 404, 505, 504, 506], [200, 300, 404, 404, 404, 404], [False]*3+[True]*3),
            ([200, 232, 232, 264, 264, 296], [200, 232, 232, 264, 264, 264], [False]*5+[True]),
        ]:
            await frame.evaluate('async reports=>{for(const height of reports)await Mizuki.setHeight(height);}', reports)
            trace = await act(page, 'heightTraceB')
            expected = list(map(list, zip(reports, heights, frozen)))
            assert any(trace[i:i+len(expected)] == expected for i in range(len(trace))), trace
        assert not errors, errors
    finally:
        await page.context.close()


async def main():
    checks = []
    REPORTS.mkdir(exist_ok=True)
    SCREENS.mkdir(parents=True, exist_ok=True)
    try:
        async with V026BrowserSession(enhanced=False, handler=PluginHandler) as server:
            page, errors = await init_v026(server, CacheModel(), extra_bridge=BRIDGE)
            fixture = card()
            fixture['data']['extensions']['regex_scripts'][0]['replaceString'] = SMALL
            await act(page, 'seedMvu026', fixture)
            await start_role_chat(page)
            await act(page, 'addStatusB')
            await expect(page.locator('#toast')).to_be_hidden()
            visible = page.locator('.status-shell-v028:visible')
            for width, mode in [(1280, 'desktop'), (1024, 'mobile')]:
                await page.set_viewport_size({'width': width, 'height': 820})
                await expect(visible).to_have_count(1)
                await expect(visible).to_have_attribute('data-viewport-v028', mode)
                panel = visible.locator('[data-status-panel-v028]')
                await expect(panel).to_have_attribute('data-status-message-v028', 'lina-status-latest')
                if mode == 'desktop':
                    await expect(visible).to_have_attribute('open', '')
                    assert (await panel.bounding_box())['width'] >= 300
                else:
                    await expect(visible).not_to_have_attribute('open', '')
                    await expect(page.locator('.status-shell-v028[hidden]')).to_have_count(1)
                assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                await page.screenshot(path=str(SCREENS / f'Lina_{width}.png'), animations='disabled')
            await page.set_viewport_size({'width': 1280, 'height': 820})
            await expect(visible).to_have_attribute('data-viewport-v028', 'desktop')
            for width, mode in [(808,'desktop'),(807,'mobile'),(831,'mobile'),(832,'desktop')]:
                await page.locator('#chatScroll').evaluate("""(sc,w)=>{
                    sc.style.width=sc.style.minWidth=sc.style.maxWidth=w+'px';
                    window.dispatchEvent(new Event('resize'));
                }""", width)
                await expect(visible).to_have_attribute('data-viewport-v028', mode)
            await page.locator('#chatScroll').evaluate("""sc=>{
                for(const key of ['width','min-width','max-width'])sc.style.removeProperty(key);
                window.dispatchEvent(new Event('resize'));
            }""")
            await act(page, 'removeStatusB')
            await act(page, 'replaceStatus029', LARGE)
            await expect(page.locator('.status-inline-v029[open]:visible')).to_be_visible()
            for html, mode in [
                ('<canvas></canvas>', 'inline'),
                ('<table style="width:329px"><tr><td>Lina</td></tr></table>', 'inline'),
                ('<table style="width:328px"><tr><td>Lina</td></tr></table>', 'desktop'),
                ('<table style="min-width:350px"><tr><td>Lina</td></tr></table>', 'inline'),
            ]:
                await act(page, 'replaceStatus029', '<section>'+html+'</section>')
                await expect(visible).to_have_attribute('data-viewport-v028', mode)
            checks.append('B4 1280px 普通面板进入可读侧栏，1024px 仅最新面板折叠显示；验证 808/832px 滞回、大型表单、画布及宽表格')
            reports = ['Lina', 200, 300, 400, 500, 500, 'Lina 2', 500]
            states = await act(page, 'frameSequenceB', reports)
            assert states == [[0,False],[200,False],[300,False],[400,False],[400,True],
                              [400,True],[400,False],[500,False]], states
            states = await act(page, 'frameSequenceB', ['Lina',200,208,216,224,288,289,None,'new',200,240,280,320])
            assert states[4:7] == [[216,True],[216,True],[289,False]] and states[-1] == [280,True], states
            for reports, frozen in [([200,300,404,505],True), ([200,300,404,512],False)]:
                states = await act(page, 'frameSequenceB', ['Lina', *reports])
                assert states[-1][1] == frozen, states
            await act(page, 'replaceStatus029', VIEW)
            await act(page, 'prepareInteractive029')
            frame = await panel_frame(page, '#lina-viewport')
            await page.wait_for_function('v016.sizeB().frozen', timeout=2000)
            before = await act(page, 'sizeB')
            await page.wait_for_timeout(1100)
            assert before == await act(page, 'sizeB') and before['logs'] == 1, before
            await frame.locator('#grow').evaluate("button=>{button.textContent='更换文字'}")
            await page.wait_for_function('!v016.sizeB().frozen')
            await page.wait_for_timeout(800)
            assert (await act(page, 'sizeB'))['height'] == before['height']
            await frame.locator('#grow').evaluate('button=>button.click()')
            await page.wait_for_function('h=>v016.sizeB().height>=h+250', arg=before['height'])
            await act(page, 'enableSharedB')
            await page.wait_for_function("document.querySelector('#scriptSharedHostV028 iframe') && v016.sizeB().frozen", timeout=10000)
            shared_height = (await act(page, 'sizeB'))['height']
            frame = await panel_frame(page, '#lina-viewport')
            await frame.locator('#grow').evaluate('button=>button.click()')
            await page.wait_for_function('h=>v016.sizeB().height>=h+250', arg=shared_height)
            await check_sandbox_sizes(server, fixture)
            checks.append('B2 真实 100vh 子页在两秒内稳定；贴底位置保持不动，新增内容后高度恢复增长')

            # Use a fresh role/chat so that script permissions cannot affect the other fixtures.
            page, errors2 = await init_v026(server, CacheModel(), extra_bridge=BRIDGE)
            await act(page, 'seedMvu026', fixture)
            await start_role_chat(page)
            original = await act(page, 'versionFixtureB')
            for n in (1, 2, 1, 2):
                await act(page, 'pickB', n)
                assert await act(page, 'versionB', original) == [original,n,'v'+str(n),n,'lina-version-'+str(n)]
                assert await act(page, 'playerSnapshotsB', original) == [dict(stat_data={'x':0}, token='start'),{'turn':7},n==2]
            await act(page, 'laterB')
            switch = asyncio.create_task(act(page, 'pickB', 1))
            await page.get_by_role('button', name='创建分支并切换', exact=True).click()
            await switch
            branch = await act(page, 'versionB')
            assert branch[0] != original and branch[1:] == [1,'v1',1,'lina-version-1']
            assert await act(page, 'versionB', original) == [original,2,'v2',2,'later']
            checks.append('B1 来回切换持久化普通变量、MVU 与世界书，历史切换产生独立分支并保留原对话')
            codes = await act(page, 'regexB')
            assert codes == [['work_limit'], ['unsafe_pattern', 'work_limit']], codes
            row = page.locator('.bubble-row[data-message-id="lina-regex"]')
            await expect(row.locator('.content')).to_have_text('Lina body')
            await expect(row.locator('.reasoning pre')).to_have_text('thought short')
            assert not await act(page, 'regexDiagsB')
            await act(page, 'regexUnavailableB')
            await page.wait_for_function("""() => ['unsafe_pattern','work_limit'].every(code=>
                v016.regexDiagsB('lina-unavailable').some(d=>d.code===code&&d.message.endsWith('（Worker 执行结论）')))""")
            diagnostics = await act(page, 'regexDiagsB', 'lina-unavailable')
            assert {(d['code'], d['name']) for d in diagnostics} == {
                ('work_limit','Lina 合成规则 0'), ('unsafe_pattern','Lina 合成规则 1')}
            await act(page, 'restoreWorkerB')
            checks.append('B3 正文和推理使用真实 Worker，保留规则顺序和 placement，无预检跳过诊断')
            for prepare in (False, True):
                result = await act(page, 'concurrentB', prepare)
                assert result == [prepare, True], (prepare, result)
            checks.append('B5 两个设置入口与同角色字段并发写入真实 IndexedDB，设置和字段均保留')

            async def invalid(route):
                if route.request.method == 'OPTIONS':
                    return await handle(route)
                await route.fulfill(headers=CORS, json={'choices':[{'message':{'content':'invalid'},'finish_reason':'stop'}]})
            await page.route('**/api.deepseek.com/**', invalid)
            for kind, label in [('L4','每日记忆'),('L4-MERGE','每日记忆分段合并'),('L2','月度记忆'),('L0','关系说明'),
                                ('EMOTION','事件情绪'),('IMPORT_KIND','导入记录的类型'),('VOICE-FEEDBACK','语气反馈'),('CORRECTIONS','记忆纠错')]:
                error = await act(page, 'labelB', kind)
                assert '整理'+label+'时' in error, error
            checks.append('B6 八种辅助任务收到两次无效 JSON 后显示相应中文标签')
            assert not errors and not errors2, (errors, errors2)
        finish_report('browser_v030_fixes_b', checks)
    except Exception as error:
        finish_report('browser_v030_fixes_b', checks, str(error))
        raise


if __name__ == '__main__':
    asyncio.run(main())
