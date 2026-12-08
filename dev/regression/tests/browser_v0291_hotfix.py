"""Chromium fixtures for v0.29.1. All executable card content is synthetic."""
import asyncio
import json
from playwright.async_api import expect
from browser_common import finish_report, start_role_chat, send, REPORTS
from browser_v016 import act
from browser_v026_host import BRIDGE
from browser_v026_plugins import PluginHandler, PluginModel
from browser_v026_support import V026BrowserSession, init_v026, sandbox_frame
from browser_v028_shared import EXTRA, frame_with
from fixture_v028_shared import card

MVU='https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate/artifact/bundle.js'
ZOD='https://testingcf.jsdelivr.net/gh/StageDog/tavern_resource/dist/util/mvu_zod.js'
BLOCKED='https://cdn.example.test/lina-module.js'


def scripts():
    return [
        {'id':'native','code':f'import {json.dumps(MVU)};'},
        {'id':'zod','code':f'import {{registerMvuSchema}} from {json.dumps(ZOD)}; registerMvuSchema(()=>z.object({{hp:z.number().min(0).default(8)}}));'},
        {'id':'blocked','code':f'import {{missing}} from {json.dumps(BLOCKED)}; globalThis.blockedRan=true;'},
        {'id':'classic','code':"/* export default */ var linaClassic = 'import from a string'; globalThis.classicRan = true;"},
    ]


async def engine(page,options):
    return await page.evaluate('''async options=>{
      globalThis.ctrl?.destroy();
      const mirror={epoch:'lina',revision:0,viewEpoch:0,total:0,lastFloor:-1,activeFloor:null,activeMessageId:null,rows:[],snapshots:{},scopes:{chat:{stat_data:{}},global:{}}};
      const {fixtureModules={},...config}=options;
      globalThis.moduleRequests=[];
      globalThis.ctrl=MizukiSandboxV026.create({container:document.getElementById('box'),trustFallback:true,permissions:{run:true},mirror,...config,dispatch:(method,args)=>{
        if(method!=='networkRequest'||!Object.hasOwn(fixtureModules,args[0].url))throw Error('Missing fixture module');
        moduleRequests.push(args[0].url);
        return {url:args[0].url,status:200,bodyBase64:btoa(fixtureModules[args[0].url]),headers:{'content-type':'text/javascript'}};
      }});
      return await ctrl.ready;
    }''',options)


async def modules(checks):
    async with V026BrowserSession(enhanced=False,port=0) as server:
        page=await server.browser.new_page()
        await page.goto(server.origin+'/engine.html')
        tooltip='<p id="lina-output">waiting</p><script>export {}; document.querySelector("#lina-output").textContent=String(Mvu.getMvuData().stat_data.hp);</script>'
        state=await engine(page,{'shared':True,'scripts':scripts(),'html':tooltip})
        assert state['state']=='running',state
        frame=await sandbox_frame(page)
        assert await frame.evaluate('self.origin')=='null'
        await expect(frame.locator('#lina-output')).to_have_text('8')
        assert await frame.evaluate('classicRan && linaClassic.includes("import") && !globalThis.blockedRan')
        logs=await page.evaluate('ctrl.getLogs()')
        assert any('IMPORT_BLOCKED' in row['message'] and 'cdn.example.test/lina-module.js' in row['message'] for row in logs),logs
        assert any('Mizuki 内置兼容实现（非官方） · MVU' in row['message'] for row in logs),logs
        assert not any('MagVarUpdate' in row['path'] for row in server.server.hits)
        clean=await page.evaluate("ctrl.mutableEvent('mag_variable_initialized',[{stat_data:{other:'Lina'}},0])")
        assert clean['args'][0]['stat_data']=={'hp':8,'other':'Lina'}
        invalid=await page.evaluate("ctrl.mutableEvent('mag_variable_update_ended',[{stat_data:{hp:-1}},{stat_data:{hp:8}}])")
        assert invalid['schemaIssues'][0]['path']=='hp',invalid
        checks.append('无版本 MVU、内置兼容格式、顶层 export、经典对照和拦截域均使用真实 opaque iframe')
        source='https://cdn.example.test/lina.js'
        nested='https://cdn.example.test/nested/lina.js'
        external={'fixtureModules':{source:'export {value} from "./nested/lina.js";',nested:'export const value=42;'},
            'permissions':{'run':True,'network':True,'domains':['https://cdn.example.test']},
            'scripts':[{'id':'nested','code':f'import {{value}} from {json.dumps(source)}; globalThis.linaNested=value;'}],
            'html':'<p id="lina-online">合成测试</p>'}
        assert (await engine(page,external))['state']=='running'
        frame=await sandbox_frame(page)
        assert await frame.evaluate('globalThis.linaNested')==42
        assert await page.evaluate('moduleRequests')==[source,nested]
        checks.append('已授权的静态模块及其相对依赖经现有网络 RPC 加载')
        await page.close()


async def timeout(checks):
    async with V026BrowserSession(enhanced=False,port=0) as server:
        page=await server.browser.new_page()
        await page.goto(server.origin+'/engine.html')
        names=['Lina 合成等待一','Lina 合成等待二']
        waiting=[{'id':str(i),'name':name,'code':'export {}; await new Promise(()=>{});'} for i,name in enumerate(names)]
        result=await asyncio.wait_for(engine(page,{'shared':True,'scripts':waiting,'html':'<p>合成重试</p>'}),20)
        assert result['state']=='paused',result
        assert result['initFailure']['code']=='INIT_TIMEOUT',result
        assert result['initFailure']['stage']=='角色脚本' and result['initFailure']['script']==names[1],result
        assert (await engine(page,{'shared':True,'scripts':scripts()[:1],'html':'<p>合成重试</p>'}))['state']=='running'
        checks.append('完整初始化超过 15 秒时进入暂停并保留当前脚本诊断，重新启动后正常运行')
        await page.close()


async def permissions_background(checks):
    async with V026BrowserSession(enhanced=False,handler=PluginHandler) as server:
        fixture=card(); fixture['data']['name']='Lina 授权测试（合成）'
        fixture['data']['first_mes']='<div id="lina-auth-view">合成开场</div><script>window.linaAuthReady=true;</script>'
        page,errors=await init_v026(server,PluginModel(),extra_bridge=EXTRA+r'''
Object.assign(v016,{
 delayedMirror0291:()=>{
  const r=[...scriptFramesV026.values()].find(x=>x.shared),original=r.sandbox.updateMirror;
  r.sandbox.updateMirror=(...args)=>{window.mirrorHeld0291=true;return new Promise(resolve=>{window.resumeMirror0291=()=>resolve(original.apply(r.sandbox,args));});};
  return true;
 },
 plainPersist0291:async()=>{const chat=v016.chat();await persistChat(chat);return true;}
});''')
        rid=await act(page,'cacheSeed025',fixture)
        consent=asyncio.create_task(act(page,'prepareShared028',rid))
        await page.locator('#mzChoice[open]').get_by_role('button',name='开启互通',exact=True).click()
        assert await consent
        await act(page,'controls026',{'run':True,'editHistory':True,'generate':False})
        await start_role_chat(page)
        frame=await frame_with(page,'#lina-auth-view')
        await page.wait_for_function("v016.shared028()[0]?.state.state==='running'")
        for choice,expected in [('不允许','PERMISSION_DENIED'),('这次允许',[1])]:
            operation=asyncio.create_task(frame.evaluate("Mizuki.createChatMessages([{role:'user',message:'Lina 合成授权写入'}],{}).catch(e=>e.code)"))
            dialog=page.locator('#scriptPermissionDialogV026[open]')
            await expect(dialog).to_be_visible()
            assert await page.evaluate('v016.idle026()')
            await dialog.get_by_role('button',name=choice,exact=True).click()
            assert await operation==expected
        assert (await act(page,'stored026'))['messages'][-1]['content']=='Lina 合成授权写入'
        assert await page.evaluate('v016.idle026()')
        checks.append('批准与拒绝真实点击均完成，授权期间不持有写入锁')
        await act(page,'delayedMirror0291')
        assert await asyncio.wait_for(act(page,'plainPersist0291'),timeout=3)
        await page.wait_for_function('window.mirrorHeld0291===true')
        assert await asyncio.wait_for(act(page,'plainPersist0291'),timeout=3)
        await page.evaluate('resumeMirror0291()')
        checks.append('模拟沙箱迟迟未确认时，两次真实 IndexedDB 保存都完成')
        assert not errors,errors
        await page.context.close()


async def main():
    checks=[]
    try:
        await modules(checks);await permissions_background(checks);await timeout(checks)
        finish_report('browser_v0291_hotfix',checks)
    except Exception as error:
        finish_report('browser_v0291_hotfix',checks,repr(error));raise

if __name__=='__main__':asyncio.run(main())
