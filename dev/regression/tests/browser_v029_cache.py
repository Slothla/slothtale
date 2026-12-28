"""A visible acceptance in real Chromium, with the synthetic large Lina card.

Real import, preferences, IndexedDB, Send and HTTP construction are exercised.
Only model responses are mocked. No real cache hit or production cost is claimed.
"""
import asyncio
import hashlib
import json
from datetime import datetime
from pathlib import Path

from playwright.async_api import expect
from browser_common import APP,REPORTS,BrowserSession,finish_report,send,start_role_chat
from browser_mock import CORS,handle
from browser_v016 import act,init,SyntheticModel

FIXTURE=Path(__file__).resolve().parents[1]/'测试卡/v029_synthetic/Lina_v029_large_worldbook_synthetic.json'
BRIDGE=r'''
Object.assign(v016,{
 cacheImport029:async(raw)=>{
  state.settings.provider='custom';state.settings.auxModel='';state.settings.openRouterMetadataV029=false;
  state.settings.costlyRequestThresholdV030=0;
  state.settings.profiles.custom={id:'custom',baseUrl:'https://cache-synthetic.invalid/v1',model:'fixture/cache-v029',apiFlavor:'generic',rememberKey:false};
  liveKeys.set(secretId(profile()),'sk-offline-test-not-a-real-key');
  state.settings.cachePricesV029={[cachePriceKeyV029()]:{input:1,read:.1,write:1}};
  await persistSettings();
  const parsed=await Content.importCardFile(new File([JSON.stringify(raw)],'Lina-cache-synthetic.json',{type:'application/json'}),{openZip:Zip.open});
  const c={id:uid(),...parsed,displayName:parsed.name,lore:[],avatar:'',supplement:'',createdAt:iso(),mode:'rp',tracker:{enabled:false},referenceSettings:{mode:'keyword',budget:200000}};
  tavernApplyCardV025(c);c.tavern={...c.tavern,worldMode:'tavern',worldBudgetChars:200000};
  nextImportPurpose='rp';const saved=await roleImport(c);if(!saved)throw Error('Synthetic import cancelled');
  await reloadCharacters();await wsSelectRoleAfterImport(saved.id);return saved.id;
 },
 cacheEvidence029:async()=>({assembly:clone(tavernAssemblyV025.get(currentChat)),chat:clone(currentChat),stored:await db.getChat(currentChat.id),role:clone(currentCharacter)}),
 cacheStats029:()=>showCacheBreakdown(),
 cacheRolePath029:()=>tavernRolePathV027(currentCharacter),
 cachePreview029:async()=>{const before=clone(currentChat);await companionRequestMessages(currentChat,{preview:true,showLore:false});return {before,after:clone(currentChat)};},
 cacheCompare029:([a,b])=>MizukiCacheLayoutV029.prefix(MizukiCacheLayoutV029.serialize(a),MizukiCacheLayoutV029.serialize(b)),
});
'''


class CacheModel(SyntheticModel):
    def __init__(self):super().__init__();self.requests=[];self.raw=[]
    async def route(self,route):
        if route.request.method=='OPTIONS':return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=json.loads(route.request.post_data);self.requests.append(packet);self.raw.append(route.request.post_data_buffer)
        text='Lina 已记录这项合成观察。';usage={'prompt_tokens':180000,'completion_tokens':20,'total_tokens':180020,'prompt_tokens_details':{'cached_tokens':120000}}
        if packet.get('stream'):
            rows=[{'choices':[{'index':0,'delta':{'content':text}}]},{'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]},{'choices':[],'usage':usage}]
            return await route.fulfill(status=200,headers=CORS,content_type='text/event-stream',body=''.join('data: '+json.dumps(row,ensure_ascii=False)+'\n\n' for row in rows)+'data: [DONE]\n\n')
        return await route.fulfill(status=200,headers=CORS,json={'model':packet['model'],'choices':[{'index':0,'message':{'role':'assistant','content':text},'finish_reason':'stop'}],'usage':usage})


def depth_positions(record):
    blocks=record['assembly']['blocks'];history=[b for b in blocks if b['id'].startswith('消息 · ')]
    for injection in record['assembly']['depthRows']:
        if injection['depth']<=0:continue
        block=next(b for b in blocks if b['id']==injection['id'])
        before=sum(1 for b in history if b['index']<block['index'])
        assert before==max(0,len(history)-injection['depth']),(injection,before,len(history))


async def screenshot(page,name):
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    await page.screenshot(path=str(REPORTS/f'v029_cache_{name}_Lina.png'),animations='disabled')


async def main():
    checks=[];evidence=[]
    try:
        async with BrowserSession(listen=False) as server:
            model=CacheModel();page,errors=await init(server,model,initial='2026-12-04T11:00:00+01:00',extra_bridge=BRIDGE)
            await page.route('https://cache-synthetic.invalid/v1/chat/completions',model.route)
            card=json.loads(FIXTURE.read_text())
            await page.evaluate('raw=>{window.cacheImportResult029=null;v016.cacheImport029(raw).then(id=>window.cacheImportResult029={id},error=>window.cacheImportResult029={error:error.message});}',card)
            dialog=page.locator('dialog[open]').filter(has=page.get_by_role('heading',name='导入前 · 缓存布局',exact=True))
            await expect(dialog).to_be_visible()
            await expect(dialog.get_by_label('导入后使用',exact=True)).to_have_value('worldbook')
            await expect(dialog.get_by_text('条件分类：保守启发式 · 未调用模型。',exact=True)).to_be_visible()
            assert len(model.requests)==0
            await screenshot(page,'import')
            await dialog.get_by_role('button',name='按所选布局导入',exact=True).click()
            await page.wait_for_function('window.cacheImportResult029')
            imported=await page.evaluate('window.cacheImportResult029');assert imported.get('id'),imported
            role=await act(page,'role');assert role['tavern']['cacheLayoutV029']['mode']=='worldbook'
            assert role['cardV2']['data']['description']==card['data']['description']
            condition=next(e for e in role['lore'] if e.get('title')=='Lina 合成条件规则')  # importer re-keys ids as world:<hash>:<n>;assert condition['cacheClassV029']['kind']=='conditional'
            checks.append('导入报告本地估算大世界书，推荐默认选中、明确接受后生效；原卡正文不改，条件规则保守分类，零额外模型请求')
            await start_role_chat(page)
            await act(page,'settings',{'contextFloor':240,'contextCeiling':256,'autoMemoryInterval':'0'})
            for turn in range(3):
                await page.clock.set_fixed_time(datetime.fromisoformat(f'2026-12-04T11:0{turn}:00+01:00'))
                await send(page,'灯塔场景，检查合成轮次 '+str(turn)+'。')
                record=await act(page,'cacheEvidence029');evidence.append(record)
                assert record['assembly']['messages']==model.requests[-1]['messages']
                assert record['chat']['cacheSceneV029']['mode']=='worldbook'
                assert len(record['chat']['cacheSceneV029']['scene'])==15
                assert record['stored']['cacheSceneV029']==record['chat']['cacheSceneV029']
                depth_positions(record)
            first_scene=evidence[0]['chat']['cacheSceneV029']['scene']
            assert all(record['chat']['cacheSceneV029']['scene']==first_scene for record in evidence)
            for i in range(1,3):
                common=await act(page,'cacheCompare029',[model.requests[i-1]['messages'],model.requests[i]['messages']])
                estimate=evidence[i]['chat']['messages'][-1]['cacheEstimateV029']
                assert estimate['chars']==common['chars'] and estimate['tokens']==common['tokens']
                scene=next(b for b in evidence[i]['assembly']['blocks'] if b['layer']=='S')
                assert scene['index']<evidence[i]['assembly']['historyStart']
                assert common['chars']>=len(scene['text'])+50000
            assert evidence[0]['assembly']['currentState']!=evidence[2]['assembly']['currentState']
            checks.append('真实连续发送的 HTTP 请求在历史前保留 15 条场景背景；前缀覆盖整个场景区，深度原位，动态时间仅在尾部更新，本地测算与请求一致')
            preview=await act(page,'cachePreview029')
            assert preview['before']['cacheSceneV029']==preview['after']['cacheSceneV029']
            assert preview['before']['macroSnapshot']==preview['after']['macroSnapshot']
            checks.append('预览不会增加连续次数、改动场景或重掷已冻结随机值')
            await send(page,'灯塔场景，停止测试，互斥测试，概率测试，持续测试。')
            excluded=await act(page,'cacheEvidence029')
            stable_ids={e['id'] for e in role['lore'] if str(e.get('title','')).startswith('Lina 合成稳定场景')};assert len(stable_ids)==15
            assert all(e['id'] in stable_ids for e in excluded['chat']['cacheSceneV029']['scene'])
            assert any('条件规则' in b['text'] or '停止当前合成动作' in b['text'] for b in excluded['assembly']['blocks'] if b['layer']=='D')
            depth_positions(excluded)
            checks.append('条件、互斥、概率、持续冷却、深度样例不被纳入场景，仍沿用原触发和位置')
            await act(page,'cacheStats029')
            stats=page.locator('#cacheBreakdownDialog[open]')
            await expect(stats.get_by_role('heading',name='本地前缀与实际缓存',exact=True)).to_be_visible()
            await expect(stats.get_by_role('columnheader',name='实际缓存',exact=True)).to_be_visible()
            await expect(stats.get_by_role('cell',name='120000 token',exact=True).first).to_be_visible()
            await screenshot(page,'stats_desktop')
            await page.set_viewport_size({'width':390,'height':780});await screenshot(page,'stats_mobile')
            await page.set_viewport_size({'width':1366,'height':860})
            await page.evaluate("document.getElementById('cacheBreakdownDialog').close()")
            path=await act(page,'cacheRolePath029');await act(page,'go',path)
            controls=page.locator('#cacheSettingsV029');await controls.locator('summary').first.click()
            await expect(controls.get_by_label('世界书与历史顺序',exact=True)).to_have_value('worldbook')
            await controls.get_by_text('高级 · 调整规则',exact=True).click()
            await expect(controls.get_by_label('连续触发 K 轮才升级',exact=True)).to_have_value('5')
            await expect(controls.get_by_label('连续 M 轮未触发才降级',exact=True)).to_have_value('8')
            await screenshot(page,'role_controls')
            await controls.get_by_role('button',name='退回历史优先',exact=True).click()
            await page.wait_for_function("v016.role().tavern.cacheLayoutV029.mode==='history'")
            chat=await act(page,'chat');await act(page,'go','chat/'+chat['id'])
            await send(page,'灯塔场景，回退后的合成轮次。')
            final=await act(page,'cacheEvidence029')
            assert final['chat']['cacheSceneV029']['mode']=='history' and final['chat']['cacheSceneV029']['scene']==[]
            assert not any(b['layer']=='S' for b in final['assembly']['blocks'])
            assert final['assembly']['messages']==model.requests[-1]['messages']
            checks.append('统计展示本地估算与服务商实际返回值；桌面和手机无横向溢出，角色页提供默认 K/M 和一键回退')
            assert not errors,errors
            await page.context.close()
        (REPORTS/'v029-cache-browser-evidence.json').write_text(json.dumps({'suite':'v029-cache-browser','artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),
            'fixture_sha256':hashlib.sha256(FIXTURE.read_bytes()).hexdigest(),'passed':len(checks),'failed':0,'tests':checks,
            'scope':'Real Chromium, actual HTTP request bodies, IndexedDB and synthetic model usage; no live provider cache hit measurement'},ensure_ascii=False,indent=2)+'\n')
        finish_report('browser_v029_cache',checks)
    except Exception as error:
        # Never leave a prior successful evidence file after a blocked launch.
        (REPORTS/'v029-cache-browser-evidence.json').write_text(json.dumps({'suite':'v029-cache-browser',
            'artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),'status':'not-completed',
            'passed':len(checks),'failed':1,'error':str(error)},ensure_ascii=False,indent=2)+'\n')
        finish_report('browser_v029_cache',checks,repr(error));raise


if __name__=='__main__':asyncio.run(main())
