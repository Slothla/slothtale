"""v0.28 H1/H2/H5 real Chromium acceptance; only synthetic Lina/model HTTP.

Run with MIZUKI_HTML and MIZUKI_CHROME. This suite is intentionally a real
browser gate; a missing executable or blocked launch is a failure/pending gate,
never a substitute Node or fabricated screenshot.
"""
import asyncio
import json
from playwright.async_api import expect
from browser_common import APP, REPORTS, BrowserSession, finish_report, send, start_role_chat
import browser_v016
from browser_v016 import act, init, SyntheticModel
from browser_v026_mvu import BRIDGE as MVU_BRIDGE
from browser_mock import CORS, handle, usage

BRIDGE = MVU_BRIDGE + r'''
Object.assign(v016,{
 h028DisplayStats:()=>({...tavernDisplayStatsV028}),
 h028Repaint:()=>renderChat(),
 h028Read:()=>({variables:clone(currentChat.tavernVariables),message:clone(currentChat.messages.at(-1)),
  stored:db.getChat(currentChat.id)}),
 h028Replay:()=>{mvuReplayAfterHistoryV026(currentChat,0);return clone(currentChat.tavernVariables);}
});
'''

def card():
    return {'spec':'chara_card_v2','spec_version':'2.0','data':{
        'name':'Lina H028 Synthetic','description':'Lina is a 26-year-old fictional lighthouse keeper. Synthetic acceptance data.',
        'personality':'Calm and direct.','scenario':'A fictional harbour.','mes_example':'','system_prompt':'','post_history_instructions':'',
        'first_mes':'Lina waits at the lighthouse.','alternate_greetings':[],
        'character_book':{'entries':[
            {'id':1,'name':'[InitVar] synthetic Lina','content':'{"hp":[100,"体力"],"day":1}', 'enabled':False,'constant':True},
            {'id':2,'name':'[mvu_plot] primary','content':'LINA_PLOT_ONLY','enabled':True,'constant':True},
            {'id':3,'name':'[mvu_update] variables','content':'LINA_UPDATE_ONLY','enabled':True,'constant':True},
        ]},
        'extensions':{'regex_scripts':[
            {'id':'lina-status-h028','scriptName':'Lina 合成状态','findRegex':'/(?<!x)<StatusPlaceHolderImpl\\/>/g',
             'replaceString':'<section class="lina-status-synthetic"><h3>Lina 合成状态</h3><p>体力 {{get_message_variable::display_data.hp}}</p></section>',
             'placement':[2],'markdownOnly':True,'promptOnly':False,'maxDepth':0},
            {'id':'lina-battle-h028','scriptName':'Lina 合成顺序量词','findRegex':'/Lina +chooses +battle +(now)/',
             'replaceString':'<section><h3>Lina 合成战斗</h3><p>顺序量词已经过隔离执行。</p></section>',
             'placement':[2],'markdownOnly':True,'promptOnly':False},
        ]}
    }}

class H028Model(SyntheticModel):
    def __init__(self):
        super().__init__();self.requests=[];self.fail_aux=0
    async def route(self,route):
        if route.request.method=='OPTIONS':return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=json.loads(route.request.post_data);self.requests.append(packet)
        aux=packet['messages'][0]['content'].startswith('MIZUKI-MVU-UPDATE')
        if aux and self.fail_aux:
            self.fail_aux-=1
            return await route.fulfill(status=503,headers=CORS,json={'error':{'message':'Synthetic auxiliary failure'}})
        text='<UpdateVariable>_.set("hp",80); // 合成伤害\n_.set("day",2);</UpdateVariable>' if aux else 'Lina    chooses    battle    now'
        if packet.get('stream'):
            chunks=[{'choices':[{'index':0,'delta':{'content':text}}]}, {'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]}, {'choices':[],'usage':usage()}]
            return await route.fulfill(status=200,headers=CORS,content_type='text/event-stream',body=''.join('data: '+json.dumps(x,ensure_ascii=False)+'\n\n' for x in chunks)+'data: [DONE]\n\n')
        return await route.fulfill(status=200,headers=CORS,json={'choices':[{'message':{'content':text},'finish_reason':'stop'}],'usage':usage()})

async def run_case(server,checks,mobile=False):
    model=H028Model();page,errors=await init(server,model,mobile=mobile,extra_bridge=BRIDGE)
    role_id=await act(page,'seedMvu026',card())
    await act(page,'setRole',{'tavern':{'mvu':True,'mvuAuxUpdateV028':True,'mvuAuxHistoryV028':2,'worldMode':'tavern'}})
    await act(page,'go','character/'+role_id);await start_role_chat(page)
    await send(page,'Lina，合成测试，前往战斗。')
    await page.wait_for_function("v016.chat().messages.at(-1)?.tavernVariableSnapshot?.stat_data.hp[0]===80")
    assert len(model.requests)==2
    assert 'LINA_UPDATE_ONLY' not in json.dumps(model.requests[0],ensure_ascii=False)
    assert 'LINA_PLOT_ONLY' not in json.dumps(model.requests[1],ensure_ascii=False)
    await expect(page.get_by_text('Lina 合成战斗',exact=True)).to_be_visible()
    if mobile:
        toggle=page.get_by_text('角色状态 ▸',exact=False)
        if await toggle.count():await toggle.first.click()
    await expect(page.get_by_text('体力 100->80 (合成伤害)',exact=True)).to_be_visible()
    latest=(await act(page,'chat'))['messages'][-1]
    assert latest['content']=='Lina    chooses    battle    now'
    assert latest['tavernVariableSnapshot']['delta_data']['hp']=='100->80 (合成伤害)'
    assert latest['mvuAuxV028']['attempts']==1
    assert any(row.get('kind')=='mvu-update' for row in latest['usageRequests'])
    first=await act(page,'h028DisplayStats');await act(page,'h028Repaint');await page.wait_for_timeout(200)
    second=await act(page,'h028DisplayStats');assert second['runs']==first['runs']
    count=len(model.requests);assert (await act(page,'h028Replay'))['stat_data']['hp'][0]==80;assert len(model.requests)==count
    await page.screenshot(path=str(REPORTS/('v028_h_mvu_'+('phone' if mobile else 'desktop')+'_Lina.png')),animations='disabled')
    assert not errors,errors;await page.context.close()
    checks.append(('390px' if mobile else 'desktop')+': real Worker ordered display, exact MVU delta, auxiliary request split/usage, cache hit and deterministic replay')

async def main():
    checks=[];browser_v016.APP=APP
    try:
        async with BrowserSession(listen=False) as server:
            await run_case(server,checks)
            await run_case(server,checks,True)
    except Exception as error:
        finish_report('browser_v028_h_mvu',checks,repr(error));raise
    finish_report('browser_v028_h_mvu',checks)

if __name__=='__main__':asyncio.run(main())
