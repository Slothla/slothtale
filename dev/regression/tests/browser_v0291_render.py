"""Measure primary chat DOM/frames and actual async display work with Lina only."""
import asyncio
import hashlib
import json
from playwright.async_api import expect
from browser_common import APP, REPORTS, finish_report, send, start_role_chat
from browser_v016 import act
from browser_v026_plugins import PluginHandler, PluginModel
from browser_v026_support import V026BrowserSession, init_v026
from browser_v028_shared import EXTRA, frame_with
from fixture_v028_shared import card

INSTRUMENT=EXTRA+r'''
const linaRenderBefore=tavernRenderDisplayV028;
let linaRenderSamples=[];
tavernRenderDisplayV028=function(el,m,raw,parts,result){
 if(result)linaRenderSamples.push({id:m.id,prior:el.childElementCount});
 return linaRenderBefore.apply(this,arguments);
};
Object.assign(v016,{
 renderRuns0291:()=>tavernDisplayStatsV028.runs,
 renderProbe0291:()=>({raw:{...tavernDisplayStatsV028},redraws:linaRenderSamples.splice(0)}),
 renderTrust0291:async id=>{
  const c=await db.getCharacter(id);
  await scriptSaveTrustV027(c,true);await scriptSavePermissionV026(c,{run:true});
 }
});
'''
INLINE='<section><p id="lina-iframe-render">合成消息面板</p></section><script>window.linaMessageMounted=true;</script>'
STATUS='<section><p id="lina-render-status">Lina 合成状态</p></section>'


def fixture():
    result=card(); data=result['data']
    data['name']='Lina 绘制测量（合成）'
    data['first_mes']='Lina 合成开场\n<StatusPlaceHolderImpl/>\n'+INLINE
    data['extensions']['tavern_helper']['scripts']=[
        {'id':'lina-panel','name':'Lina 合成角色面板','enabled':True,'type':'script',
         'content':'''(async()=>{await Mizuki.setPanelHtml('<p id="lina-role-render">Lina 合成角色面板</p>');})();'''},
    ]
    data['extensions']['regex_scripts']=[
        {'id':'lina-render-status','scriptName':'Lina 深度 0','findRegex':'/(?=<StatusPlaceHolderImpl\\s*\\/>)<StatusPlaceHolderImpl\\s*\\/>/g',
         'replaceString':STATUS,'placement':[2],'markdownOnly':True,'maxDepth':0},
    ]
    return result


async def main():
    checks=[]
    try:
        async with V026BrowserSession(enhanced=False,handler=PluginHandler) as server:
            model=PluginModel(); page,errors=await init_v026(server,model,extra_bridge=INSTRUMENT)
            rid=await act(page,'cacheSeed025',fixture())
            await act(page,'renderTrust0291',rid)
            await start_role_chat(page)
            await frame_with(page,'#lina-iframe-render')
            await frame_with(page,'#lina-role-render')
            await expect(page.locator('#lina-render-status')).to_be_visible()
            attached=[]; detached=[]
            page.on('frameattached',lambda frame:attached.append(frame))
            page.on('framedetached',lambda frame:detached.append(frame))
            rounds=[]
            for i in range(2):
                previous=await act(page,'renderProbe0291')
                await page.evaluate('''() => {
                  const existing=[...document.querySelectorAll('#chatContent .bubble-row[data-message-id]')];
                  window.linaMessageNodes=existing.map(node=>[node.dataset.messageId,node]);
                }''')
                a,d=len(attached),len(detached)
                model.reply=f'Lina 合成回复 {i+1}\n<StatusPlaceHolderImpl/>\n'+INLINE.replace('lina-iframe-render',f'lina-iframe-reply-{i}')
                await send(page,f'Lina 合成输入 {i+1}')
                await page.wait_for_function(f'v016.idle026() && v016.chat().messages.length==={3+2*i}')
                await frame_with(page,f'#lina-iframe-reply-{i}')
                await page.wait_for_function('v016.renderRuns0291()>'+str(previous['raw']['runs']))
                await asyncio.sleep(.2)
                current=await act(page,'renderProbe0291')
                nodes=await page.evaluate('''() => window.linaMessageNodes.map(([id,node])=>({
                    id,active:node.isConnected,old:node.className,
                    replaced:!!document.querySelector('#chatContent .bubble-row[data-message-id="'+CSS.escape(id)+'"]')&&
                      !node.isConnected,
                }))''')
                rounds.append({'turn':i+1,'existing_nodes':len(nodes),'replaced':sum(row['replaced'] for row in nodes),
                    'frames_attached':len(attached)-a,'frames_detached':len(detached)-d,
                    'worker_display_runs':current['raw']['runs']-previous['raw']['runs'],
                    'worker_second_draws':len(current['redraws'])})
            assert not errors,errors
            assert all(row['existing_nodes'] and row['worker_display_runs'] and row['worker_second_draws'] for row in rounds),rounds
            (REPORTS/'v0291-render-measurement.json').write_text(json.dumps({
                'artifact_sha256':hashlib.sha256(APP.read_bytes()).hexdigest(),
                'scope':'Chromium, Lina: depth-0 display rule with lookahead, message iframes, separate role panel, non-shared sandbox',
                'rounds':rounds,
            },ensure_ascii=False,indent=2)+'\n')
            checks.append('真实 Chromium 记录两轮节点替换、iframe 创建和销毁、Worker 显示重绘')
        finish_report('browser_v0291_render',checks)
    except Exception as error:
        finish_report('browser_v0291_render',checks,repr(error));raise


if __name__=='__main__':asyncio.run(main())
