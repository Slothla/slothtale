"""合成故事群聊。Headless Chromium, isolated IndexedDB, local routes only."""
import json
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from browser_common import APP, COST_REMINDER_OFF, REPORTS, USAGE_ACCEPTED, finish_report

CARDS = Path(__file__).resolve().parents[1] / '测试卡/group_synthetic'
ORIGIN = 'http://127.0.0.1:18771/'
BRIDGE = r"""
window.g1={
 ready:()=>uiReady&&wsReady&&!operationBusy&&!loading,
 get chat(){return currentChat},get role(){return currentCharacter},calls:[],go:wsGo,
 async setup(cards){
  Object.assign(state.settings,{provider:'custom',streaming:false,backupPreset:'off',autoMemoryInterval:'0',
    userName:'顾帆',roleSection:'rp',followStream:true});
  Object.assign(profile(),{baseUrl:'https://synthetic.invalid/v1',model:'synthetic-main',apiFlavor:'generic'});
  liveKeys.set(secretId(),'synthetic');
  applyAppearance({theme:'light'});
  await persistSettings();
  for(const initial of characters)await db.putCharacter({...initial,roleArchived:true});
  for(const [i,item] of cards.entries()){
   const cardV2=item.data?item:ODImport.toV2(item);
   const role={id:'g1-'+i,name:cardV2.data.name,mode:'rp',cardV2,lore:[],createdAt:iso(),updatedAt:iso()};
   if(!item.data)role.od=item;
   const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
   canvas.width=canvas.height=96;
   ctx.fillStyle=['#206863','#9b4a32','#415f96'][i];ctx.fillRect(0,0,96,96);
   ctx.font='44px sans-serif';ctx.textAlign='center';ctx.fillStyle='white';ctx.fillText(role.name[0],48,64);
   role.avatar=canvas.toDataURL();await db.putCharacter(role);
   if(i===0)for(const mode of ['companion','plain'])
    await db.putCharacter({...role,mode,id:'g1-'+mode,name:'合成排除'+mode});
  }
  await reloadCharacters();await wsGo('create');
 },
 streaming(){liveKeys.set(secretId(),'synthetic');state.settings.streaming=true;},
 dark:()=>applyAppearance({theme:'dark'}),
 async model(options){
  const payload=JSON.parse(options.body),messages=payload.messages;
  const name=messages.at(-1).content.match(/^\[This turn: (.+?)\]/)?.[1];
  if(!name)throw Error('unexpected auxiliary request');
  g1.calls.push({name,messages});
  if(payload.stream){
   const body='合成值夜记录。'.repeat(12)+'\n';
   return new Response(new ReadableStream({start(controller){
    const send=(content,finish_reason=null)=>controller.enqueue(new TextEncoder().encode(
      'data: '+JSON.stringify({choices:[{delta:{content},finish_reason}]})+'\n\n'));
    send(body.repeat(35));
    g1.finish=()=>{
     g1.finish=null;send(body.repeat(35),'stop');controller.close();
    };
   }}),{headers:{'Content-Type':'text/event-stream'}});
  }
  const text=['我在礁石旁看见一盏灯，正往港口移动。','先别急着靠岸，潮水就要转向了。','我去拿望远镜。你们看着灯光，别跟丢了。','海图上标了两处暗礁，我们得绕到东边去。'];
  return Response.json({choices:[{message:{content:'['+name+']\n'+text[(g1.calls.length-1)%text.length]},finish_reason:'stop'}]});
 },
 async local(){
  const chat=await db.getChat(currentChat.id),row=(await db.listChats()).find(c=>c.id===chat.id);
  if(typeof mzSetCloud==='function')await mzSetCloud(chat);
  return row.group===true&&!(typeof mzChatCloud==='function'&&mzChatCloud(chat.id));
 }
};
const groupFetch=window.fetch;
window.fetch=(url,options)=>String(url).startsWith('https://synthetic.invalid/')?g1.model(options):groupFetch(url,options);
"""


def check_round_scroll(page, checks):
    page.evaluate('g1.streaming()')
    pane = page.locator('#chatScroll')
    unread = page.locator('#groupUnread')

    def stream():
        page.wait_for_function("""g1.finish && document.querySelector('#streamRow .content')
          ?.textContent.includes('合成值夜记录')""")

    def bottom():
        page.wait_for_function('chatScroll.scrollHeight-chatScroll.scrollTop-chatScroll.clientHeight<=1')

    for message in ['', '合成问题，请大家轮流说说。']:
        if message:
            page.fill('#messageBox', message)
        # Auto-sizing the composer changes the viewport. Measure at the click.
        pane.evaluate('el=>el.scrollTop=el.scrollHeight')
        bottom()
        start = pane.evaluate('el=>el.scrollTop')
        page.click('#groupRound')
        stream()
        assert pane.evaluate('el=>el.scrollTop') == start, (message, start, pane.evaluate('el=>el.scrollTop'))
        page.evaluate('g1.finish()')
        stream()
        first = page.locator('#chatContent .bubble-row[data-message-id]:not(#streamRow)').last
        middle = first.evaluate("""row=>{
          const sc=document.querySelector('#chatScroll'), box=row.getBoundingClientRect();
          sc.scrollTop+=box.top-sc.getBoundingClientRect().top+box.height/2;
          return sc.scrollTop;
        }""")
        assert middle > start
        page.evaluate('g1.finish()')
        stream()
        assert pane.evaluate('el=>el.scrollTop') == middle
        page.evaluate('g1.finish()')
        page.wait_for_function('g1.ready()')
        expect(unread).to_have_text('↓ 新回复 2')
        expect(unread).to_be_in_viewport()
        assert pane.evaluate('el=>el.scrollTop') == middle
        unread.click()
        second = page.locator('#chatContent .bubble-row[data-message-id]').nth(-2)
        assert abs(second.bounding_box()['y']-pane.bounding_box()['y']) <= 1
        expect(unread).to_have_text('↓ 新回复 1')
        pane.evaluate('el=>el.scrollTop=el.scrollHeight')
        expect(unread).to_be_hidden()
    checks.append('three streamed replies with and without user text preserve scrollTop and jump to first unread')
    page.click('#groupBar [data-speak="g1-1"]')
    stream()
    page.evaluate('g1.finish()')
    page.wait_for_function('g1.ready()')
    bottom()
    expect(unread).to_be_hidden()
    checks.append('a single named speaker still follows the end')


def run(page, checks):
    cards = [json.loads((CARDS / (name + '.json')).read_bytes())
             for name in ['od-1', 'od-2', 'tavern-v2']]
    page.evaluate('cards=>g1.setup(cards)', cards)
    page.get_by_role('button', name='建一个群聊', exact=True).click()
    editor = page.locator('#groupEditor')
    expect(editor).to_contain_text('仅保存在本机')
    expect(editor).not_to_contain_text('合成排除')
    save = page.locator('#groupSave')
    expect(save).to_be_disabled()
    for i in [0, 1]:
        editor.locator(f'[data-add="g1-{i}"]').click()
    expect(page.locator('#groupScenario')).to_have_value('雨夜，灯塔的信号刚刚熄灭。')
    page.fill('#groupName', '灯塔值夜组')
    save.click()
    bar = page.locator('#groupBar')
    expect(bar).to_be_visible()
    expect(page.locator('#chatContent .meta').last).to_contain_text('林澜')
    assert page.evaluate('g1.local()')
    checks.append('create RP-only group, host greeting, local-only index and cloud exclusion')

    def settings():
        page.click('#groupSettings')
        expect(editor).to_be_visible()

    def save_settings():
        save.click()
        expect(editor).not_to_be_attached()
        page.wait_for_function('g1.ready()')

    settings()
    editor.locator('[data-add="g1-2"]').click()
    expect(editor).to_contain_text('系统提示、脚本、正则、MVU、状态栏')
    editor.locator('[data-up="g1-2"]').click()
    save_settings()
    assert page.evaluate('g1.role.group.speakOrder') == ['g1-0', 'g1-2', 'g1-1']
    assert page.evaluate('g1.role.group.members.map(m=>m.roleId)') == ['g1-0', 'g1-1', 'g1-2']
    checks.append('append V2 with inline compatibility notice, separate speaking order')

    def turn(names, selector='#send', message=''):
        start = page.evaluate('g1.calls.length')
        if message:
            page.fill('#messageBox', message)
        page.click(selector)
        page.wait_for_function('n=>g1.ready()&&g1.calls.length>=n', arg=start + len(names))
        assert page.evaluate('n=>g1.calls.slice(n).map(x=>x.name)', start) == names
        last = page.locator('#chatContent .bubble-row:not(.user)').last
        expect(last.locator('.meta')).to_contain_text(names[-1])
        expect(last.locator('.role-icon img')).to_be_visible()
        assert not page.evaluate('g1.chat.messages.at(-1).content.startsWith("[")')
        assert 'FORBIDDEN' not in page.evaluate('JSON.stringify(g1.calls)')

    turn(['陆遥'], message='大家看见海上的光了吗？')
    turn(['林澜'], message='@林澜 你怎么看？')
    turn(['乔川'], '#groupBar [data-speak="g1-1"]', '@林澜 海图在哪里？')
    turn(['陆遥'], '#groupBar [data-speak="g1-2"]')
    settings()
    page.select_option('#groupOrderMode', 'random')
    editor.locator('[data-mute="g1-2"]').click()
    save_settings()
    page.evaluate('window.restoreRandom=Math.random;Math.random=()=>0.99')
    turn(['乔川'], message='下一步呢？')
    page.evaluate('Math.random=window.restoreRandom')
    turn(['林澜', '乔川'], '#groupRound', '每个人都说说吧。')
    assert '合成的气象学家' in page.evaluate('g1.calls.at(-1).messages[0].content')
    checks.append('rotation, @ and avatar, empty handoff, random, mute and full round')
    previous = page.evaluate('g1.chat.messages.slice(0,-1).map(m=>m.id)')
    turn(['乔川'], '#groupRewrite')
    page.click('#groupReplace')
    turn(['陆遥'], '#groupReplaceMenu [data-replace="g1-2"]')
    assert previous == page.evaluate('g1.chat.messages.slice(0,-1).map(m=>m.id)')
    assert page.evaluate('g1.chat.messages.at(-1).replyVersions.map(m=>m.speakerName)') == ['乔川', '乔川', '陆遥']
    assert page.locator('#chatContent .reply-versions:visible').count() == 1
    checks.append('last-only rewrite and replacement retain speaker versions')
    shot = REPORTS / 'group-g1'
    shot.mkdir(exist_ok=True)
    for width, label in [(1366, 'desktop'), (390, 'mobile'), (390, 'dark')]:
        page.set_viewport_size({'width': width, 'height': 844 if width == 390 else 820})
        if label != 'dark':
            expect(page.locator('html')).to_have_attribute('data-theme', 'light')
        if label == 'dark':
            page.evaluate('g1.dark()')
            expect(page.locator('html')).to_have_attribute('data-theme', 'dark')
        settings()
        assert editor.evaluate('el=>el.scrollWidth<=el.clientWidth+1')
        if label == 'mobile':
            page.screenshot(path=shot / 'settings-390.png')
        page.click('#groupCancel')
        expect(editor).not_to_be_attached()
        for selector in ['#groupSettings', '#groupRound', '#messageBox', '#send']:
            expect(page.locator(selector)).to_be_in_viewport()
        for selector in ['#webQuick', '#trackerHUD', '#diceForecast']:
            expect(page.locator(selector)).not_to_be_visible()
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.screenshot(path=shot / (label + '.png'))
    checks.append('1366 and 390 visible controls, dark theme and screenshots')
    source = page.evaluate('g1.chat.id')
    page.click('#wsOptionsOpen')
    page.click('#wsChatFork')
    page.wait_for_function('id=>g1.ready()&&g1.chat.id!==id', arg=source)
    assert page.evaluate('g1.chat.forkedFrom.chatId') == source
    settings()
    page.fill('#groupScenario', '分支里的清晨')
    save_settings()
    branch = page.evaluate('g1.chat.id')
    page.reload()
    page.wait_for_function('id=>g1.ready()&&g1.chat?.id===id', arg=branch)
    assert page.evaluate('g1.chat.group.scenario') == '分支里的清晨'
    expect(bar).to_be_visible()
    page.click('#wsOptionsOpen')
    with page.expect_download() as downloaded:
        page.click('#exportJsonl')
    rows = [json.loads(line) for line in downloaded.value.path().read_bytes().splitlines()]
    assert rows[-1]['name'] == '陆遥' and rows[0]['name'] == '林澜'
    assert all(r['name'] for r in rows) and any(r['name'] == '乔川' for r in rows)
    checks.append('fork, independent scenario, reload and JSONL names')
    page.keyboard.press('Escape')
    page.evaluate("g1.go('chats')")
    expect(page.locator('.ws-chat-group').filter(has_text='灯塔值夜组')).to_contain_text('群聊')
    page.evaluate("g1.go('chat/'+g1.chat.forkedFrom.chatId)")
    assert page.evaluate('g1.chat.group.scenario') == '雨夜，灯塔的信号刚刚熄灭。'
    settings()
    editor.locator('[data-mute="g1-2"]').click()
    save_settings()
    check_round_scroll(page, checks)
    page.evaluate("g1.go('characters')")
    expect(page.locator('.ws-role-card').filter(has_text='灯塔值夜组')).to_contain_text('群聊')
    checks.append('group badges in conversations and RP cards')


def main():
    checks, errors = [], []
    source = APP.read_text(encoding='utf-8').replace('\nstart();', BRIDGE + '\nstart();')
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True)
        context = browser.new_context(viewport={'width': 1366, 'height': 820}, locale='zh-CN',
                                      service_workers='block', accept_downloads=True)
        context.add_init_script(USAGE_ACCEPTED + COST_REMINDER_OFF)
        context.route('**/*', lambda route: route.abort())
        page = context.new_page()
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.set_default_timeout(10000)
        page.route(ORIGIN, lambda route: route.fulfill(body=source, content_type='text/html; charset=utf-8'))
        page.goto(ORIGIN)
        page.wait_for_function('g1.ready()')
        if page.locator('#setupLater').is_visible():
            page.click('#setupLater')
        try:
            run(page, checks)
        finally:
            context.close()
            browser.close()
    assert not errors, errors
    finish_report('browser_group_chat', checks)


if __name__ == '__main__':
    main()
