"""Default-profile Chromium with the real opaque front end and actual host UI."""
import asyncio
import json

from playwright.async_api import expect
from browser_common import REPORTS, finish_report, start_role_chat
from browser_v016 import act
from browser_v025_cache import CacheModel
from browser_v026_host import BRIDGE, card, permission_call, wait_frames
from browser_v026_plugins import BRIDGE as PLUGIN_BRIDGE, PluginHandler, import_card, wait_frame
from browser_v026_support import V026BrowserSession, init_v026

EXTRA = BRIDGE + PLUGIN_BRIDGE + r'''
let stalledFixtureV027;
addEventListener('message',event=>{
 if(stalledFixtureV027&&event.source===stalledFixtureV027&&event.data?.kind==='pong')
  event.stopImmediatePropagation();
},true);
Object.assign(v016,{
 trust027:id=>db.getCharacter(id).then(scriptTrustV027),
 roleScripts027:()=>MizukiPluginFormatV026.scripts(currentCharacter).map(row=>row.name),
 origins027:()=>MizukiPluginFormatV026.domains(currentCharacter),
 root027:()=>[...scriptFramesV026.values()].map(row=>row.sandbox?.getState()),
 stallFixture027:()=>{
  const record=[...scriptFramesV026.values()].find(row=>row.messageId);
  stalledFixtureV027=record.sandbox.iframe.contentWindow.frames[0];
 },
 prepareFixture027:async id=>{
  const c=await db.getCharacter(id);
  if(!await tavernInstallDefaultsV027())throw Error('Missing fixture plugin catalog');
  await scriptSaveTrustV027(c,true);await scriptSavePermissionV026(c,{run:true});
 }
});
'''


async def lina_cards(page):
    await page.evaluate("""()=>{const meta=document.createElement('meta');meta.name='mizuki-site';meta.content='1';document.head.append(meta);}""")
    for kind,element,wanted in (
        ('Status','#lina-deps','jQuery 3.7.1'),
        ('Frontend','#lina-choice-count','0'),
        ('MVU','#lina-stamina','80'),
    ):
        role,_=await import_card(page,f'Lina_Plugin_{kind}_CCv2.json')
        await act(page,'prepareFixture027',role['id'])
        await start_role_chat(page)
        frame=await wait_frame(page,f'[data-fixture="lina-{kind.lower()}"]')
        assert await frame.evaluate('self.origin')=='null'
        await expect(frame.locator(element)).to_contain_text(wanted)


async def main():
    checks=[]
    try:
        async with V026BrowserSession(enhanced=False,header=True,handler=PluginHandler) as server:
            page,errors=await init_v026(server,CacheModel(),extra_bridge=EXTRA)
            source=card()
            source['data']['description']+=' See https://docs.example.test/plain-page for background.'
            source['data']['extensions']['TavernHelper_scripts']=[{'name':'Lina 旧脚本库','content':'window.syntheticLibraryReady=true;'}]
            source['data']['first_mes']='''晚上好。
            
<section><h3>Lina 合成交互</h3><button id="sample-button">合成计数</button></section>
<script>
document.getElementById("sample-button").onclick=()=>document.getElementById("sample-button").textContent="计数成功";
window.openingScriptReady=true;
const manual=()=>fetch("https://cdn.example.test/script-resource");
</script>'''
            id_=await act(page,'cacheSeed025',source)
            assert await act(page,'roleScripts027')==['Lina 旧脚本库']
            assert await act(page,'origins027')==['https://cdn.example.test']
            await start_role_chat(page)
            await page.locator('#scriptBannerV026').get_by_role('button',name='允许',exact=True).click()
            await expect(page.get_by_text('你的浏览器暂时不能安全运行这段脚本',exact=False)).to_be_visible(timeout=15000)
            blocked=page.locator('.script-static-v026')
            await expect(blocked).to_contain_text('Lina 合成交互')
            await page.get_by_role('button',name='运行',exact=True).click()
            ask=page.locator('#mzChoice[open]')
            await expect(ask).to_contain_text('开启这张卡的信任模式')
            await ask.get_by_role('button',name='取消',exact=True).click()
            await expect(page.get_by_role('button',name='打开酒馆兼容')).to_be_visible()
            assert not any(row and row['state']=='running' for row in await act(page,'root027'))
            checks.append('普通 Chromium 默认为静态，旧脚本字段和实际资源来源可见')
            await page.get_by_role('button',name='打开酒馆兼容').click()
            dialog=page.get_by_role('dialog').filter(has_text='信任模式')
            origin=dialog.get_by_label('补充授权来源',exact=False)
            await origin.fill('http://127.0.0.1:23456')
            await dialog.get_by_role('button',name='保存脚本设置').click()
            error=page.locator('#errorDialog')
            await expect(error).to_contain_text('本机或私有网络地址')
            await page.evaluate('document.getElementById("errorDialog").close()')
            await origin.fill('')
            await dialog.get_by_label('信任模式',exact=True).check()
            await dialog.get_by_role('button',name='保存脚本设置').click()
            confirm=page.locator('#mzChoice[open]')
            await expect(confirm).to_contain_text('需要刷新')
            await page.screenshot(path=str(REPORTS/'v027_trust_confirmation_Lina.png'))
            await confirm.get_by_role('button',name='开启信任模式',exact=True).click()
            await expect(dialog).to_be_hidden()
            await page.wait_for_function('v016.root027().filter(r=>r?.state==="running").length===2',timeout=15000)
            frames=await wait_frames(page,2)
            assert len(frames)==1
            frame=frames[0]
            assert await frame.evaluate('self.origin')=='null'
            await frame.get_by_role('button',name='合成计数').click()
            await expect(frame.get_by_role('button',name='计数成功')).to_be_visible()
            assert await act(page,'trust027',id_)
            keys=(await act(page,'permissions026'))['p']
            assert keys['run'] and not any(keys[k] for k in ('generate','editHistory','injectPrompt','network'))
            checks.append('确认后只对这张卡开启，本机地址保存被拦，默认 Chromium 运行不透明 iframe')
            for call in ('Mizuki.generate()', "Mizuki.editMessage('fixture','test')",
                         "Mizuki.injectPrompt('fixture')",
                         "fetch('https://cdn.example.test/resource')"):
                result=await permission_call(page,frame,call+".catch(e=>e.code)",'不允许')
                assert result=='PERMISSION_DENIED',(call,result)
            await page.screenshot(path=str(REPORTS/'v027_trust_running_Lina.png'))
            forwarded=[]
            async def accept_request(route):
                cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'accept-language,x-requested-with',
                      'Access-Control-Allow-Methods':'GET, OPTIONS'}
                if route.request.method=='OPTIONS':
                    await route.fulfill(status=204,headers=cors)
                    return
                forwarded.append(await route.request.all_headers())
                await route.fulfill(headers=cors,json={'fixture':True})
            await page.route('https://cdn.example.test/script-resource',accept_request)
            await act(page,'controls026',{'network':True,'domains':['https://cdn.example.test']})
            result=await frame.evaluate("""async()=>await (await fetch('https://cdn.example.test/script-resource',{
                headers:{'Accept-Language':'zh','X-Requested-With':'XMLHttpRequest'}
            })).json()""")
            assert result=={'fixture':True} and len(forwarded)==1
            assert forwarded[0]['accept-language']=='zh' and forwarded[0]['x-requested-with']=='XMLHttpRequest'
            await act(page,'stallFixture027')
            status=page.locator('.script-message-v026').filter(has_text='脚本无响应')
            await expect(status).to_be_visible(timeout=9000)
            await status.get_by_role('button',name='停止',exact=True).click()
            await expect(page.locator('.script-message-v026 iframe')).to_have_count(0)
            checks.append('授权后转发两个兼容请求头；模拟心跳失联出现无响应提示并可停止')
            await act(page,'emergency026',True)
            await page.wait_for_function('!v016.root027().length')
            await expect(page.locator('iframe.mizuki-script-sandbox')).to_have_count(0)
            checks.append('生成、历史、注入和联网分别拒绝，全局开关立即停止')
            assert not errors,errors
            await page.context.close()
            page,errors=await init_v026(server,CacheModel(),extra_bridge=EXTRA)
            await lina_cards(page)
            assert not errors,errors
            await page.context.close()
            checks.append('三张既有 Lina 合成卡在默认 Chromium 中运行状态、交互和 MVU 面板')
        finish_report('browser_v027_trust',checks)
    except Exception as error:
        finish_report('browser_v027_trust',checks,repr(error))
        raise


if __name__=='__main__':
    asyncio.run(main())
