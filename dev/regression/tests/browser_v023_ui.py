"""Creation, prompt assembly, continuation, menus and long transcripts in Chromium."""
import asyncio
import base64
import hashlib
import io
import json
from pathlib import Path
import zipfile

from playwright.async_api import expect
from browser_common import APP, REPORTS, BrowserSession, finish_report, open_history_import, send
from browser_v016 import SyntheticModel, act, create_companion, init, upload
from browser_v022_images import image_bytes

EXTRA = r"""
Object.assign(v016,{
 assembly:()=>companionAssembleMessages(currentChat,{showLore:false,preview:true}),
 scrollAssembly:()=>assemblyScroll()?.scrollTop,
 busy:()=>operationBusy||loading,
 continue:id=>continueCompanionFrom(id),
 longTranscript:async (count,thumb)=>{
  const rows=Array.from({length:count},(_,i)=>({id:'synthetic-'+i,role:i%2?'assistant':'user',
    content:'Lina 灯塔原文 '+i,createdAt:iso(),
    ...(i%10>=7?{attachments:[{id:'photo-'+i,kind:'image',name:'Lina '+i+'.jpg',thumb,width:32,height:24}]}:{})}));
  const chat=makeSourceTranscript(currentCharacter.id,'Lina 的千条原文',rows,true);
  await db.putChat(chat);
  return chat.id;
 }
});
"""


async def screenshot(page,name):
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS/f'v023_{name}_Lina.png'),animations='disabled')


async def creation(server,mobile):
    page,errors=await init(server,SyntheticModel(),mobile,extra_bridge=EXTRA)
    await act(page,'go','create')
    await expect(page.get_by_role('heading',name='创建 / 导入')).to_be_visible()
    await screenshot(page,'create_mobile' if mobile else 'create_desktop')
    await expect(page.get_by_role('button',name='角色扮演')).to_have_attribute('aria-pressed','true')
    await expect(page.get_by_role('button',name='人机陪伴')).to_have_attribute('aria-pressed','false')
    await expect(page.get_by_label('模板')).to_be_hidden()
    await expect(page.get_by_label('模板')).to_have_value('simple')
    await page.get_by_text('高级 · 角色卡结构',exact=True).click()
    await expect(page.get_by_label('模板')).to_be_visible()
    await page.get_by_role('button',name='人机陪伴',exact=False).click()
    await page.get_by_role('textbox',name='角色名字',exact=True).fill('Lina 合成新角色')
    await expect(page.get_by_label('模板').locator('option',has_text='OD 结构')).to_have_count(1)
    await expect(page.get_by_label('模板').locator('option',has_text='酒馆结构')).to_have_count(1)
    await page.get_by_role('button',name='新建空白角色').click()
    await expect(page.get_by_role('heading',name='Lina 合成新角色')).to_be_visible()
    await expect(page.locator('#mzChoice[open]')).to_have_count(0)
    assert (await act(page,'role'))['mode']=='companion'
    await act(page,'go','create')
    await page.get_by_role('button',name='导入 OD 角色卡',exact=True).click()
    await expect(page.locator('#odFiles')).to_be_attached()
    await page.evaluate('document.querySelectorAll("dialog[open]").forEach(d=>d.close())')
    async with page.expect_file_chooser() as chooser:
        await page.get_by_role('button',name='导入酒馆角色卡',exact=False).click()
    assert (await chooser.value).element
    await open_history_import(page)
    claude=[{'uuid':f'lina-{i}','name':f'Lina 合成会话 {i}','model':f'model-{i}',
             'chat_messages':[{'uuid':f'm{i}','sender':'human','created_at':'2026-11-02T08:00:00Z','text':'Lina，灯塔日志。'}]}
            for i in range(3)]
    await page.locator('#icFile').set_input_files(upload('conversations.json',claude))
    try:
        await expect(page.locator('#icSessions')).to_be_visible()
    except AssertionError as error:
        raise AssertionError((await page.locator('#icError').text_content(),await page.locator('#toast').text_content())) from error
    await expect(page.get_by_label('导入为',exact=True)).to_have_value('rp')
    # Import from the list without a preselected purpose to exercise automatic detection.
    await page.locator('#importChatDialog').evaluate('d=>d.close()')
    await act(page,'go','chats')
    await page.get_by_role('button',name='导入以前的聊天',exact=True).click()
    await page.locator('#importChatDialog[open]').wait_for()
    await page.wait_for_function('!v016.busy()')
    await page.locator('#icFile').set_input_files(upload('conversations.json',claude))
    await expect(page.locator('#icSessions')).to_be_visible()
    await expect(page.get_by_label('导入为',exact=True)).to_have_value('companion')
    filters=page.locator('.import-model-filter')
    await filters.locator('summary').click()
    await filters.get_by_role('button',name='全不选').click()
    await expect(page.locator('.import-filter-count')).to_have_text('当前显示 0 段对话')
    await filters.get_by_label('model-0',exact=True).check()
    await filters.get_by_label('model-1',exact=True).check()
    await expect(page.locator('.import-filter-count')).to_have_text('当前显示 2 段对话')
    assert not errors,errors
    await page.context.close()


async def claude_import(server):
    model=SyntheticModel()
    page,errors=await init(server,model,mobile=True)
    await act(page,'go','create')
    await page.get_by_role('button',name='人机陪伴',exact=False).click()
    entry=page.get_by_role('button',name='从 ChatGPT / Claude / DeepSeek / OD 导入聊天记录',exact=True)
    await entry.scroll_into_view_if_needed()
    await screenshot(page,'claude_entry_mobile')
    await open_history_import(page)
    await expect(page.locator('#icPick')).to_contain_text('Claude 导出的 .zip 或 conversations.json')
    await screenshot(page,'claude_picker_mobile')
    data=io.BytesIO()
    with zipfile.ZipFile(data,'w',zipfile.ZIP_DEFLATED) as archive:
        archive.write(Path(__file__).parent/'fixtures/claude/conversations.json','conversations.json')
        archive.writestr('users.json','[]')
    await page.locator('#icFile').set_input_files(upload('lina-claude.zip',data.getvalue()))
    await expect(page.get_by_label('导入为',exact=True)).to_have_value('companion')
    await expect(page.locator('#icSessionList input')).to_have_count(2)
    await page.get_by_role('checkbox',name='Lina 合成灯塔日志').check()
    await page.get_by_role('button',name='选好对话，继续').click()
    panel=page.locator('#icCompanionPanel')
    await expect(panel.get_by_label('角色名字')).to_have_value('Claude')
    for text in ['2 天 · 2 条原文','思考过程 1','工具消息 2','未知内容片段 1','附件占位：文件 2、图片 1']:
        await expect(panel).to_contain_text(text)
    await panel.get_by_role('heading',name='导入报告').scroll_into_view_if_needed()
    await screenshot(page,'claude_report_mobile')
    await panel.get_by_role('button',name='开始整理',exact=True).click()
    save=panel.get_by_role('button',name='保存角色与记忆档案')
    await expect(save).to_be_visible(timeout=50000)
    assert [kind for kind,_ in model.packets].count('IMPORT_KIND')==1
    for skipped in ['合成未选正文','合成附件正文','合成工具','合成思考','合成语音','合成旧字段']:
        assert skipped not in str(model.packets)
    await save.click()
    await expect(page.get_by_role('heading',name='Claude',exact=True)).to_be_visible()
    role=await act(page,'role')
    assert role['mode']=='companion' and await act(page,'job') is None
    backup=await act(page,'backup')
    assert set(backup['companionArchives'][role['id']]['days'])=={'2026-10-28','2026-10-29'}
    source,=[c for c in backup['chats'] if c['characterId']==role['id'] and c.get('sourceTranscript')]
    assert source['title']=='Lina 合成灯塔日志' and source['companion']['kind']=='companion'
    assert [(m['original']['platform'],m['role'],m['createdAt']) for m in source['messages']]==[
        ('claude','user','2026-10-28T22:59:00.123Z'),('claude','assistant','2026-10-28T23:01:00.000Z')]
    assert not errors,errors
    await page.context.close()


async def assembly_and_history(server):
    model=SyntheticModel()
    page,errors=await init(server,model,extra_bridge=EXTRA)
    path,role=await create_companion(page,None)
    before=await act(page,'backup')
    await act(page,'go',path+'/assembly')
    panel=page.locator('[data-assembly-role]')
    await expect(panel).to_be_visible()
    await panel.get_by_role('button',name='预览本轮请求',exact=True).click()
    dialog=page.locator('dialog[open]')
    await expect(dialog).to_contain_text('空白临时对话')
    await dialog.get_by_label('这轮要发的话（只用于预览）').fill('Lina，单次预览的合成消息')
    await dialog.locator('#assemblySkipRetrieval').check()
    await dialog.get_by_role('button',name='生成预览',exact=False).click()
    await expect(dialog).to_contain_text('Lina，单次预览的合成消息')
    await page.evaluate("document.querySelector('dialog[open]').close()")
    assert await act(page,'backup')==before
    card=panel.locator('[data-assembly-module="card"]')
    await card.scroll_into_view_if_needed()
    await card.get_by_role('button',name='打开编辑页').click()
    await page.get_by_role('button',name='← 返回提示词组装').click()
    await expect(panel).to_have_attribute('open','')
    relationship=panel.locator('[data-assembly-module="relationship"]')
    edit=relationship.get_by_role('button',name='打开编辑页')
    await edit.scroll_into_view_if_needed()
    await edit.click()
    await page.wait_for_function('!v016.busy()')
    await page.go_back()
    await expect(panel).to_have_attribute('open','')
    await page.wait_for_function('history.state?.assemblyView && Math.abs(v016.scrollAssembly()-history.state.assemblyView.top)<=2')
    await expect(panel).to_contain_text('导入的接续原文（tail）')
    await expect(panel).to_contain_text('本对话消息')
    await act(page,'go',path)
    await page.get_by_role('button',name='开始新对话',exact=True).click()
    await page.wait_for_function('v016.chat()?.draft')
    await send(page,'Lina，晚上好。')
    for index in range(3):
        await send(page,f'Lina，合成记录 {index}。')
    await act(page,'go',path+'/assembly')
    capability=panel.get_by_label('能力边界开关',exact=True)
    await capability.uncheck()
    await page.wait_for_function('async id=>(await v016.archive(id)).settings.assembly.off.includes("capability")',arg=role)
    await act(page,'go','chat/'+(await act(page,'chat'))['id'])
    assert not any('只能发文字' in str(row['content']) for row in (await act(page,'assembly'))['messages'])
    await act(page,'continue',(await act(page,'chat'))['messages'][-1]['id'])
    new=await act(page,'chat')
    tail=new['companion']['tail']
    assert tail
    displayed=await page.locator('[data-tail-role]').evaluate_all('rows=>rows.map(r=>[r.dataset.tailRole,r.querySelector(".continuation-tail-text").textContent])')
    prompt=(await act(page,'assembly'))
    sent=[(m['role'],m['text']) for m in prompt['blocks'] if m['id']=='history']
    assert [tuple(row) for row in displayed]==sent==[(m['role'],m['content']) for m in tail]
    await page.get_by_role('heading',name='接续的前文').wait_for()
    await screenshot(page,'continuation')
    thumbnail='data:image/jpeg;base64,'+base64.b64encode(image_bytes('JPEG')).decode()
    source=await act(page,'longTranscript',1000,thumbnail)
    metrics=await page.evaluate("""async id=>{
      const started=performance.now();
      await v016.go('chat/'+id);
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const list=document.getElementById('chatContent'),sc=document.getElementById('chatScroll');
      const first={ms:performance.now()-started,rows:list.querySelectorAll('.bubble-row').length,images:list.querySelectorAll('img').length};
      sc.scrollTop=70;
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const anchor=list.querySelector('.bubble-row'),before=anchor.getBoundingClientRect().top;
      const scrollStart=performance.now();
      list.querySelector('.transcript-more button').click();
      const after=anchor.getBoundingClientRect().top;
      return {first,prepend:{ms:performance.now()-scrollStart,rows:list.querySelectorAll('.bubble-row').length,anchor_shift_px:after-before}};
    }""",source)
    assert 0<metrics['first']['rows']<=72 and 0<metrics['first']['images']<72,metrics
    assert 72<metrics['prepend']['rows']<=144 and abs(metrics['prepend']['anchor_shift_px'])<=2,metrics
    assert metrics['first']['ms']<2200 and metrics['prepend']['ms']<350,metrics
    (REPORTS/'v023-transcript-performance.json').write_text(json.dumps({
        'artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),
        'fixture':{'messages':1000,'thumbnails':300},**metrics},indent=2)+'\n')
    assert not errors,errors
    await page.context.close()


async def chat_layout(server,mobile):
    page,errors=await init(server,SyntheticModel(),mobile,extra_bridge=EXTRA)
    await create_companion(page,None)
    await page.get_by_role('button',name='开始新对话',exact=True).click()
    await page.wait_for_function('v016.chat()?.draft')
    await send(page,'晚安')
    if mobile:
        await expect(page.locator('#wsChatTitle')).to_be_visible()
        await screenshot(page,'chat_390')
    else:
        for width in (1366,1920,2560):
            await page.set_viewport_size({'width':width,'height':900})
            bounds=await page.evaluate("""()=>['.main>.top','#chatContent','#composerWrap'].map(q=>{
              const {left,right}=document.querySelector(q).getBoundingClientRect();
              return [left,right];
            })""")
            assert all(max(bound[i] for bound in bounds)-min(bound[i] for bound in bounds)<=2 for i in (0,1)),bounds
            await screenshot(page,f'chat_{width}')
    for length in ('short','long'):
        if length=='long':
            await page.keyboard.press('Escape')
            await send(page,'Lina，灯塔的值班记录还在整理中。我们可以把船只到港和周末灯光测试分开。'*5)
        row=page.locator('#chatContent .bubble-row.user').last
        height=(await row.bounding_box())['height']
        await row.locator('.message-tools > summary').click()
        await expect(page.locator('.message-actions:popover-open')).to_be_visible()
        assert abs((await row.bounding_box())['height']-height)<=1
        await screenshot(page,'menu_'+('mobile' if mobile else 'desktop')+'_'+length)
    await expect(page.locator('.reply-model')).to_have_count(0)
    assert not errors,errors
    await page.context.close()



async def role_archive(server):
    page,errors=await init(server,SyntheticModel(),extra_bridge=EXTRA)
    path,id_=await create_companion(page,None)
    await page.get_by_role('button',name='开始新对话',exact=True).click()
    await page.wait_for_function('v016.chat()?.draft')
    await send(page,'Lina，这是会留下的合成对话。')
    chat=(await act(page,'chat'))['id']
    await act(page,'go','characters')
    role_card=page.locator('#wsPage .ws-role-card').filter(has_text='Lina')
    async def remove(with_chats):
        await role_card.locator('.ws-role-more summary').click()
        await role_card.get_by_role('button',name='删除角色',exact=True).click()
        dialog=page.get_by_role('dialog').filter(has_text='同时把这个角色的')
        option=dialog.get_by_role('checkbox')
        await expect(option).not_to_be_checked()
        await expect(dialog).to_contain_text('陪伴档案和私有外貌都会保留')
        if with_chats:
            await option.check()
        await dialog.get_by_role('button',name='删除角色',exact=True).click()
        await page.wait_for_function('!v016.busy()')
    await remove(False)
    assert not (await act(page,'from',chat)).get('archivedAt')
    await act(page,'go','chats')
    group=page.locator('.removed-role-chats')
    await group.locator('summary').first.click()
    await group.get_by_label('对话操作',exact=True).click()
    await expect(group.get_by_role('button',name='移入回收站',exact=True)).to_be_visible()
    await expect(group.get_by_role('button',name='改标题',exact=True)).to_be_visible()
    await group.get_by_role('button',name='恢复角色',exact=True).click()
    await expect(group).to_have_count(0)
    await act(page,'go','characters')
    await remove(True)
    assert (await act(page,'from',chat))['archivedAt']
    await act(page,'go','chats')
    await expect(group).to_have_count(0)
    assert not errors,errors
    await page.context.close()

async def main():
    checks=[]
    failed=[]
    async with BrowserSession(listen=False) as server:
        for title,run in (
            ('创建用途与模型多选，桌面和 390px',lambda: both(creation,server)),
            ('Claude 合成 ZIP 选段、报告、分类、跨日整理、保存陪伴角色和原文',lambda: claude_import(server)),
            ('组装独立页、预览、返回、能力开关、接续与 1000 条历史性能',lambda: assembly_and_history(server)),
            ('三个桌面宽度、390px 标题和菜单浮层',lambda: both(chat_layout,server)),
            ('角色归档的两种结果、会话分组和操作菜单',lambda: role_archive(server)),
        ):
            try:
                await run()
                checks.append(title)
            except Exception as error:
                import traceback
                traceback.print_exc()
                failed.append(repr(error))
    finish_report('browser_v023_ui',checks,'\n'.join(failed) if failed else None)
    if failed:
        raise SystemExit(1)


async def both(run,server):
    for mobile in (False,True):
        await run(server,mobile)


if __name__=='__main__':
    asyncio.run(main())
