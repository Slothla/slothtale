"""v0.21 feedback/archive UI acceptance: real DOM and IndexedDB, Lina-only mocks."""
from pathlib import Path as _VersionPath
import sys as _version_sys
_version_sys.path.insert(0,str(_VersionPath(__file__).resolve().parents[2]))
from test_version import at_least,version_of,history_count,CURRENT_VERSION
import asyncio
import json
from browser_common import APP
V023=at_least(APP.read_text(),'v0.23.0')
SHELVE='珍藏' if V023 else '钉住'

from playwright.async_api import expect
from browser_common import BrowserSession, REPORTS, finish_report, send
from browser_mock import CORS, handle, usage
from browser_v016 import SyntheticModel, act, create_companion, init

EXTRA = r"""
Object.assign(window.v016,{
 busy:()=>operationBusy||loading,
 feedbackSeed:async(kind,n,total=n)=>{
  const c=currentChat;c.messages=[];
  for(let i=0;i<total;i++){
   c.messages.push({id:uid(),role:'user',content:'Lina，合成消息 '+i,createdAt:iso()});
   c.messages.push({id:uid(),role:'assistant',content:'Lina 的第 '+i+' 句：别忙着道歉，先把茶喝了。',createdAt:iso()});
  }
  await persistChat(c);renderAll();
  const rows=c.messages.filter(row=>row.role==='assistant');
  for(const row of rows.slice(0,n))await saveCompanionFeedback(c,row,kind,{reason:'不像 Lina 平常说话。'});
  return rows.map(row=>row.id);
 },
 feedbackBlocks:()=>companionFeedbackBlocks(currentChat),
 kind:async kind=>{currentChat.companion.kind=kind;await persistChat(currentChat);await companionFeedbackChatKindChanged(currentChat.id,kind,currentChat.characterId);renderAll();},
 asRP:()=>{delete currentChat.companion;currentCharacter.mode='rp';renderAll();},
 archiveFixture:async()=>{
  await changeCompanionArchive(currentCharacter.id,a=>{
   for(let i=1;i<=22;i++){
    const date='2026-11-'+String(i).padStart(2,'0');a.days[date]={date,at:iso(),summary:'Lina 与伙伴讨论灯塔的约定，第 '+i+' 天。',quotes:[{text:'PRIVATE-ORIGINAL-MUST-NOT-BE-SENT',id:'fixture',chatId:currentChat.id}],tags:['灯塔'],points:{灯塔:'约好一起喝茶。'},refs:[],history:[],...(i===22?{emotion:5,emotionNote:'彼此坦白后和好',...(typeof eventEmotion==='function'?{point_emotion:{灯塔:5}}:{})}:{})};
   }
   a.topics={'tag:灯塔':{name:'灯塔',points:[{date:'2026-11-22',text:'约好一起喝茶。'}]}};
   a.open=[{id:'life-fixture',text:'明天带伙伴去看牙',kind:'life',since:'2026-12-01',lastSeen:'2026-12-01',shown:0,status:'open',source:'day:2026-11-22'},{id:'work-fixture',text:'周五前整理灯塔的季度报表',kind:'work',since:'2026-12-01',lastSeen:'2026-12-01',shown:0,status:'open',source:'day:2026-11-22'}];
   a.corrections={rules:['不要每句话都郑重其事'],raw:[{id:'raw-fixture',quote:'我对此深表感谢',reason:'Lina 更自然直接。',at:iso(),chatId:currentChat.id,messageId:currentChat.messages.at(-1).id}],history:[]};
  });return currentCharacter.id;
 }
});
"""


class FeedbackModel(SyntheticModel):
    def __init__(self):
        super().__init__()
        self.feedback=[]
        self.emotion=[]
        self.hold_emotion_second=False
        self.emotion_waiting=asyncio.Event()
        self.emotion_release=asyncio.Event()

    async def route(self,route):
        if route.request.method=='OPTIONS':
            return await handle(route)
        # 换模型时的检查会取模型列表；离线假接口不提供列表，按“无法确认”处理。
        if route.request.method=='GET' and route.request.url.split('?')[0].rstrip('/').endswith('/models'):
         await route.fulfill(status=404,headers={'access-control-allow-origin':'*'},content_type='application/json',body='{"error":{"message":"offline mock has no model list"}}');return
        packet=json.loads(route.request.post_data)
        system=packet['messages'][0]['content']
        kind=system.split('\n')[0].removeprefix('MIZUKI-COMPANION-') if isinstance(system,str) else ''
        if kind in ('CORRECTIONS','VOICE-FEEDBACK','EMOTION'):
            data=json.loads(packet['messages'][1]['content'])
            if kind=='EMOTION':
                self.emotion.append(data)
                assert set(data)=={'days'}
                assert all(set(row)==({'date','summary','points'} if V023 else {'date','summary'}) for row in data['days'])
                assert 'PRIVATE-ORIGINAL' not in json.dumps(data)
                if self.hold_emotion_second and len(self.emotion)==2:
                    self.emotion_waiting.set()
                    await self.emotion_release.wait()
                result=({row['date']:{tag:4 for tag in row['points']} for row in data['days']} if V023 else {'days':[{'date':row['date'],'score':4,'note':'互相坦白心情'} for row in data['days']]})
            else:
                self.feedback.append((kind,data))
                result={'rules':['短句为主，少用郑重的客套话'] if kind=='CORRECTIONS' else ['说话直接，爱用短句']}
            try:
                return await route.fulfill(status=200,headers=CORS,json={'choices':[{'message':{'content':json.dumps(result,ensure_ascii=False)},'finish_reason':'stop'}],'usage':usage()})
            except Exception:
                if kind!='EMOTION':
                    raise
                return
        return await super().route(route)


async def start(server,mobile=True):
    model=FeedbackModel()
    page,errors=await init(server,model,mobile,initial='2026-12-02T16:20:00+01:00',extra_bridge=EXTRA)
    _,role_id=await create_companion(page,None)
    await page.get_by_role('button',name='开始新对话',exact=True).click()
    await page.wait_for_function('v016.chat()?.draft && !document.getElementById("send").disabled')
    await send(page,'Lina，先说一句合成测试用的问候。')
    return page,model,errors,role_id


def last_reply(page):
    return page.locator('#chatContent .bubble-row:not(.user)').last


async def open_menu(page):
    row=last_reply(page)
    if not await row.locator('.message-tools').evaluate('(el)=>el.open'):
        await row.locator('.message-tools > summary').click()
    return row


async def screenshot(page,name,target=None):
    if target is not None:
        await expect(target).to_be_visible()
        await target.evaluate('(element)=>element.scrollIntoView({block:"start",behavior:"instant"})')
    await page.evaluate("document.getElementById('toast').hidden=true")
    assert await page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    assert await page.locator('.message-actions button:visible').evaluate_all('(rows)=>rows.every(el=>{const r=el.getBoundingClientRect();return r.width>=55 && r.height<95})')
    await page.screenshot(path=str(REPORTS/(name+'.png')),animations='disabled')


async def feedback_mobile(server):
    page,model,errors,role_id=await start(server)
    await act(page,'feedbackSeed','corrections',6,7)
    row=last_reply(page)
    await row.locator('.content').evaluate("""el=>{const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let t;while((t=walker.nextNode())&&!t.textContent.includes('别忙着道歉')){}const start=t.textContent.indexOf('别忙着道歉');const range=document.createRange();range.setStart(t,start);range.setEnd(t,start+5);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);} """)
    row=await open_menu(page)
    await row.get_by_role('button',name='👎 Ta不会这么说',exact=True).click()
    dialog=page.locator('dialog[data-feedback-edit="corrections"][open]')
    await expect(dialog.get_by_label('修正原句',exact=True)).to_have_value('别忙着道歉')
    await dialog.get_by_label('为什么 / Ta 会怎么说',exact=True).fill('Lina 会更直白一点。')
    await expect(dialog.get_by_role('checkbox')).to_be_checked()
    await dialog.get_by_role('checkbox').uncheck()
    await screenshot(page,'v021_mobile_feedback_Lina')
    await dialog.get_by_role('button',name='记下',exact=True).click()
    prompt=page.locator('#mzChoice[open]')
    await expect(prompt).to_contain_text('1 条较早的修正')
    await prompt.get_by_role('button',name='现在提炼',exact=True).click()
    review=page.locator('dialog[data-feedback-review="corrections"][open]')
    await expect(review).to_be_visible()
    assert len((await act(page,'archive',role_id))['corrections']['raw'])==7
    assert len(model.feedback)==1 and len(model.feedback[0][1]['older'])==1
    assert '第 0 句' in model.feedback[0][1]['older'][0]['quote']
    await screenshot(page,'v021_mobile_feedback_review_Lina')
    await review.get_by_role('button',name='确认保存',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    archive=await act(page,'archive',role_id)
    assert len(archive['corrections']['raw'])==6 and len(archive['corrections']['history'])==1
    assert archive['corrections']['history'][0]['chatId']==(await act(page,'chat'))['id']
    row=await open_menu(page)
    await expect(row.get_by_role('button',name='撤销修正',exact=True)).to_be_visible()
    await row.get_by_role('button',name='👍 就是这个味儿',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    row=last_reply(page)
    await expect(row.get_by_role('button',name='撤销点赞',exact=True)).to_be_visible()
    await expect(row.get_by_role('button',name='撤销修正',exact=True)).to_have_count(0)
    await row.get_by_role('button',name='撤销点赞',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    await expect(last_reply(page).locator('.companion-feedback-marker')).to_have_count(0)
    await act(page,'feedbackSeed','voice',8,9)
    row=await open_menu(page)
    await row.get_by_role('button',name='👍 就是这个味儿',exact=True).click()
    await page.locator('#mzChoice[open]').get_by_role('button',name='现在提炼',exact=True).click()
    review=page.locator('dialog[data-feedback-review="voice"][open]')
    await expect(review).to_be_visible()
    await review.get_by_role('button',name='确认保存',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    archive=await act(page,'archive',role_id)
    assert len(archive['voice']['raw'])==8 and len(archive['voice']['history'])==1
    voice=(await act(page,'feedbackBlocks'))[0]['content']
    assert voice.count('Lina 的第')==4 and '第 4 句' not in voice and '第 8 句' in voice
    await act(page,'kind','work')
    assert not any(block['content'].startswith('【他说话的样子】') for block in await act(page,'feedbackBlocks'))
    await act(page,'kind','companion')
    assert (await act(page,'feedbackBlocks'))[0]['content'].startswith('【他说话的样子】')
    row=await open_menu(page)
    await screenshot(page,'v021_mobile_feedback_menu_Lina',row.locator('.message-actions'))
    await act(page,'asRP')
    row=await open_menu(page)
    await expect(row.get_by_role('button',name='👎 Ta不会这么说',exact=True)).to_have_count(0)
    await expect(row.get_by_role('button',name='👍 就是这个味儿',exact=True)).to_have_count(0)
    assert not errors,errors
    await page.context.close()


async def archive_mobile(server):
    page,model,errors,role_id=await start(server)
    await act(page,'archiveFixture')
    await act(page,'go','character/'+role_id+'/memory')
    open_items=page.locator('[data-archive-section="open"]')
    await expect(open_items).to_be_visible()
    await screenshot(page,'v021_mobile_open_items_Lina',open_items)
    life=page.locator('[data-open-id="life-fixture"]')
    await life.get_by_role('button',name=f'{SHELVE} open:life-fixture',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    assert 'open:life-fixture' in (await act(page,'archive',role_id))['pins']
    await life.get_by_role('button',name='改成工作',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    await life.get_by_role('button',name='改成生活',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    await life.get_by_role('button',name='已解决',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    await expect(page.locator('[data-open-id="life-fixture"]')).to_have_count(0)
    await page.locator('#companionWorkOpening').check()
    await page.wait_for_function('!v016.busy()')
    assert (await act(page,'archive',role_id))['settings']['workOpening'] is True
    await page.get_by_role('button',name=f'{SHELVE} topic:灯塔',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    await page.get_by_role('button',name=f'{SHELVE} day:2026-11-22',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    await expect(page.locator('#companion-date-2026-11-22 .companion-emotion-score')).to_have_text('●●●●●')
    corrections=page.locator('[data-archive-section="corrections"]')
    await screenshot(page,'v021_mobile_corrections_Lina',corrections)
    await corrections.get_by_label('修正规则',exact=True).fill('自然地说话，不用客套话')
    await corrections.get_by_role('button',name='保存修正规则',exact=True).click()
    await page.wait_for_function('!v016.busy()')
    assert (await act(page,'archive',role_id))['corrections']['rules']==['自然地说话，不用客套话']
    await page.locator('#companionEmotionEnabled').check()
    await page.wait_for_function('!v016.busy()')
    await page.locator('#companionEmotionEnabled').uncheck()
    await page.wait_for_function('!v016.busy()')
    assert (await act(page,'archive',role_id))['days']['2026-11-22']['emotion']==5
    model.hold_emotion_second=True
    await page.get_by_role('button',name='补算情绪强度' if V023 else '补算情绪分数',exact=True).click()
    prompt=page.locator('#mzChoice[open]')
    await expect(prompt).to_contain_text('21 天')
    await expect(prompt).to_contain_text('2 批')
    confirmation_text=await prompt.text_content()
    assert any(text in confirmation_text for text in ['参考费用',('按所选模型的单价计费' if V023 else '无法估算，按 token 计费')])
    await screenshot(page,'v021_mobile_emotion_cost_Lina')
    await prompt.get_by_role('button',name='开始补算',exact=True).click()
    await asyncio.wait_for(model.emotion_waiting.wait(),20)
    progress=page.locator('dialog[data-emotion-backfill="true"][open]')
    await progress.get_by_role('button',name='停止补算',exact=True).click()
    model.emotion_release.set()
    await expect(progress.get_by_role('button',name='重试未完成的批次',exact=True)).to_be_visible()
    archive=await act(page,'archive',role_id)
    assert sum('emotion' in row for row in archive['days'].values())==21
    await progress.get_by_role('button',name='重试未完成的批次',exact=True).click()
    await expect(progress.get_by_role('status')).to_have_text('情绪分数已补算完成。')
    assert len(model.emotion)==3 and [len(item['days']) for item in model.emotion]==[20,1,1]
    assert sum('emotion' in row for row in (await act(page,'archive',role_id))['days'].values())==22
    await progress.get_by_role('button',name='关闭',exact=True).last.click()
    assert not errors,errors
    await page.context.close()


async def default_regeneration(server):
    page,model,errors,role_id=await start(server,False)
    previous=(await act(page,'chat'))['messages'][-1]['id']
    row=await open_menu(page)
    await row.get_by_role('button',name='👎 Ta不会这么说',exact=True).click()
    dialog=page.locator('dialog[data-feedback-edit="corrections"][open]')
    await expect(dialog.get_by_role('checkbox')).to_be_checked()
    await dialog.get_by_label('为什么 / Ta 会怎么说',exact=True).fill('Lina 不会这么绕弯子。')
    await dialog.get_by_role('button',name='记下',exact=True).click()
    await page.wait_for_function('id=>v016.chat().messages.at(-1).id!==id && v016.chat().messages.at(-1).role==="assistant" && !v016.busy()',arg=previous)
    packet=next(packet for kind,packet in reversed(model.packets) if kind=='chat')
    assert any('【语气修正】' in row['content'] for row in packet['messages'])
    assert (await act(page,'archive',role_id))['corrections']['raw'][0]['messageId']==previous
    await screenshot(page,'v021_desktop_feedback_regenerated_Lina')
    assert not errors,errors
    await page.context.close()


async def main():
    checks=[]
    error=None
    try:
        async with BrowserSession(listen=False) as server:
            for label,check in [
                ('390px：选择原句、七条修正提炼差异确认、九条点赞、互斥撤销与 RP 菜单',lambda:feedback_mobile(server)),
                ('390px：生活工作事项、钉住、规则编辑、情绪费用确认/停止/保留/重试',lambda:archive_mobile(server)),
                ('默认勾选记录后重写，实际新请求带上修正且保留旧回复来源',lambda:default_regeneration(server)),
            ]:
                print(label,flush=True)
                await check()
                checks.append(label)
    except Exception as exc:
        error=repr(exc)
        raise
    finally:
        finish_report('browser_feedback_v021',checks,error)


if __name__=='__main__':
    asyncio.run(main())
