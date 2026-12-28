"""Real Chromium MVU acceptance. Lina fixtures, mocked model HTTP only.

The actual app DOM, IndexedDB, send/archive/edit/delete/fork and variable editor
run unmodified. Fixture and read-only inspection access uses the v016 bridge.
History replay helper checks are labelled separately from sandbox RPC tests.
"""
import asyncio
import json
from pathlib import Path
from playwright.async_api import expect
from browser_common import APP, REPORTS, BrowserSession, finish_report, send, start_role_chat, open_more, ready
from browser_mock import CORS, handle, usage
import browser_v016
from browser_v016 import SyntheticModel, act, init

ROOT=Path(__file__).resolve().parents[1]/'测试卡/v026_synthetic/mvu'
BRIDGE=r"""
Object.assign(v016,{
 seedMvu026:async(raw,mode='rp')=>{
  const parsed=await Content.importCardFile(new File([JSON.stringify(raw)],'Lina-MVU-synthetic.json',{type:'application/json'}),{openZip:Zip.open});
  const c={id:uid(),...parsed,displayName:parsed.name,lore:[],avatar:'',supplement:'',createdAt:iso(),mode,tracker:{enabled:false},referenceSettings:{mode:'keyword',budget:1200,timeout:8}};
  tavernApplyCardV025(c);nextImportPurpose=mode;const saved=await roleImport(c);saved.tracker={...(saved.tracker||{}),enabled:false};await db.putCharacter(saved);await reloadCharacters();await wsSelectRoleAfterImport(saved.id);return saved.id;
 },
 mvuPreview026:()=>{const copy=clone(currentChat);const messages=promptMessages(copy,{showLore:false,preview:true});return {messages,assembly:tavernAssemblyV025.get(copy),chat:copy};},
 mvuArchiveAgain026:async()=>{const m=currentChat.messages.at(-1);await tavernArchiveMessageV025(currentChat,m);return clone(currentChat.tavernVariables);},
 mvuHistoryReplay026:async(index,text,remove=false)=>{
  if(remove)currentChat.messages.splice(index,1);
  else{currentChat.messages[index].content=text;await tavernEditedV025(currentChat,index);}
  mvuReplayAfterHistoryV026(currentChat,remove?index:index+1);await persistChat(currentChat);renderAll();return clone(currentChat);
 },
 mvuCheckpoint026:async(value)=>{currentChat.tavernVariables.stat_data.Lina.体力[0]=value;await tavernVariableCheckpointV025();return clone(currentChat);},
 mvuVars026:()=>clone(currentChat?.tavernVariables||{}),
 mvuImportReport026:()=>mvuReportV026(currentCharacter),
});
"""

def block(text):return '<UpdateVariable>\n'+text+'\n</UpdateVariable>'

def card(mode='librarian'):
    raw=json.loads((ROOT/'init-json.json').read_text())
    raw['Lina'].update({'名字':'{{char}}','伙伴':'{{user}}'})
    raw['初始化哨兵']='INIT_ONLY_DO_NOT_SEND'
    return {'spec':'chara_card_v2','spec_version':'2.0','data':{
        'name':'Lina MVU Synthetic','description':'Lina 是成年灯塔管理员。HP={{get_message_variable::stat_data.Lina.体力[0]}}；缺失={{get_chat_variable::missing}}。',
        'personality':'平静，直接。','scenario':'港口旁的灯塔。','mes_example':'','system_prompt':'','post_history_instructions':'',
        'first_mes':'Lina 在码头等你。'+block("_.set('Lina.体力',80,79); //开场步行"),'alternate_greetings':[],
        'character_book':{'entries':[
            {'id':1,'name':'[InitVar] Lina JSON','comment':'[InitVar] Lina JSON','enabled':False,'constant':True,'keys':[],'content':json.dumps(raw,ensure_ascii=False)},
            {'id':2,'name':'[iNiTvAr] Lina YAML','comment':'[iNiTvAr] Lina YAML','enabled':True,'constant':True,'keys':['Lina'],'content':'Lina:\n  心情: 平静\n'},
            {'id':3,'name':'港口背景','comment':'港口背景','enabled':True,'constant':True,'keys':[],'content':'NORMAL_WORLD_STAYS：Lina 在灯塔工作。'},
        ]},
        'extensions':{'mizuki_smallpack_v06':{'tavern':{'worldMode':mode}}}
    }}

class MvuModel(SyntheticModel):
    def __init__(self):super().__init__();self.responses=[];self.fail=False
    async def route(self,route):
        if route.request.method=='OPTIONS':return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=json.loads(route.request.post_data)
        system=packet['messages'][0]['content']
        if not isinstance(system,str) or system.startswith('MIZUKI-') or 'external fictional state tracker' in system:return await super().route(route)
        self.packets.append(('chat',packet));text={'error':True} if self.fail else self.responses.pop(0) if self.responses else 'Lina 点点头。'
        if isinstance(text,dict) and text.get('error'):
            return await route.fulfill(status=503,headers=CORS,json={'error':{'message':'Synthetic MVU model failure'}})
        if packet.get('stream'):
            chunks=[{'choices':[{'index':0,'delta':{'content':text[i:i+37]}}]} for i in range(0,len(text),37)]
            chunks.extend([{'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]},{'choices':[],'usage':usage()}])
            return await route.fulfill(status=200,headers=CORS,content_type='text/event-stream',body=''.join('data: '+json.dumps(c,ensure_ascii=False)+'\n\n' for c in chunks)+'data: [DONE]\n\n')
        return await route.fulfill(status=200,headers=CORS,json={'choices':[{'message':{'content':text},'finish_reason':'stop'}],'usage':usage()})

async def shot(page,name,target=None):
    if target is not None:await expect(target).to_be_visible();await target.scroll_into_view_if_needed()
    await expect(page.locator('#toast')).to_be_hidden(timeout=7000)
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS/f'v026_mvu_{name}_Lina.png'),animations='disabled')

async def open_card(page,role_id,companion=False):
    await act(page,'go','character/'+role_id)
    if await page.locator('#wsPage .ws-tabs').get_by_role('button',name='酒馆兼容',exact=True).count():
        await page.locator('#wsPage .ws-tabs').get_by_role('button',name='酒馆兼容',exact=True).click()
    elif await page.locator('#wsPage .ws-role-header .ws-role-more').count():
        await page.locator('#wsPage .ws-role-header .ws-role-more summary').click()
        await page.locator('#wsPage .ws-role-header').get_by_role('button',name='酒馆兼容',exact=True).click()
    else:
        await page.get_by_role('button',name='基础人设' if companion else '角色卡',exact=True).click()
    panel=page.locator('.tavern-role')
    if not await panel.evaluate('(e)=>e.open'):await panel.locator('summary').first.click()
    return panel

async def variables(page,role_id):
    await act(page,'go','characters')
    menu=page.locator('.ws-role-card').filter(has_text='Lina MVU Synthetic').locator('.ws-role-more')
    if not await menu.evaluate('(e)=>e.open'):await menu.locator('summary').first.click()
    await menu.get_by_role('button',name='查看变量',exact=True).click()
    dialog=page.locator('dialog[open]').filter(has=page.get_by_role('heading',name='查看变量',exact=True))
    await expect(dialog).to_be_visible();return dialog

async def message_menu(page,message_id):
    row=page.locator('.bubble-row[data-message-id="'+message_id+'"]')
    await row.scroll_into_view_if_needed()
    tools=row.locator('.message-tools')
    if not await tools.evaluate('(e)=>e.open'):await tools.locator('summary').first.click()
    actions=page.locator('.message-actions:visible').last
    await expect(actions).to_be_visible();return row,actions

async def hp(page):return (await act(page,'mvuVars026'))['stat_data']['Lina']['体力'][0]

async def desktop(server,checks):
    model=MvuModel();page,errors=await init(server,model,extra_bridge=BRIDGE)
    await act(page,'settings',{'userName':'Alex','tavernGlobalVariables':{'MVU_GLOBAL_KEEP':77}})
    role_id=await act(page,'seedMvu026',card())
    await open_card(page,role_id)
    await expect(page.get_by_label('启用 MVU 变量',exact=True)).to_be_checked()
    assert any('已启用' in line for line in await act(page,'mvuImportReport026'))
    await shot(page,'desktop_role_switch',page.locator('.mvu-role-v026'))
    await act(page,'go','character/'+role_id);await start_role_chat(page)
    chat=await act(page,'chat');assert await hp(page)==79
    assert chat['tavernVariables']['stat_data']['Lina']['心情']=='平静'
    assert chat['tavernVariables']['stat_data']['Lina']['名字']=='Lina MVU Synthetic'
    assert chat['tavernVariables']['stat_data']['Lina']['伙伴']=='Alex'
    assert chat['tavernVariableInitial']['stat_data']['Lina']['体力'][0]==80
    assert chat['messages'][0]['mvuReportV026']['success']==1
    assert not any('[InitVar]' in r['title'] for r in chat.get('worldBookSnapshot',[]))
    checks.append('Disabled JSON and enabled YAML InitVar, read-only char/user initialization, greeting once and RP auto-enable')
    print('PASS '+checks[-1],flush=True)

    unknown_macro='{{get_message_variable_quoted::stat_data.Lina.体力}}'
    model.responses.append('Lina 收下一封信。'+block("_.set('Lina.体力',12,75); //故意旧值不同\n_.add('Lina.好感',2);\n_.insert('背包','信');\n_.remove('背包','钥匙');\n_.dance('Lina.体力',0);")+ '\n未知='+unknown_macro+'\n体力={{get_message_variable::stat_data.Lina.体力[0]}}')
    await send(page,'Lina，走到码头。')
    chat=await act(page,'chat');first=chat['messages'][-1];assert await hp(page)==75;assert first['mvuReportV026']['success']==4;assert first['mvuReportV026']['skipped']==1
    assert first['content'].endswith('体力=75');assert '<UpdateVariable>' in first['content'];assert unknown_macro in first['content']
    request=[packet for kind,packet in model.packets if kind=='chat'][-1]
    strings='\n'.join(m['content'] for m in request['messages'] if isinstance(m['content'],str))
    assert 'INIT_ONLY_DO_NOT_SEND' not in strings and '[InitVar]' not in strings and '[iNiTvAr]' not in strings
    assert 'NORMAL_WORLD_STAYS' in strings
    assert '〔MVU 变量 stat_data.Lina.体力[0]，见末尾“当前状态”〕' in request['messages'][0]['content']
    assert any('[当前状态 · 宏]' in m['content'] and '：79' in m['content'] and '：null' in m['content'] for m in request['messages'])
    _,actions=await message_menu(page,first['id']);await open_more(actions)
    await expect(actions.locator('.menu-more-v024 > .mvu-report-v026 + .danger:last-child')).to_have_text('删除这条及之后')
    await actions.get_by_role('button',name='变量更新：成功 4 条，跳过 1 条',exact=True).click()
    report=page.locator('dialog[open]').filter(has=page.get_by_role('heading',name='变量更新记录',exact=True))
    await expect(report).to_contain_text('old_value_mismatch');await expect(report).to_contain_text('unsupported_command');await expect(report).to_contain_text('第 6 行')
    await shot(page,'desktop_diagnostics',report);await report.evaluate('(e)=>e.close()')
    assert (await act(page,'mvuArchiveAgain026'))['stat_data']['Lina']['体力'][0]==75
    checks.append('Actual streamed reply commands once, retained update block, unknown/old-value diagnostics, InitVar excluded from prompt and dynamic D values')
    print('PASS '+checks[-1],flush=True)

    model.responses.append('Lina 继续走。<JSONPatch>[{"op":"replace","path":"/Lina/体力","value":65},{"op":"delta","path":"/Lina/好感","value":3}]</JSONPatch>')
    await send(page,'再走一段。');assert await hp(page)==65
    chat=await act(page,'chat');second=chat['messages'][-1];chat_id=chat['id']
    dialog=await variables(page,role_id)
    health=dialog.locator('[data-mvu-path="[\\"Lina\\",\\"体力\\",\\"0\\"]"]')
    await expect(health).to_have_value('65');await expect(dialog).to_contain_text('65 · 体力，0–100；行走时减少')
    await health.fill('42');await shot(page,'desktop_variable_tree',dialog)
    await dialog.get_by_role('button',name='保存变量',exact=True).click();await expect(dialog).not_to_be_visible();assert await hp(page)==42
    assert (await act(page,'chat'))['messages'][-1]['mvuManualV026']['stat_data']
    await act(page,'go','chat/'+chat_id)
    model.responses.append('Lina 到达灯塔。'+block("_.add('Lina.体力',-2);"))
    await send(page,'在灯塔休息。');assert await hp(page)==40
    packets=[packet for kind,packet in model.packets if kind=='chat']
    assert len(packets)==3
    stop=next(i for i,m in enumerate(packets[0]['messages']) if m['role']=='user' and m['content']=='Lina，走到码头。')+1
    stable=json.dumps(packets[0]['messages'][:stop],ensure_ascii=False)
    assert all(json.dumps(p['messages'][:stop],ensure_ascii=False)==stable for p in packets[1:])
    for packet,expected in zip(packets,[79,75,42]):assert any('[当前状态 · 宏]' in m['content'] and '：'+str(expected) in m['content'] for m in packet['messages'])
    await act(page,'go','character/'+role_id);await page.get_by_role('button',name='提示词组装',exact=True).click()
    assembly=page.locator('.tavern-assembly-row').filter(has_text='当前状态（宏）');await assembly.locator('summary').click();await expect(assembly).to_contain_text('：40');await shot(page,'desktop_assembly_D',assembly)
    checks.append('JSONPatch, real tree editor preserving tuple description, explicit manual ledger and three-turn stable prefix/current D assembly')
    print('PASS '+checks[-1],flush=True)

    await act(page,'go','chat/'+chat_id);await act(page,'remember');await page.reload();await ready(page);assert await hp(page)==40
    await act(page,'mvuPreview026');await act(page,'mvuPreview026');assert await hp(page)==40
    last=(await act(page,'chat'))['messages'][-1]
    row,actions=await message_menu(page,last['id']);await actions.get_by_role('button',name='编辑原文',exact=True).click()
    await row.get_by_label('编辑完整消息原文').fill('Lina 修改后的步行。'+block("_.add('Lina.体力',-5);"))
    await row.get_by_role('button',name='保存原文',exact=True).click();await page.wait_for_function("v016.chat().tavernVariables.stat_data.Lina['体力'][0]===37")
    # Saving re-renders the message list after the variable update lands; wait for the
    # edit to finish and the saved text to show before opening the next menu (stage 3.6a).
    await page.wait_for_function('()=>!v016.busy()');await expect(row.get_by_label('编辑完整消息原文')).to_have_count(0);await expect(row).to_contain_text('Lina 修改后的步行')
    last=(await act(page,'chat'))['messages'][-1]
    _,actions=await message_menu(page,last['id']);await open_more(actions);await actions.get_by_role('button',name='删除这条及之后',exact=True).click();await page.wait_for_function("v016.chat().tavernVariables.stat_data.Lina['体力'][0]===42")
    # Actual retained-history helper preserves the manually changed hp attached
    # to the second reply, while recalculating affinity after changing reply one.
    history=await act(page,'chat');at=next(i for i,m in enumerate(history['messages']) if m['id']==first['id'])
    changed=await act(page,'mvuHistoryReplay026',at,'Lina 调整历史。'+block("_.set('Lina.体力',70);\n_.set('Lina.好感',10);"))
    assert changed['tavernVariables']['stat_data']['Lina']['体力'][0]==42
    assert changed['tavernVariables']['stat_data']['Lina']['好感']==13
    assert next(m for m in changed['messages'] if m['id']==second['id'])['content']==second['content']
    index=next(i for i,m in enumerate(changed['messages']) if m['id']==second['id'])
    removed=await act(page,'mvuHistoryReplay026',index,'',True)
    assert removed['tavernVariables']['stat_data']['Lina']['体力'][0]==70
    assert removed['tavernVariables']['stat_data']['Lina']['好感']==10
    checks.append('Reload/preview idempotence; real edit/delete rollback; retained-history MVU replay and explicit manual-write attachment semantics')
    print('PASS '+checks[-1],flush=True)

    _,actions=await message_menu(page,first['id']);await actions.get_by_role('button',name='从这里分支',exact=True).click()
    await page.wait_for_function('(old)=>v016.chat().id!==old',arg=chat_id)
    await page.wait_for_function("document.querySelectorAll('#chatContent .bubble-row').length===v016.chat().messages.length && !v016.busy() && !document.getElementById('send').disabled")
    assert await hp(page)==70
    model.responses.append('分支里的 Lina。'+block("_.add('Lina.体力',-1);"));await send(page,'分支继续。');assert await hp(page)==69
    original=await act(page,'from',chat_id);assert original['tavernVariables']['stat_data']['Lina']['体力'][0]==70
    backup=await act(page,'backup');text=json.dumps(backup,ensure_ascii=False);assert 'mvuReportV026' in text and 'tavernVariableSnapshot' in text and 'MVU_GLOBAL_KEEP' in text
    assert not errors,errors
    checks.append('Actual branch inherits snapshot independently and optional MVU fields survive existing backup')
    print('PASS '+checks[-1],flush=True)
    await page.context.close()

async def phone_and_switches(server,checks):
    model=MvuModel();page,errors=await init(server,model,mobile=True,extra_bridge=BRIDGE)
    role_id=await act(page,'seedMvu026',card('tavern'))
    await act(page,'go','character/'+role_id);await start_role_chat(page)
    model.responses.append('Lina 轻声回应。'+block("_.add('Lina.体力',-1);"));await send(page,'你好，Lina。')
    strings=json.dumps([p for kind,p in model.packets if kind=='chat'],ensure_ascii=False);assert 'INIT_ONLY_DO_NOT_SEND' not in strings;assert 'NORMAL_WORLD_STAYS' in strings
    dialog=await variables(page,role_id);await shot(page,'phone390_variable_tree',dialog);await dialog.evaluate('(e)=>e.close()')
    await open_card(page,role_id);await page.get_by_label('启用 MVU 变量',exact=True).uncheck();await page.get_by_role('button',name='保存 MVU 设置',exact=True).click()
    await page.wait_for_function('v016.role().tavern.mvu===false')
    await act(page,'go','character/'+role_id);await start_role_chat(page);assert not (await act(page,'mvuVars026')).get('stat_data')
    model.responses.append('关闭后原样保留。'+block("_.set('Lina.体力',0);"));await send(page,'关闭测试。');assert not (await act(page,'mvuVars026')).get('stat_data')
    assert not (await act(page,'chat'))['messages'][-1].get('mvuReportV026')
    assert not errors,errors;await page.context.close()
    checks.append('390px real variable tree, Tavern world InitVar exclusion and actual MVU switch disables initialization/updates')
    print('PASS '+checks[-1],flush=True)

async def generation_lifecycle(server,checks):
    model=MvuModel();page,errors=await init(server,model,extra_bridge=BRIDGE)
    role_id=await act(page,'seedMvu026',card());await act(page,'go','character/'+role_id);await start_role_chat(page)
    model.responses.append('Lina 第一版。'+block("_.add('Lina.体力',-3);"));await send(page,'走一段。');assert await hp(page)==76
    model.responses.append('Lina 重写版。'+block("_.add('Lina.体力',-5);"))
    await page.locator('#reroll').click();await page.locator('#rerollApply').click()
    await page.wait_for_function("!v016.busy() && v016.chat().messages.at(-1).content.includes('重写版')")
    assert await hp(page)==74
    model.fail=True;await page.locator('#reroll').click();await page.locator('#rerollApply').click()
    await expect(page.locator('#rerollDialog[open] #rerollFailure')).to_be_visible();await page.wait_for_function('!v016.busy()')
    assert await hp(page)==74;assert '重写版' in (await act(page,'chat'))['messages'][-1]['content']
    model.fail=False
    await page.locator('#rerollDialog [data-close="rerollDialog"]').click()
    model.responses.append(' Lina 继续。'+block("_.add('Lina.体力',-2);"))
    await page.locator('#messageBox').fill('/continue');await page.locator('#send').click()
    await page.wait_for_function("!v016.busy() && v016.chat().tavernVariables.stat_data.Lina['体力'][0]===72")
    assert (await act(page,'chat'))['messages'][-1]['mvuReportV026']['success']==2
    model.responses.append('Lina 的更新被截断。<UpdateVariable>\n_.add("Lina.体力",-10);')
    await send(page,'继续走。');assert await hp(page)==72;assert (await act(page,'chat'))['messages'][-1]['mvuReportV026']['skipped']==1
    model.responses.append('\n</UpdateVariable>')
    await page.locator('#messageBox').fill('/continue');await page.locator('#send').click()
    await page.wait_for_function("!v016.busy() && v016.chat().tavernVariables.stat_data.Lina['体力'][0]===62")
    final=(await act(page,'chat'))['messages'][-1];assert final['mvuReportV026']['success']==1;assert final['mvuReportV026']['skipped']==0
    assert (await act(page,'mvuArchiveAgain026'))['stat_data']['Lina']['体力'][0]==62
    assert not errors,errors;await page.context.close()
    checks.append('Real reroll and failed-reroll restoration; continuation applies only suffix and completes a previously incomplete block once')
    print('PASS '+checks[-1],flush=True)

    page,errors=await init(server,MvuModel(),extra_bridge=BRIDGE)
    role_id=await act(page,'seedMvu026',card(),'companion');await open_card(page,role_id,companion=True)
    assert not await page.locator('.mvu-role-v026').count()
    await act(page,'go','character/'+role_id);await start_role_chat(page);assert not (await act(page,'mvuVars026')).get('stat_data')
    assert not errors,errors;await page.context.close()
    checks.append('Companion hides MVU control and does not initialize MVU even when the raw card has InitVar')
    print('PASS '+checks[-1],flush=True)

async def main():
    checks=[];browser_v016.APP=APP
    try:
        async with BrowserSession(listen=False) as server:
            await desktop(server,checks)
            await phone_and_switches(server,checks)
            await generation_lifecycle(server,checks)
    except Exception as error:
        finish_report('browser_v026_mvu',checks,str(error));raise
    finish_report('browser_v026_mvu',checks)

if __name__=='__main__':asyncio.run(main())
