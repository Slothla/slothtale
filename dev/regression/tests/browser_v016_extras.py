"""Lina world book, immutable B snapshots, RP chapters and librarian acceptance."""
import asyncio
import json

from playwright.async_api import expect
from browser_common import open_more
from browser_common import BrowserSession, finish_report, send, at_least, finish_cache_import_v029
from browser_mock import CORS, handle, usage
from browser_v016 import SyntheticModel, act, init, shot, upload


class ExtrasModel(SyntheticModel):
    def __init__(self):
        super().__init__()
        self.mode='short'
        self.retrieval=[]

    async def route(self,route):
        if route.request.method=='OPTIONS':return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=json.loads(route.request.post_data)
        first=packet['messages'][0]['content']
        if first.startswith('MIZUKI-COMPANION-LIBRARIAN'):
            raw=packet['messages'][1]['content'];data=json.loads(raw);self.retrieval.append(data)
            assert raw.startswith('{"directory":') and list(data)==['directory','recent','latest'],list(data)  # stable catalog first, so it can be prompt-cached
            if self.mode=='timeout':await asyncio.sleep(1.5)
            result={'ids':['lore:harbor-log','lore:unknown','lore:harbor-log']}
        elif first.startswith('MIZUKI-COMPANION-CHAPTER'):
            result={'title':'灯塔日志','keys':['灯塔','潮水'],'summary':'Lina 和伙伴核对靠港记录，并确认灯油余量。'}
        else:
            return await super().route(route)
        reply={'choices':[{'message':{'content':json.dumps(result,ensure_ascii=False)},'finish_reason':'stop'}],'usage':usage()}
        try:
            await route.fulfill(status=200,headers=CORS,json=reply)
        except Exception:
            if self.mode!='timeout':raise

BOOK={'name':'灯塔世界书','entries':[
    {'id':1,'name':'灯塔地址','content':'Gullrock Lighthouse 的固定资料。','keys':['gullrock'],'enabled':True,'constant':True,'insertion_order':90,'position':'before_char'},
    {'id':2,'comment':'港口钥匙','keys':['钥匙','/波浪.*/i'],'content':'钥匙挂在灯室门口。','enabled':True,'constant':False,
     'insertion_order':42,'use_regex':True,'secondary_keys':['楼梯'],'extensions':{'probability':40,'group':'潮汐'}},
    {'id':3,'name':'停用词条','content':'这一条不发送。','keys':['钥匙'],'enabled':False,'insertion_order':13}
]}
WORLD={'entries':{'0':{'uid':0,'key':['潮水'],'keysecondary':['港口'],'comment':'潮水','content':'每日两次涨潮。','constant':False,
    'disable':False,'order':33,'position':4,'probability':60,'useProbability':True,'group':'潮汐','cooldown':3}}}


async def extra_checks(server,mobile=False):
    model=ExtrasModel()
    page,errors=await init(server,model,mobile)
    tavern_rules=at_least(await page.title(),'v0.25.0')
    device='mobile' if mobile else 'desktop'
    await act(page,'go','create')
    card={'spec':'chara_card_v2','spec_version':'2.0','data':{
        'name':'Lina 世界书测试','description':'Lina runs the lighthouse.','first_mes':'你好，我在灯塔。',
        'character_book':BOOK}}
    await page.locator('#characterFile').set_input_files(upload('lina-v2.json',card))
    await page.locator('#mzChoice[open]').get_by_role('button',name='故事 / 角色扮演').click()
    await finish_cache_import_v029(page)
    await expect(page.get_by_role('heading',name='Lina 世界书测试')).to_be_visible()
    role=await act(page,'role');path='character/'+role['id']
    assert role['cardV2']['data']['character_book']==BOOK
    assert len(role['lore'])==3 and role['lore'][0]['constant'] and not role['lore'][2]['enabled']
    assert role['lore'][1]['priority']==42 and role['lore'][1]['keys']==['钥匙','/波浪.*/i']
    await act(page,'go',path+'/transfer')
    async with page.expect_download() as downloading:
        await page.get_by_role('button',name='导出 Chub V2 JSON').click()
    copy=json.loads((await (await downloading.value).path()).read_text())
    assert copy['data']['character_book']==BOOK
    await page.locator('#mzDownloadPanel').get_by_role('button',name='关闭').click()
    await act(page,'go',path+'/supplement')
    await page.locator('.ws-role-body input[type=file]').set_input_files(upload('lina-world.json',WORLD))
    report=page.locator('#v016Details[open]')
    await expect(report).to_contain_text('1 条原始条目 · 新增 1 条')
    if tavern_rules:
        await expect(report).to_contain_text('条目字段均已对应。')
    else:
        for field in ['keysecondary','probability','group','cooldown','position']:
            await expect(report).to_contain_text(field)
    await shot(page,device,'worldbook')
    await report.get_by_role('button',name='关闭').click()
    role=await act(page,'role')
    assert role['worldBookImports'][-1]['original']==WORLD and role['lore'][-1]['priority']==33
    if tavern_rules:
        imported=role['lore'][-1]
        assert imported['tavernRaw']==WORLD['entries']['0']
        support=await page.evaluate('''entry=>{
            const engine=TavernWorldbookV025,n=engine.normalizeEntries([entry])[0];
            const messages=[{id:'synthetic-world-user',role:'user',content:'潮水 港口'}];
            let hit=null;
            for(let i=0;i<32&&!hit;i++){
                const r=engine.evaluate({entries:[entry],messages,turnId:'synthetic-probability-'+i});
                if(r.selected.length)hit=r;
            }
            const blocked=engine.evaluate({entries:[entry],messages:[{role:'user',content:'潮水'}]});
            const cooling=hit&&engine.evaluate({entries:[entry],messages:[
                {role:'assistant',content:'Lina synthetic reply'},
                {role:'user',content:'潮水 港口'}
            ],previousState:hit.state,turnId:'synthetic-next-turn'});
            return {normalized:n,unsupported:engine.describeUnsupported({entries:[entry]}),
                hit,blocked:blocked.selected.length,cooling:cooling?.selected.length};
        }''',imported)
        n=support['normalized']
        assert n['secondaryKeys']==['港口'] and n['selective']
        assert n['probability']==60 and n['useProbability'] and n['group']==['潮汐']
        assert n['cooldown']==3 and n['position']==4 and n['raw']==WORLD['entries']['0']
        assert support['unsupported']==[] and support['blocked']==0 and support['cooling']==0
        assert len(support['hit']['depthEntries'])==1
        assert any('概率命中 60%' in reason for reason in support['hit']['selected'][0]['reasons'])

    retrieval_settings={'referenceSettings':{'librarian':True,'budget':500,'timeout':1,'chapterEvery':5}}
    if tavern_rules:
        # Advanced imports now default to deterministic rules. The remainder
        # deliberately retains this legacy suite's librarian/timeout assertions.
        assert role['tavern']['worldMode']=='tavern'
        retrieval_settings['tavern']={**role['tavern'],'worldMode':'librarian'}
    await act(page,'setRole',retrieval_settings)
    await act(page,'go',path)
    await page.get_by_role('button',name='开始新对话').click()
    await page.wait_for_function('v016.chat()?.draft && !document.getElementById("send").disabled')
    await send(page,'Lina，我看看灯塔的钥匙。')
    assert not model.retrieval
    first=[r for k,r in model.packets if k=='chat'][-1]
    assert any('Persistent world book' in m['content'] for m in first['messages'])
    assert any('港口钥匙' in m['content'] for m in first['messages'])
    assert not any('这一条不发送' in m['content'] for m in first['messages'])
    response=page.locator('#chatContent .bubble-row').last
    await response.locator('.message-tools > summary').click()
    await open_more(response)
    await response.get_by_role('button',name='本轮调出的条目').click()
    await expect(report).to_contain_text('资料库 · 港口钥匙')
    await shot(page,device,'retrieval')
    await report.get_by_role('button',name='关闭').click()
    if not await response.get_by_role('button',name='设为语气样本').is_visible():
        await response.locator('.message-tools > summary').click()
    await response.get_by_role('button',name='设为语气样本').click()
    await report.get_by_role('button',name='确认语气样本').click()
    await expect(report).to_be_hidden()
    assert len((await act(page,'role'))['voiceSamples'])==1
    old=(await act(page,'chat'))['id']
    assert not (await act(page,'chat')).get('voiceSnapshot')

    role=await act(page,'role')
    long_entries=[{'id':f'congestion-{i}','title':f'额外合成资料 {i}','content':'港塔资料条目。'*30,'keys':['未触发关键词'],'enabled':True}
                  for i in range(5)]
    extra={'id':'harbor-log','title':'合成港务日志','keys':['码头核对'],'content':'Lina 会把补给单锁在抽屉里。','enabled':True}
    await act(page,'setRole',{'lore':role['lore']+long_entries+[extra]})
    model.mode='normal'
    await send(page,'Lina，拿出补给记录。')
    assert len(model.retrieval)==1
    assert any(row['id']=='lore:harbor-log' for row in model.retrieval[-1]['directory'])
    packet=[r for k,r in model.packets if k=='chat'][-1]
    assert any('合成港务日志' in m['content'] for m in packet['messages'])
    model.mode='timeout'
    await send(page,'Lina，我们去码头核对。')
    packet=[r for k,r in model.packets if k=='chat'][-1]
    assert any('合成港务日志' in m['content'] for m in packet['messages'])
    assert not any('额外合成资料' in m['content'] for m in packet['messages'])
    latest=(await act(page,'chat'))['messages'][-1]
    assert {row['id'] for row in latest['retrievedEntries']}=={'lore:harbor-log'}
    model.mode='normal'
    await send(page,'Lina，记下灯油。')
    await send(page,'Lina，合上日志。')
    await page.locator('#wsOptionsOpen').click()
    await open_more(page.locator('#wsChatOptions'))
    await page.locator('#rpChaptersOpen').click()
    await report.get_by_role('button',name='整理完整章节 / 重试').click()
    await expect(report).to_contain_text('灯塔日志')
    assert len((await act(page,'chat'))['chapters'])==1
    await report.get_by_role('button',name='关闭').click()
    await act(page,'go',path)
    await page.get_by_role('button',name='开始新对话').click()
    await page.wait_for_function('v016.chat()?.draft && !document.getElementById("send").disabled')
    assert (await act(page,'chat'))['voiceSnapshot'] and not (await act(page,'from',old)).get('voiceSnapshot')
    await send(page,'Lina，新一段。')
    packet=[r for k,r in model.packets if k=='chat'][-1]
    assert any('Voice examples' in m['content'] for m in packet['messages'])
    assert not errors,errors
    await page.context.close()


async def main():
    checks=[]
    try:
        async with BrowserSession(listen=False) as server:
            for mobile,label in [(False,'1366×860'),(True,'390×780')]:
                await extra_checks(server,mobile)
                checks.append(label+' 卡内和外部世界书原文、转换报告，L1 正常/超时/短目录，消息菜单语气样本及 B 层，RP 章节')
        finish_report('browser_v016_extras',checks)
    except BaseException as e:
        finish_report('browser_v016_extras',checks,repr(e));raise


if __name__=='__main__':asyncio.run(main())
