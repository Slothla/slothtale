"""v0.29 B/C actual OpenRouter transport and settings in Chromium.
Only synthetic Lina data and local route-mocked model responses are used.
"""
import asyncio,json,hashlib
from playwright.async_api import expect
from browser_common import APP,REPORTS,BrowserSession,finish_report,send,start_role_chat,open_settings,close_dialogs
from browser_v016 import act,init
from browser_v025_cache import BRIDGE,CacheModel
from browser_mock import CORS,handle,usage

EXTRA=BRIDGE+r'''
Object.assign(v016,{routingModel029:async model=>{state.settings.profiles.openrouter.model=model;await persistSettings();}});
'''

class RouterModel(CacheModel):
    def __init__(self):
        super().__init__();self.headers=[];self.actual='DeepInfra';self.fail=False
    async def route(self,route):
        if route.request.method=='OPTIONS':return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=json.loads(route.request.post_data);self.requests.append(packet)
        self.headers.append({'metadata':route.request.headers.get('x-openrouter-metadata')})
        if self.fail:return await route.fulfill(status=404,headers=CORS,json={'error':{'message':'No allowed providers are available for this synthetic model.'}})
        meta={'openrouter_metadata':{'endpoints':{'available':[{'provider':'Unselected Synthetic','selected':False},{'provider':self.actual,'selected':True}]}}} if self.actual else {}
        text='Lina 完成合成服务商检查。'
        if packet.get('stream'):
            rows=[{'choices':[{'index':0,'delta':{'content':text}}]},
                  {'choices':[{'index':0,'delta':{},'finish_reason':'stop'}],'usage':usage()},
                  {'choices':[],**meta}]
            return await route.fulfill(status=200,headers=CORS,content_type='text/event-stream',body=''.join('data: '+json.dumps(row,ensure_ascii=False)+'\n\n' for row in rows)+'data: [DONE]\n\n')
        return await route.fulfill(status=200,headers=CORS,json={'choices':[{'index':0,'message':{'content':text},'finish_reason':'stop'}],'usage':usage(),**meta})

def card():
    return {'spec':'chara_card_v2','spec_version':'2.0','data':{
        'name':'Lina Routing Synthetic','description':'Lina is a fictional adult lighthouse keeper. 合成验收夹具。','personality':'Precise.',
        'scenario':'Synthetic test room.','first_mes':'Lina 准备好了合成日志。','mes_example':'','creator_notes':'合成数据，无私人角色卡内容。',
        'system_prompt':'','post_history_instructions':'','alternate_greetings':[],'tags':['synthetic','合成'],'extensions':{}}}

async def settings(page,mode,providers,metadata=True):
    await open_settings(page)
    advanced=page.locator('#advancedSettings')
    if not await advanced.evaluate('(e)=>e.open'):await advanced.locator(':scope > summary').click()
    await page.click('#advancedMenu [value=routing]')
    await page.locator('#routingMetadataV029').set_checked(metadata)
    await page.locator('#routingModeV029').select_option(mode)
    if mode!='none':await page.locator('#routingProvidersV029').fill(providers)
    await page.locator('#routingSettingsV029').get_by_role('button',name='保存服务商设置',exact=True).click()
    await expect(page.locator('#routingSavedV029')).to_contain_text('已保存')

async def main():
    checks=[]
    try:
        async with BrowserSession(listen=False) as server:
            model=RouterModel();page,errors=await init(server,model,extra_bridge=EXTRA)
            await page.route('**/openrouter.ai/api/v1/**',model.route)
            await act(page,'cacheSeed025',card())
            await open_settings(page)
            await page.locator('#provider').select_option('openrouter')
            await page.fill('#apiKey','synthetic-only-key-123456');await page.dispatch_event('#apiKey','change')
            await close_dialogs(page)
            await act(page,'routingModel029','openai/gpt-5.6-sol')
            await settings(page,'none','')
            explicit=page.get_by_label('GPT-5.6 / GPT-6 显式缓存稳定前缀',exact=True)
            longer=page.get_by_label('固定前缀申请 12 小时（Sol 需实测）',exact=True)
            await expect(explicit).not_to_be_checked()
            await expect(longer).to_be_hidden()
            await explicit.check();await longer.check()
            # The first save leaves the same status in place. Require a fresh acknowledgement.
            await page.locator('#routingSavedV029').evaluate("status => { status.textContent = '' }")
            await page.locator('#routingSettingsV029 button').click()
            await expect(page.locator('#routingSavedV029')).to_contain_text('已保存')
            await close_dialogs(page);await open_settings(page)
            await expect(longer).to_be_checked()
            await act(page,'routingModel029','deepseek/deepseek-v4.1-flash-1017')
            await close_dialogs(page)
            await settings(page,'only','deepinfra')
            await expect(explicit).to_be_hidden()
            checks.append('GPT stable-prefix controls default off, save both settings and hide on an unsupported model')
            await page.locator('#routingSettingsV029').scroll_into_view_if_needed()
            await page.screenshot(path=str(REPORTS/'v029_routing_settings_Lina.png'),animations='disabled')
            await close_dialogs(page)
            await start_role_chat(page)
            await send(page,'Lina 合成第一轮')
            assert model.requests[-1]['provider']=={'order':['deepinfra'],'allow_fallbacks':False}
            assert model.headers[-1]['metadata']=='enabled'
            assert 'openrouter_metadata' not in model.requests[-1]
            record=await act(page,'cacheEvidence025')
            assert record['stored']['messages'][-1]['usageRequests'][0]['upstreamProvider']=='DeepInfra'
            await expect(page.locator('.routing-provider-v029').last).to_contain_text('DeepInfra')
            checks.append('Actual settings save only-provider preference; Send uses metadata header and persists final SSE selected provider to IndexedDB and visible reply usage')

            await settings(page,'none','',False);await close_dialogs(page);model.actual=None
            await send(page,'Lina 合成第二轮')
            assert 'provider' not in model.requests[-1];assert model.headers[-1]['metadata'] is None
            record=await act(page,'cacheEvidence025')
            assert 'upstreamProvider' not in record['stored']['messages'][-1]['usageRequests'][0]
            await expect(page.locator('.routing-provider-v029').last).to_contain_text('未知')
            checks.append('Metadata off omits its header; no preference omits provider object; missing metadata shows unknown and never reuses prior provider')

            await act(page,'routingModel029','anthropic/claude-sonnet-4.6')
            anthropic=[]
            for turn in (3,4):
                await send(page,'Lina 合成缓存断点 '+str(turn))
                packet=model.requests[-1];anthropic.append(packet)
                indices=[i for i,m in enumerate(packet['messages']) if isinstance(m['content'],list) and any(p.get('cache_control') for p in m['content'] if isinstance(p,dict))]
                assert 2<=len(indices)<=4,indices
                last_user=max(i for i,m in enumerate(packet['messages']) if m['role']=='user')
                assert last_user-1 in indices
            assert anthropic[0]['messages'][0]==anthropic[1]['messages'][0]
            checks.append('Two actual Anthropic requests contain bounded block-level checkpoints; the fixed system content keeps its mark while history grows')
            await act(page,'routingModel029','deepseek/deepseek-v4.1-flash-1017')
            await settings(page,'only','unavailable-synthetic-provider')
            await close_dialogs(page);model.fail=True;before=len(model.requests)
            await page.fill('#messageBox','Lina 合成不可用测试');await page.click('#send')
            await page.locator('#errorDialog[open]').wait_for()
            assert '优先某家' in await page.locator('#errorDialog').text_content()
            assert len(model.requests)==before+1
            checks.append('Fixed-provider 404 stops after one request and the error dialog explains how to allow fallback')
            assert not errors,errors
            await page.context.close()
        (REPORTS/'v029-routing-evidence.json').write_text(json.dumps({'artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),'scope':'Actual Chromium UI and HTTP adapter; synthetic model responses.','requests':model.requests,'metadata_headers':model.headers},ensure_ascii=False,indent=2)+'\n')
        finish_report('browser_v029_routing',checks)
    except Exception as error:
        finish_report('browser_v029_routing',checks,repr(error));raise

if __name__=='__main__':asyncio.run(main())
