"""O5（开源准备）：拒答后含蓄重试的询问框和设置页三档单选。

真实 Chromium（headless）、真实 DOM 和 IndexedDB；模型回复全部由离线 route 合成，只用 Lina 合成卡和假 key。
覆盖：设置页三档单选和文案；询问框三个按钮；停止、关闭对话框、切换聊天都按“不用”结束且不留挂起的生成；
“以后都自动”写回真正的设置；“关闭”档直接给出错误提示。手机宽度 390px。
"""

import asyncio

import json

import os

from pathlib import Path

from playwright.async_api import expect

from browser_common import APP, BrowserSession, close_dialogs, finish_report, import_lina, send

from browser_mock import CORS, handle, usage

from browser_v016 import act, init

SUITE = 'browser_v030_o5_refusal_ask'

SHOTS = Path(os.environ.get('MIZUKI_O5_SCREEN_DIR', Path(__file__).resolve().parents[3] / 'dev/regression/reports/screens'))

REFUSAL = "I'm sorry, but I can't help with that request."

MILDER = 'Lina 换了一种含蓄的说法，把灯芯拨亮了一些。'

SOFTEN = '[Milder continuation]'

QUESTION = '模型这次好像拒绝了（回复很短，而且像是在说明自己的限制）。要不要换成更含蓄的写法再试一次？'

OFF_ERROR = '模型没有给出可用正文，这次没有重试。可以在设置里打开“拒答后含蓄重试”。'
# P9-B13：“可以在设置里打开……”只在设置是“关闭”时出现。设置是“每次询问”、用户选了“不用”（或关掉询问框、切走）时是这一句。
DECLINED_ERROR = '模型没有给出可用正文，这次没有重试。'
SETTINGS_HINT = '可以在设置里打开“拒答后含蓄重试”'

BRIDGE = r'''
Object.assign(v016,{
 o5Other:async()=>{const other={...clone(currentChat),id:uid(),title:'Lina 合成对话 2'};await db.putChat(other);return other.id},
 // 生成进行中时界面上的切换入口都被挡住；这里直接换掉当前对话，模拟同步等程序路径造成的切换。
 o5Switch:async id=>{currentChat=await db.getChat(id);state.activeId=id},
 o5Messages:()=>db.getChat(currentChat.id).then(chat=>chat.messages.map(m=>({role:m.role,content:m.content,partial:!!m.partial}))),
 o5Id:()=>currentChat?.id||''
});
'''

STORED = """async()=>{
 const request=indexedDB.open('mizuki_smallpack_v06');
 const db=await new Promise((resolve,reject)=>{request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error)});
 try{
  const read=db.transaction('meta').objectStore('meta').get('settings');
  const row=await new Promise((resolve,reject)=>{read.onsuccess=()=>resolve(read.result);read.onerror=()=>reject(read.error)});
  return {retry:row?.value?.refusalRetry,calibration:row?.value?.contentCalibration};
 }finally{db.close()}
}"""

class RefusalModel:
    """Chat replies come from a queue of synthetic texts; every other request uses the shared offline mock."""
    def __init__(self):
        self.chat = []
        self.queue = []

    async def route(self, route):
        if route.request.method == 'OPTIONS':
            return await handle(route)
        packet = json.loads(route.request.post_data)
        system = packet['messages'][0]['content']
        auxiliary = not isinstance(system, str) or system.startswith('MIZUKI-') or 'external fictional state tracker' in system or 'archivist' in system or 'Compress this factual summary' in system
        if auxiliary:
            return await handle(route)
        self.chat.append(packet)
        if not self.queue:
            return await handle(route)
        text = self.queue.pop(0)
        if packet.get('stream'):
            rows = [{'choices': [{'index': 0, 'delta': {'content': text}}]}, {'choices': [{'index': 0, 'delta': {}, 'finish_reason': 'stop'}]}, {'choices': [], 'usage': usage()}]
            body = ''.join('data: ' + json.dumps(row, ensure_ascii=False) + '\n\n' for row in rows) + 'data: [DONE]\n\n'
            return await route.fulfill(status=200, headers=CORS, content_type='text/event-stream', body=body)
        data = {'choices': [{'index': 0, 'message': {'role': 'assistant', 'content': text}, 'finish_reason': 'stop'}], 'usage': usage()}
        return await route.fulfill(status=200, headers=CORS, content_type='application/json', body=json.dumps(data, ensure_ascii=False))

def has_soften(packet):
    return any(isinstance(m.get('content'), str) and SOFTEN in m['content'] for m in packet['messages'])

async def stored(page, expected=None):
    """Read the saved settings; with `expected`, poll (bounded) until the saved retry mode matches."""
    for _ in range(100):
        value = await page.evaluate(STORED)
        if expected is None or value['retry'] == expected:
            return value
        await page.wait_for_timeout(100)
    raise AssertionError(('stored refusalRetry', expected, value))

async def idle(page):
    await page.wait_for_function("!v016.busy()&&!document.getElementById('streamRow')&&!document.getElementById('send').hidden&&document.getElementById('stop').hidden", timeout=15000)

async def open_chat(page, chat_id):
    await act(page, 'go', 'chat/' + chat_id)
    await page.wait_for_function("id=>location.hash==='#/chat/'+id&&v016.chat()?.id===id&&!document.getElementById('send').disabled&&!v016.busy()", arg=chat_id, timeout=15000)

async def choose_mode(page, mode):
    """Pick one of the three radios on the real settings page, then return to the chat."""
    chat_id = await act(page, 'o5Id')
    await act(page, 'go', 'settings')
    radio = page.locator('#refusalRetry' + mode.capitalize())
    await radio.scroll_into_view_if_needed()
    await radio.check()
    await stored(page, mode)
    checked = await page.evaluate("[...document.querySelectorAll('input[name=refusalRetry]')].filter(i=>i.checked).map(i=>i.value)")
    assert checked == [mode], checked
    await open_chat(page, chat_id)

async def refuse(page, model, text, *following):
    """Send a message whose first reply is a synthetic refusal; return the number of chat requests before it."""
    before = len(model.chat)
    model.queue = [REFUSAL, *following]
    await page.fill('#messageBox', text)
    await page.click('#send')
    return before

async def question(page, model, before):
    dialog = page.locator('#mzChoice[open]')
    await dialog.wait_for(state='visible', timeout=15000)
    await expect(dialog.locator('#mzChoiceTitle')).to_have_text('模型这次好像拒绝了')
    assert (await dialog.locator('#mzChoiceText').text_content()).startswith(QUESTION)
    labels = await dialog.locator('#mzChoiceActions button').all_text_contents()
    assert labels == ['不用', '以后都自动', '这次重试'], labels
    assert len(model.chat) == before + 1, 'nothing may be sent while the question is open'
    assert await act(page, 'busy'), 'the generation is still pending while the question is open'
    return dialog

async def declined(page, model, before, *, error=True):
    """After any “不用” outcome: dialog gone, idle, no second request, nothing saved from the refusal."""
    await page.locator('#mzChoice[open]').wait_for(state='hidden', timeout=15000)
    await idle(page)
    if error:
        box = page.locator('#errorDialog[open]')
        await box.wait_for(state='visible', timeout=15000)
        shown = await box.locator('#errorContent').text_content()
        assert DECLINED_ERROR in shown and SETTINGS_HINT not in shown, shown
        await close_dialogs(page)
    await page.wait_for_timeout(600)
    assert len(model.chat) == before + 1, ('a second request was sent', len(model.chat) - before)
    assert not model.queue or model.queue == [MILDER]
    assert not await act(page, 'busy')
    messages = await act(page, 'o5Messages')
    assert messages[-1]['role'] == 'user', messages[-1]

async def main():
    checks = []
    try:
        async with BrowserSession(listen=False) as server:
            model = RefusalModel()
            page, errors = await init(server, model, mobile=True, extra_bridge=BRIDGE)
            await import_lina(page)
            SHOTS.mkdir(parents=True, exist_ok=True)
            # A first ordinary round saves the chat, so leaving for the settings page does not discard a draft.
            await send(page, '先打个招呼')
            assert len(model.chat) == 1 and not has_soften(model.chat[0])
            chat_id = await act(page, 'o5Id')

            # Settings page: wording, three radios, and saving through the real controls.
            await act(page, 'go', 'settings')
            await page.select_option('#advancedGroup', 'context')
            field = page.locator('#refusalRetryField')
            await field.scroll_into_view_if_needed()
            await expect(field).to_be_visible()
            await expect(field.locator('#refusalRetryLabel')).to_have_text('拒答后含蓄重试')
            assert await field.locator('label.check').all_text_contents() == ['每次询问（默认）', '自动重试', '关闭']
            for name in ('Ask', 'Auto', 'Off'):
                await expect(page.locator('#refusalRetry' + name)).to_be_visible()
            assert '默认关闭' in await page.locator('label.check:has(#contentCalibration)').text_content()
            assert '没有内容限制的模型不需要开' in await page.locator('label.check:has(#contentCalibration)').text_content()
            assert await page.evaluate("document.getElementById('contentCalibration').compareDocumentPosition(document.getElementById('refusalRetryField'))&Node.DOCUMENT_POSITION_FOLLOWING")
            # The shared test setup stored the old-user values through these same controls.
            assert await page.locator('#refusalRetryAuto').is_checked() and await page.locator('#contentCalibration').is_checked()
            assert await stored(page) == {'retry': 'auto', 'calibration': True}
            assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            await page.screenshot(path=str(SHOTS / 'O5_settings_390_Lina.png'), animations='disabled')
            await open_chat(page, chat_id)
            for mode in ('off', 'ask'):
                await choose_mode(page, mode)
            checks.append('设置页：尺度开关文案改为默认关闭；三档单选可见、互斥，经真实控件保存到 IndexedDB')

            # 这次重试
            before = await refuse(page, model, '看看灯塔外的海况', MILDER)
            dialog = await question(page, model, before)
            assert await page.evaluate('document.documentElement.scrollWidth<=innerWidth')
            await page.screenshot(path=str(SHOTS / 'O5_ask_390_Lina.png'), animations='disabled')
            await dialog.get_by_role('button', name='这次重试', exact=True).click()
            await idle(page)
            assert len(model.chat) == before + 2 and not has_soften(model.chat[before]) and has_soften(model.chat[before + 1])
            assert (await act(page, 'o5Messages'))[-1] == {'role': 'assistant', 'content': MILDER, 'partial': False}
            assert (await stored(page))['retry'] == 'ask'
            assert not await page.locator('#errorDialog[open]').count()
            checks.append('询问 → 这次重试：只多发一次带含蓄续写提示的请求，回复保存，设置仍是每次询问')

            # 不用
            before = await refuse(page, model, '再看看远处的船', MILDER)
            dialog = await question(page, model, before)
            await dialog.get_by_role('button', name='不用', exact=True).click()
            await declined(page, model, before)
            assert (await stored(page))['retry'] == 'ask'
            checks.append('询问 → 不用：不重试，给出“这次没有重试”的错误（设置开着，不再提示去设置里打开），生成状态恢复空闲')

            # 关闭对话框（Esc）
            before = await refuse(page, model, '听听汽笛的方向', MILDER)
            await question(page, model, before)
            await page.keyboard.press('Escape')
            await declined(page, model, before)
            assert (await stored(page))['retry'] == 'ask'
            checks.append('询问 → 关掉对话框：按“不用”处理，没有第二次请求，没有挂起的生成')

            # 停止
            before = await refuse(page, model, '检查一下雾灯', MILDER)
            await question(page, model, before)
            await page.evaluate("document.getElementById('stop').click()")
            await page.locator('#mzChoice[open]').wait_for(state='hidden', timeout=15000)
            await idle(page)
            await expect(page.locator('#toast')).to_have_text('已停止，这次没有得到回复。')
            await page.wait_for_timeout(600)
            assert not await page.locator('#errorDialog[open]').count(), 'stop must not open the error dialog'
            assert len(model.chat) == before + 1 and not await act(page, 'busy')
            # O6 返工 1：询问期间按停止，按“没有得到回复”处理，拒答文字不存成中断片段。
            assert (await act(page, 'o5Messages'))[-1] == {'role': 'user', 'content': '检查一下雾灯', 'partial': False}
            assert (await stored(page))['retry'] == 'ask'
            checks.append('询问 → 停止：对话框自动关闭，提示“已停止，这次没有得到回复”，不弹错误框，没有第二次请求，没有挂起的生成，拒答文字不存成回复')

            # 切换聊天
            other = await act(page, 'o5Other')
            before = await refuse(page, model, '记一下潮位', MILDER)
            await question(page, model, before)
            await act(page, 'o5Switch', other)
            await page.locator('#mzChoice[open]').wait_for(state='hidden', timeout=15000)
            await idle(page)
            await page.locator('#errorDialog[open]').wait_for(state='visible', timeout=15000)
            shown = await page.locator('#errorContent').text_content()
            assert DECLINED_ERROR in shown and SETTINGS_HINT not in shown, shown
            await close_dialogs(page)
            await page.wait_for_timeout(600)
            assert len(model.chat) == before + 1 and not await act(page, 'busy')
            assert await act(page, 'o5Id') == other
            assert (await stored(page))['retry'] == 'ask'
            await open_chat(page, other)
            checks.append('询问 → 切换聊天：对话框自动关闭，按“不用”处理，没有第二次请求，没有挂起的生成')

            # 以后都自动
            before = await refuse(page, model, '把今天的记录念一遍', MILDER)
            dialog = await question(page, model, before)
            await dialog.get_by_role('button', name='以后都自动', exact=True).click()
            await idle(page)
            assert len(model.chat) == before + 2 and has_soften(model.chat[before + 1])
            assert (await stored(page, 'auto'))['retry'] == 'auto'
            before = await refuse(page, model, '再念一遍后半段', MILDER)
            for _ in range(150):
                if len(model.chat) >= before + 2:
                    break
                await page.wait_for_timeout(100)
            await idle(page)
            assert len(model.chat) == before + 2 and has_soften(model.chat[before + 1])
            assert not await page.locator('#mzChoice[open]').count() and not await page.locator('#errorDialog[open]').count()
            await act(page, 'go', 'settings')
            assert await page.locator('#refusalRetryAuto').is_checked()
            await open_chat(page, other)
            checks.append('询问 → 以后都自动：设置写回并保存为自动重试，本次重试；下一次拒答不再询问，设置页单选同步')

            # 关闭档
            await choose_mode(page, 'off')
            before = await refuse(page, model, '最后看一眼灯室', MILDER)
            box = page.locator('#errorDialog[open]')
            await box.wait_for(state='visible', timeout=15000)
            assert OFF_ERROR in await box.locator('#errorContent').text_content()
            assert not await page.locator('#mzChoice[open]').count()
            await close_dialogs(page)
            await idle(page)
            assert len(model.chat) == before + 1
            checks.append('关闭档：不询问、不重试，错误提示指向设置里的开关')

            assert not errors, errors
            await page.context.close()
        finish_report(SUITE, checks)
    except Exception as error:
        finish_report(SUITE, checks, repr(error))
        raise

if __name__ == '__main__':
    asyncio.run(main())
