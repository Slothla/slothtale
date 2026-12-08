"""v0.29 E: actual shipped Send, native browser Workers, request body and IDB.

Only synthetic Lina text is used. Responses are local HTTP mocks; this does not
measure a model or provider. Browser launch failures are reported by the runner
as blocked, never as passed.
"""
import asyncio, json, hashlib
from browser_common import APP, REPORTS, BrowserSession, finish_report, send, start_role_chat
from browser_v016 import act, init
from browser_v025_cache import BRIDGE, CacheModel

EXTRA=BRIDGE+r'''
Object.assign(v016,{
 regexEvidence029:async()=>({chat:clone(currentChat),stored:await db.getChat(currentChat.id),assembly:clone(tavernAssemblyV025.get(currentChat))}),
});
'''

def card():
    rules=[
        {'id':'lina-update-cleanup','scriptName':'Lina 合成旧变量清理','findRegex':r'/<UpdateVariable>[\s\S]*?<\/UpdateVariable>/g','replaceString':'','placement':[2],'promptOnly':True},
        {'id':'lina-worker-chain-first','scriptName':'Lina 合成前后查找','findRegex':r'/(?<!x)<OldBlock>[\s\S]*?<\/OldBlock>/g','replaceString':'CHAIN_MARK','placement':[2],'promptOnly':True},
        {'id':'lina-worker-chain-second','scriptName':'Lina 合成后继替换','findRegex':r'/CHAIN_MARK END/g','replaceString':'CLEAN_END','placement':[2],'promptOnly':True},
    ]
    return {'spec':'chara_card_v2','spec_version':'2.0','data':{
        'name':'Lina Prompt Regex Synthetic','description':'Lina is a fictional adult lighthouse keeper. 合成验收夹具。',
        'personality':'Precise.','scenario':'Synthetic test room.','first_mes':'Lina SYNTHETIC_KEEP <UpdateVariable>'+'x'*64000+'</UpdateVariable><OldBlock>old</OldBlock> END',
        'mes_example':'','creator_notes':'合成数据，无私人角色卡内容。','system_prompt':'','post_history_instructions':'','alternate_greetings':[],
        'tags':['synthetic','合成'],'extensions':{'regex_scripts':rules}}}

async def main():
    checks=[]
    try:
        async with BrowserSession(listen=False) as server:
            model=CacheModel();page,errors=await init(server,model,extra_bridge=EXTRA)
            await page.evaluate('''()=>{const Native=window.Worker;window.regexWorkerStarts029=0;window.Worker=class extends Native{constructor(...args){super(...args);window.regexWorkerStarts029++;}};}''')
            role_id=await act(page,'cacheSeed025',card())
            await start_role_chat(page)
            await act(page,'settings',{'contextFloor':16,'contextCeiling':26,'autoMemoryInterval':'0'})
            for turn in (1,2):
                await send(page,'Lina 合成继续 '+str(turn))
            record=await act(page,'regexEvidence029')
            for packet in model.requests:
                greeting=next(m for m in packet['messages'] if m['role']=='assistant' and 'SYNTHETIC_KEEP' in str(m['content']))
                assert greeting['content']=='Lina SYNTHETIC_KEEP CLEAN_END',greeting
                assert '<UpdateVariable>' not in json.dumps(packet['messages'])
                assert '<OldBlock>' not in json.dumps(packet['messages'])
            assert len(model.requests)==2
            assert await page.evaluate('regexWorkerStarts029')>=3,'The complex chain must use real isolated Workers'
            checks.append('Two real UI sends clean 64k tagged history and a dependent three-rule chain before API request serialization; native browser Workers run')
            assert '<UpdateVariable>' in record['stored']['messages'][0]['content']
            assert '<OldBlock>old</OldBlock>' in record['stored']['messages'][0]['content']
            assert not [d for d in record['chat'].get('tavernDiagnostics',[]) if d.get('mode')=='prompt' and d.get('code') in ('unsafe_pattern','work_limit','timeout','worker_unavailable')]
            checks.append('Original imported message remains in actual IndexedDB; successful prompt transforms have no skipped/timeout diagnostic')

            # A browser Worker must time out without locking the main UI thread.
            timeout=await page.evaluate(r'''async()=>{let responsive=false;setTimeout(()=>responsive=true,5);const result=await TavernRegexV025.applyPrompt('a'.repeat(40000)+'!',{mode:'prompt',placement:2,timeout:10,characterScripts:[{id:'synthetic-timeout',findRegex:'/^(a+)+$/',replaceString:'never',placement:[2],promptOnly:true}]});return {responsive,textLength:result.text.length,codes:result.diagnostics.map(d=>d.code)};}''')
            assert timeout=={'responsive':True,'textLength':40001,'codes':['timeout']},timeout
            checks.append('Catastrophic synthetic RegExp is terminated in a native Worker; the main browser timer remains responsive')

            await act(page,'go','character/'+role_id)
            await page.get_by_role('button',name='提示词组装',exact=True).click()
            await page.locator('.tavern-assembly-row').first.wait_for()
            row=page.locator('.tavern-assembly-row').filter(has_text='SYNTHETIC_KEEP').first
            await row.locator('summary').click()
            assert 'CLEAN_END' in await row.text_content()
            assert '<OldBlock>' not in await row.text_content()
            await row.scroll_into_view_if_needed()
            await page.screenshot(path=str(REPORTS/'v029_prompt_regex_assembly_Lina.png'),animations='disabled')
            checks.append('Actual role-page assembly preview awaits the same cleanup and displays the cleaned message')
            assert not errors,errors
            await page.context.close()
        (REPORTS/'v029-prompt-regex-evidence.json').write_text(json.dumps({
            'artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),'scope':'Real Chromium, actual native Worker and IDB; synthetic responses.',
            'requests':model.requests,'timeout':timeout,'greeting_original_chars':len(record['stored']['messages'][0]['content']),
        },ensure_ascii=False,indent=2)+'\n')
        finish_report('browser_v029_prompt_regex',checks)
    except Exception as error:
        finish_report('browser_v029_prompt_regex',checks,repr(error));raise

if __name__=='__main__':asyncio.run(main())
